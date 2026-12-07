/**
 * Lightweight, zero-dependency, strictly DOM-built Markdown renderer for
 * assistant chat prose. Every node is created via `createElement`,
 * `createTextNode`, and `textContent` — never `innerHTML` — so XSS is
 * structurally impossible.
 */

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/u;
const FENCE_OPEN_RE = /^```([A-Za-z0-9_+-]*)\s*$/u;
const FENCE_CLOSE_RE = /^```\s*$/u;
const UNORDERED_LIST_RE = /^\s*[-*]\s+(.*)$/u;
const ORDERED_LIST_RE = /^\s*\d+\.\s+(.*)$/u;
const TABLE_SEP_CELL_RE = /^:?-{2,}:?$/u;

const splitTableRow = (line: string): string[] => {
    let trimmed = line.trim();
    if (trimmed.startsWith('|')) {trimmed = trimmed.slice(1);}
    if (trimmed.endsWith('|')) {trimmed = trimmed.slice(0, -1);}
    return trimmed.split('|').map((cell) => cell.trim());
};

const isTableSeparator = (line: string): boolean => {
    if (!line.includes('|') || !line.includes('-')) {return false;}
    const cells = splitTableRow(line);
    return cells.length > 0 && cells.every((cell) => TABLE_SEP_CELL_RE.test(cell));
};

const isTableStart = (lines: readonly string[], index: number): boolean => {
    if (index + 1 >= lines.length) {return false;}
    const header = lines[index];
    const separator = lines[index + 1];
    if (!header.includes('|') || !isTableSeparator(separator)) {return false;}
    return splitTableRow(header).some((cell) => cell.length > 0);
};

const isBlockStart = (lines: readonly string[], index: number): boolean => {
    const line = lines[index];
    if (line.trim().length === 0) {return true;}
    if (FENCE_OPEN_RE.test(line)) {return true;}
    if (HEADING_RE.test(line)) {return true;}
    if (UNORDERED_LIST_RE.test(line)) {return true;}
    if (ORDERED_LIST_RE.test(line)) {return true;}
    return isTableStart(lines, index);
};

const appendInlineMarkdown = (
    parent: HTMLElement,
    text: string,
    doc: Document,
    allowBold = true,
): void => {
    let buffer = '';
    const flush = (): void => {
        if (buffer.length > 0) {
            parent.append(doc.createTextNode(buffer));
            buffer = '';
        }
    };

    let index = 0;
    while (index < text.length) {
        if (text[index] === '`') {
            const close = text.indexOf('`', index + 1);
            if (close > index + 1) {
                flush();
                const code = doc.createElement('code');
                code.className = 'rpa-md-code';
                code.textContent = text.slice(index + 1, close);
                parent.append(code);
                index = close + 1;
                continue;
            }
        }
        if (allowBold && text.startsWith('**', index)) {
            const close = text.indexOf('**', index + 2);
            if (close > index + 2) {
                flush();
                const strong = doc.createElement('strong');
                appendInlineMarkdown(strong, text.slice(index + 2, close), doc, false);
                parent.append(strong);
                index = close + 2;
                continue;
            }
        }
        buffer += text[index];
        index += 1;
    }
    flush();
};

export const renderMarkdownInto = (container: HTMLElement, source: string): void => {
    const normalized = source.replace(/\r\n?/gu, '\n');
    if (normalized.length === 0) {return;}

    const doc = container.ownerDocument;
    const lines = normalized.split('\n');
    let index = 0;

    while (index < lines.length) {
        const line = lines[index];
        if (line.trim().length === 0) {
            index += 1;
            continue;
        }

        const fenceOpen = FENCE_OPEN_RE.exec(line);
        if (fenceOpen) {
            const lang = fenceOpen[1].trim();
            index += 1;
            const codeLines: string[] = [];
            while (index < lines.length && !FENCE_CLOSE_RE.test(lines[index])) {
                codeLines.push(lines[index]);
                index += 1;
            }
            if (index < lines.length && FENCE_CLOSE_RE.test(lines[index])) {
                index += 1;
            }
            const pre = doc.createElement('pre');
            pre.className = 'rpa-md-pre';
            if (lang.length > 0) {
                pre.dataset.rpaMdLang = lang;
            }
            const code = doc.createElement('code');
            code.textContent = codeLines.join('\n');
            pre.append(code);
            container.append(pre);
            continue;
        }

        const heading = HEADING_RE.exec(line);
        if (heading) {
            const level = Math.min(4, heading[1].length);
            const headingEl = doc.createElement(`h${String(level)}`);
            headingEl.className = `rpa-md-h rpa-md-h--${String(level)}`;
            appendInlineMarkdown(headingEl, heading[2].trim(), doc);
            container.append(headingEl);
            index += 1;
            continue;
        }

        if (isTableStart(lines, index)) {
            const headerCells = splitTableRow(line);
            index += 2;
            const bodyRows: string[][] = [];
            while (index < lines.length) {
                const candidate = lines[index];
                if (
                    candidate.trim().length === 0
                    || !candidate.includes('|')
                    || FENCE_OPEN_RE.test(candidate)
                    || HEADING_RE.test(candidate)
                ) {
                    break;
                }
                bodyRows.push(splitTableRow(candidate));
                index += 1;
            }

            const wrap = doc.createElement('div');
            wrap.className = 'rpa-md-table-wrap';
            const table = doc.createElement('table');
            table.className = 'rpa-md-table';
            const thead = doc.createElement('thead');
            const headRow = doc.createElement('tr');
            for (const cell of headerCells) {
                const th = doc.createElement('th');
                appendInlineMarkdown(th, cell, doc);
                headRow.append(th);
            }
            thead.append(headRow);
            table.append(thead);

            if (bodyRows.length > 0) {
                const tbody = doc.createElement('tbody');
                for (const cells of bodyRows) {
                    const tr = doc.createElement('tr');
                    const columnCount = Math.max(headerCells.length, cells.length);
                    for (let col = 0; col < columnCount; col += 1) {
                        const td = doc.createElement('td');
                        const cellText = col < cells.length ? cells[col] : '';
                        appendInlineMarkdown(td, cellText, doc);
                        tr.append(td);
                    }
                    tbody.append(tr);
                }
                table.append(tbody);
            }
            wrap.append(table);
            container.append(wrap);
            continue;
        }

        if (UNORDERED_LIST_RE.test(line)) {
            const ul = doc.createElement('ul');
            ul.className = 'rpa-md-list rpa-md-list--ul';
            while (index < lines.length) {
                const itemMatch = UNORDERED_LIST_RE.exec(lines[index]);
                if (!itemMatch) {break;}
                const li = doc.createElement('li');
                appendInlineMarkdown(li, itemMatch[1], doc);
                ul.append(li);
                index += 1;
            }
            container.append(ul);
            continue;
        }

        if (ORDERED_LIST_RE.test(line)) {
            const ol = doc.createElement('ol');
            ol.className = 'rpa-md-list rpa-md-list--ol';
            while (index < lines.length) {
                const itemMatch = ORDERED_LIST_RE.exec(lines[index]);
                if (!itemMatch) {break;}
                const li = doc.createElement('li');
                appendInlineMarkdown(li, itemMatch[1], doc);
                ol.append(li);
                index += 1;
            }
            container.append(ol);
            continue;
        }

        const p = doc.createElement('p');
        p.className = 'rpa-md-p';
        let lineInParagraph = 0;
        while (index < lines.length) {
            if (lineInParagraph > 0 && isBlockStart(lines, index)) {break;}
            if (lineInParagraph > 0) {
                p.append(doc.createElement('br'));
            }
            appendInlineMarkdown(p, lines[index], doc);
            lineInParagraph += 1;
            index += 1;
        }
        container.append(p);
    }
};
