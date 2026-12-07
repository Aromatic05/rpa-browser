import {MSG} from '../shared/protocol.js';

type Cell = {value: unknown; numFmt?: string};
type Sheet = {name: string; state?: string; rowCount: number; columnCount: number; getRow(n: number): {hasValues: boolean; getCell(c: number): Cell}};
type Workbook = {xlsx: {load(data: ArrayBuffer): Promise<unknown>}; worksheets: Sheet[]};
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Entry = {line: number; values: string[]; number: string; status: string; valid: boolean};
type Plan = {mapping: (number | null)[]; filters: {column: number; op: 'equals' | 'contains'; value: string}[]; mode: 'trial' | 'confirm'};

function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    children?: readonly (Node | string)[],
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) {node.className = className;}
    if (children) {
        for (const child of children) {
            node.append(typeof child === 'string' ? document.createTextNode(child) : child);
        }
    }
    return node;
}

function cellText(cell: Cell): string {
    let value = cell.value;
    if (value && typeof value === 'object' && ('formula' in value || 'sharedFormula' in value)) {
        if (!('result' in value) || (value.result === null || value.result === undefined)) {throw new Error('公式没有已计算的值');}
        value = value.result;
    }
    if (value === null || value === undefined) {return '';}
    if (typeof value === 'string') {return value.trim();}
    if (typeof value === 'number') {
        if (Number.isInteger(value) && !Number.isSafeInteger(value)) {throw new Error('长编号请在 Excel 中保存为文本');}
        if (/^0+$/.test(cell.numFmt ?? '') && Number.isInteger(value) && value >= 0) {
            return String(value).padStart(Math.min(255, (cell.numFmt ?? '').length), '0');
        }
        return String(value);
    }
    if (typeof value === 'boolean') {return String(value);}
    if (value instanceof Date) {return value.toISOString().slice(0, 10);}
    if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
        return (value.richText as {text: string}[]).map((part) => part.text).join('').trim();
    }
    if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') {return value.text.trim();}
    throw new Error('单元格含错误或不支持的值');
}

const labelOf = (field: Field): string =>
    field.getAttribute('aria-label') ?? Array.from(field.labels ?? []).at(0)?.textContent.trim() ?? (field.name || field.id);
const visible = (node: HTMLElement): boolean =>
    node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';

async function pending(operation: 'get' | 'save' | 'clear', value?: string): Promise<string | undefined> {
    const result = await chrome.runtime.sendMessage<{type: string; operation: string; value?: string}, {ok: boolean; value?: string}>({
        type: 'rpa.excel.pending', operation, value,
    });
    if (!result?.ok) {throw new Error('无法记录提交进度，请检查扩展后重试');}
    return result.value;
}

function fill(field: Field, value: string): void {
    if (!field.isConnected || !visible(field) || field.disabled) {throw new Error('网页字段已经变化，请重新打开批量填写');}
    const proto = field instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
    let target = value;
    if (field instanceof HTMLSelectElement) {
        const options = Array.from(field.options).filter((o) => !o.disabled && (o.value === value || o.text.trim() === value));
        if (options.length !== 1) {throw new Error('选项不唯一或不存在：' + labelOf(field));}
        target = options[0].value;
    }
    if (!Reflect.set(proto, 'value', target, field)) {throw new Error('无法填写该网页字段');}
    field.dispatchEvent(new Event('input', {bubbles: true}));
    field.dispatchEvent(new Event('change', {bubbles: true}));
    if (field.value !== target || !field.validity.valid) {throw new Error('字段校验失败：' + labelOf(field));}
}

export function openExcelBatch(): void {
    if (document.getElementById('rpa-excel-batch')) {return;}
    const host = document.createElement('aside');
    host.id = 'rpa-excel-batch';
    host.setAttribute('data-rpa-snapshot-ignore', 'true');
    const root = host.attachShadow({mode: 'open'});
    const style = document.createElement('style');
    style.textContent = ':host{all:initial;position:fixed;z-index:2147483647;inset:0 0 0 auto;width:min(430px,100vw);background:white;color:#182b38;box-shadow:-4px 0 18px #0002;font:15px/1.5 system-ui}main{height:100%;overflow:auto;padding:18px;box-sizing:border-box}h2{margin:0}label{display:block;margin:8px 0}select,input,textarea{display:block;max-width:100%;font:inherit}textarea{width:100%;box-sizing:border-box;min-height:68px}button{font:inherit;padding:5px 10px;margin:4px;cursor:pointer}table{border-collapse:collapse;font-size:13px}td,th{border-bottom:1px solid #ddd;padding:4px;text-align:left}output{display:block;margin:10px 0}fieldset{margin:10px 0}';
    const main = el('main');
    const close = document.createElement('button');
    close.textContent = '关闭';
    const config = document.createElement('fieldset');
    const rowsArea = el('div');
    const controls = el('div');
    const status = document.createElement('output');
    status.setAttribute('aria-live', 'polite');
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.xlsx';
    const labeled = (parent: HTMLElement, name: string, control: HTMLElement): void => {
        const label = document.createElement('label');
        control.setAttribute('aria-label', name);
        label.append(name, control);
        parent.append(label);
    };
    labeled(config, '选择 Excel 工作簿（.xlsx）', file);
    const mapping = el('div');
    config.append(mapping);
    main.append(close, el('h2', undefined, ['Excel 批量填写']), config, controls, status, rowsArea);
    root.append(style, main);
    document.documentElement.append(host);
    let busy = false;
    let stopped = false;
    let generation = 0;
    close.onclick = () => {
        if (busy) {stopped = true; status.textContent = '正在核验当前行，随后暂停';}
        else {host.remove();}
    };
    const error = (cause: unknown): void => {status.textContent = cause instanceof Error ? cause.message : String(cause);};
    const select = (parent: HTMLElement, name: string, items: string[]): HTMLSelectElement => {
        const node = document.createElement('select');
        items.forEach((item, i) => {node.add(new Option(item, String(i)));});
        labeled(parent, name, node);
        return node;
    };
    const action = (text: string, fn: () => void | Promise<void>): HTMLButtonElement => {
        const btn = document.createElement('button');
        btn.textContent = text;
        btn.onclick = () => {
            if (busy) {return;}
            busy = true; stopped = false; config.disabled = true; close.textContent = '暂停';
            void Promise.resolve().then(fn).catch(error).finally(() => {busy = false; config.disabled = false; close.textContent = '关闭';});
        };
        controls.append(btn);
        return btn;
    };

    file.onchange = () => {void load().catch(error);};
    async function load(): Promise<void> {
        const current = ++generation;
        mapping.replaceChildren(); controls.replaceChildren(); rowsArea.replaceChildren(); status.textContent = '';
        const chosen = file.files?.[0];
        if (!chosen) {return;}
        if (!/\.xlsx$/i.test(chosen.name) || chosen.size > 8 * 1024 * 1024) {throw new Error('请选择 8 MB 以内的 .xlsx 工作簿');}
        await import(/* @vite-ignore */ chrome.runtime.getURL('product/exceljs.min.js'));
        const {Workbook: Reader} = (globalThis as typeof globalThis & {ExcelJS: {Workbook: new () => Workbook}}).ExcelJS;
        const book = new Reader();
        try {await book.xlsx.load(await chosen.arrayBuffer());} catch {throw new Error('无法读取工作簿，请检查文件是否损坏或加密');}
        if (current !== generation || !host.isConnected) {return;}
        const sheets = book.worksheets.filter((item) => item.state !== 'hidden' && item.state !== 'veryHidden');
        const sheetSelect = select(mapping, '工作表', sheets.map((s) => s.name));
        const forms = Array.from(document.forms).filter(visible);
        const formSelect = select(mapping, '目标网页表单', forms.map((f, i) => f.getAttribute('aria-label') ?? (f.name || f.id || '表单 ' + String(i + 1))));
        const setup = el('div');
        mapping.append(setup);
        function configure(): void {
            setup.replaceChildren(); controls.replaceChildren(); rowsArea.replaceChildren(); status.textContent = '';
            const sheet = sheets.at(sheetSelect.selectedIndex);
            const form = forms.at(formSelect.selectedIndex);
            if (!sheet || !form) {throw new Error('需要可见工作表和当前页面中的网页表单');}
            if (sheet.rowCount > 2001 || sheet.columnCount > 200) {throw new Error('请将工作表拆为不超过 2001 行、200 列');}
            let headerLine = 1;
            const headersAt = (line: number) => Array.from({length: sheet.columnCount}, (_, i) => cellText(sheet.getRow(line).getCell(i + 1)));
            let headers = headersAt(headerLine);
            while (!headers.some(Boolean) && headerLine < sheet.rowCount) {headers = headersAt(++headerLine);}
            if (!headers.some(Boolean)) {throw new Error('工作表没有表头');}
            const fields = Array.from(form.elements).filter((node): node is Field =>
                (node instanceof HTMLTextAreaElement || (node instanceof HTMLSelectElement && !node.multiple) ||
                (node instanceof HTMLInputElement && ['text', 'number', 'email', 'tel', 'search', 'url', 'date'].includes(node.type))) &&
                visible(node) && !node.disabled && !('readOnly' in node && node.readOnly));
            if (!fields.length) {throw new Error('该表单没有可填写的文本框或单选下拉框');}
            const maps = fields.map((field) => {
                const name = labelOf(field);
                const sel = select(setup, '网页字段 ' + name, ['不填写', ...headers.map((h, i) => (h || '无表头') + '（第 ' + String(i + 1) + ' 列）')]);
                const names = name === '题名' ? ['题名', '成果名称', '标题'] : [name];
                const matches = headers.map((h, i) => names.includes(h) ? i + 1 : 0).filter(Boolean);
                if (matches.length === 1) {sel.selectedIndex = matches[0];}
                return sel;
            });
            const key = select(setup, '业务唯一编号字段', fields.map(labelOf));
            const suggestedKey = fields.findIndex((field) => /编号|订单号|单号/.test(labelOf(field)));
            if (suggestedKey >= 0) {key.selectedIndex = suggestedKey;}
            const tables = Array.from(document.querySelectorAll('table')).filter((t) => visible(t) && t.tHead?.rows.length);
            const tablePick = select(setup, '用于核验的回执表', tables.map((t, i) => t.caption?.textContent ?? (t.id || '表 ' + String(i + 1))));
            const receiptCol = select(setup, '回执表中的编号列', []);
            function updateColumns(): void {
                receiptCol.replaceChildren();
                const table = tables.at(tablePick.selectedIndex);
                Array.from(table?.tHead?.rows[0].cells ?? []).forEach((cell, i) => {receiptCol.add(new Option(cell.textContent.trim() || String(i + 1)));});
                const match = Array.from(receiptCol.options).findIndex((o) => o.text === labelOf(fields[key.selectedIndex]));
                receiptCol.selectedIndex = match;
            }
            updateColumns();
            tablePick.onchange = key.onchange = updateColumns;
            const submits = Array.from(form.elements).filter((node): node is HTMLButtonElement | HTMLInputElement =>
                (node instanceof HTMLButtonElement || node instanceof HTMLInputElement) && node.type === 'submit' && visible(node));
            const submitPick = select(setup, '网页提交按钮', submits.map((n) => n.textContent.trim() || n.value || '提交'));
            const entries: Entry[] = [];
            const instruction = document.createElement('textarea');
            instruction.placeholder = '例如：只处理年度为 2026 的成果，填写编号、题名和年度，先试填，等我确认再提交。';
            instruction.maxLength = 2000;
            labeled(setup, '按指令生成计划（可选）', instruction);
            const summary = el('p');
            setup.append(summary);
            let plan: Plan | undefined;
            const matchesPlan = (line: number, candidate = plan): boolean => !candidate || candidate.filters.every((filter) => {
                const value = cellText(sheet.getRow(line).getCell(filter.column + 1));
                return filter.op === 'equals' ? value === filter.value : value.includes(filter.value);
            });
            action('生成 AI 计划', async () => {
                invalidate();
                if (!instruction.value.trim()) {throw new Error('请先输入筛选、填写和提交要求');}
                status.textContent = '正在生成计划，仅发送指令、表头和网页字段名称及必填标记…';
                const reply = await chrome.runtime.sendMessage<unknown, {ok: boolean; data?: Plan; error?: {message: string}}>({
                    type: MSG.PRODUCT,
                    request: {
                        verb: 'planExcel',
                        input: {
                            instruction: instruction.value.trim(),
                            headers,
                            fields: fields.map((field) => ({name: labelOf(field), required: field.required})),
                        },
                    },
                });
                if (!reply?.ok || !reply.data) {throw new Error(reply?.error?.message ?? '未能生成计划，请检查模型配置');}
                if (stopped) {status.textContent = '已取消生成'; return;}
                const lines: number[] = [];
                for (let line = headerLine + 1; line <= sheet.rowCount; line++) {
                    if (sheet.getRow(line).hasValues && matchesPlan(line, reply.data)) {lines.push(line);}
                }
                plan = reply.data;
                plan.mapping.forEach((col, i) => {maps[i].selectedIndex = col === null ? 0 : col + 1;});
                const filters = plan.filters.map((f) => headers[f.column] + (f.op === 'equals' ? ' 等于 ' : ' 包含 ') + f.value);
                const writes = plan.mapping.map((col, i) => labelOf(fields[i]) + (col === null ? '：保留网页原值' : ' ← ' + headers[col]));
                const conflict = fields.filter((field, i) => field.required && plan?.mapping[i] === null);
                summary.textContent = [
                    filters.join(' 且 ') || '全部数据行',
                    '命中 Excel 行：' + (lines.join('、') || '无'),
                    ...writes,
                    plan.mode === 'trial' ? '只试填，不提交' : '试填后须手动确认提交',
                    ...(conflict.length ? ['必填字段未授权：' + conflict.map(labelOf).join('、') + '。可试填；如需提交，请修改指令。'] : []),
                ].join(' ｜ ');
                status.textContent = '请核对计划，再点「预览并试填一行」。';
            });
            let report = document.createElement('tbody');
            let trialComplete = false;
            function invalidate(): void {
                plan = undefined; summary.textContent = '';
                trialComplete = false; confirm.disabled = true; rowsArea.replaceChildren(); entries.length = 0;
                status.textContent = '映射已变更，请重新试填';
            }
            setup.onchange = invalidate;
            instruction.oninput = invalidate;
            function receiptMatches(number: string): HTMLTableRowElement[] {
                const table = tables.at(tablePick.selectedIndex);
                if (!table?.isConnected || receiptCol.selectedIndex < 0) {throw new Error('请选择完整、可见的回执表及编号列');}
                return Array.from(table.tBodies).flatMap((body) => Array.from(body.rows)).filter((row) =>
                    row.cells.item(receiptCol.selectedIndex)?.textContent.trim() === number);
            }
            const writeRow = (row: Entry, trial = false): void => {
                fields.forEach((field, i) => {if (maps[i].selectedIndex > 0) {fill(field, row.values[i]);}});
                if (!trial && !form.checkValidity()) {throw new Error('网页表单未通过校验');}
            };
            function show(row: Entry, index: number, message: string): void {
                row.status = message;
                report.rows[index].cells[2].textContent = message;
            }
            async function reconcilePending(): Promise<void> {
                const prior = await pending('get');
                if (!prior) {return;}
                const last = JSON.parse(prior) as {scope: string; number: string};
                if (last.scope !== batchScope() || receiptMatches(last.number).length !== 1) {
                    throw new Error('上次提交的编号 ' + last.number + ' 仍待核实。请先核对原回执表，再继续。');
                }
                await pending('clear');
            }
            function batchScope(): string {
                return JSON.stringify([location.origin, location.pathname, formSelect.selectedIndex, tablePick.selectedIndex, receiptCol.selectedIndex, labelOf(fields[key.selectedIndex])]);
            }
            action('预览并试填一行', async () => {
                trialComplete = false; confirm.disabled = true; entries.length = 0;
                if (instruction.value.trim() && !plan) {throw new Error('指令或映射已更改，请先生成并核对 AI 计划');}
                const indexes = maps.map((m) => m.selectedIndex);
                const mapped = indexes.filter((i) => i > 0);
                if (!plan && (!indexes[key.selectedIndex] || new Set(mapped).size !== mapped.length || fields.some((f, i) => f.required && !indexes[i]))) {
                    throw new Error('请映射唯一编号和所有必填字段，每列只映射一次');
                }
                const seen = new Set<string>();
                const body = document.createElement('table');
                const head = body.createTHead().insertRow();
                for (const title of ['Excel 行', '编号', '结果']) {head.insertCell().textContent = title;}
                report = body.createTBody(); rowsArea.replaceChildren(body);
                for (let line = headerLine + 1; line <= sheet.rowCount; line++) {
                    if (!matchesPlan(line)) {continue;}
                    const source = sheet.getRow(line);
                    let issue = '';
                    const values = indexes.map((i) => {
                        try {return i ? cellText(source.getCell(i)) : '';} catch (cause) {issue = String(cause); return '';}
                    });
                    if (!issue && values.every((v) => !v) && !headers.some((_, i) => source.getCell(i + 1).value !== null && source.getCell(i + 1).value !== undefined)) {continue;}
                    const number = values[key.selectedIndex];
                    const missing = fields.find((f, i) => indexes[i] && (f.required || i === key.selectedIndex) && !values[i]);
                    if (!issue && missing) {issue = '缺少' + labelOf(missing);}
                    if (!issue && number && seen.has(number)) {issue = '清单内编号重复';}
                    if (!issue) {seen.add(number);}
                    const row = {line, values, number, valid: !issue, status: issue || '待登记'};
                    entries.push(row);
                    const tr = report.insertRow();
                    for (const v of [String(line), number, row.status]) {tr.insertCell().textContent = v;}
                }
                await reconcilePending();
                if (tables.length && receiptCol.selectedIndex >= 0) {
                    entries.forEach((row, index) => {
                        if (!row.valid || !row.number) {return;}
                        const matches = receiptMatches(row.number);
                        if (matches.length > 1) {throw new Error('编号 ' + row.number + ' 匹配多份回执，请人工核对');}
                        if (matches.length) {show(row, index, '已有回执，跳过');}
                    });
                }
                const trial = entries.find((row) => row.valid && row.status === '待登记');
                if (!trial) {status.textContent = '没有可新增的有效行，请查看逐行结果'; return;}
                writeRow(trial, Boolean(plan));
                status.textContent = '已试填第 ' + String(trial.line) + ' 行，尚未提交。请核对网页中的值。';
                trialComplete = true;
                confirm.disabled = plan?.mode === 'trial' || !indexes[key.selectedIndex] || fields.some((f, i) => f.required && !indexes[i]) ||
                    !submits.length || !tables.length || receiptCol.selectedIndex < 0;
                if (confirm.disabled) {status.textContent += ' 当前计划仅可试填。批量提交需要明确的提交授权、必填字段、唯一编号和回执表。';}
            });
            const confirm = action('确认并逐行提交', async () => {
                if (!trialComplete || confirm.disabled || plan?.mode === 'trial') {return;}
                const scope = batchScope();
                await reconcilePending();
                for (const [index, row] of entries.entries()) {
                    if (stopped) {break;}
                    if (!row.valid) {continue;}
                    const matches = receiptMatches(row.number);
                    if (matches.length > 1) {throw new Error('编号 ' + row.number + ' 匹配多份回执，已暂停');}
                    if (matches.length) {show(row, index, '已有回执，跳过'); continue;}
                    try {writeRow(row);} catch (cause) {show(row, index, String(cause)); continue;}
                    const submit = submits.at(submitPick.selectedIndex);
                    if (!submit?.isConnected || submit.disabled) {throw new Error('提交按钮不可用，已暂停');}
                    await pending('save', JSON.stringify({scope, number: row.number}));
                    show(row, index, '正在核对回执');
                    submit.click();
                    const deadline = Date.now() + 5000;
                    while (receiptMatches(row.number).length === 0 && Date.now() < deadline) {
                        await new Promise((resolve) => setTimeout(resolve, 150));
                    }
                    const found = receiptMatches(row.number);
                    if (found.length !== 1) {show(row, index, '结果待核实'); throw new Error('已暂停。核对编号 ' + row.number + ' 的回执后可继续。');}
                    await pending('clear');
                    show(row, index, '已核验 · ' + Array.from(found[0].cells).map((c) => c.textContent.trim()).join(' · '));
                }
                status.textContent = stopped ? '已暂停，可继续剩余行' : '本批处理结束，请查看每行结果';
            });
            confirm.disabled = true;
        }
        const update = () => {try {configure();} catch (cause) {error(cause);}};
        sheetSelect.onchange = formSelect.onchange = update;
        update();
    }
}
