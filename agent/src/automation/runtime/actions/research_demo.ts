const SOURCE_PATH = '/rpa-demo/research';
const RESULTS_PATH = `${SOURCE_PATH}/results`;

function renderPage(title: string, content: string, script: string): string {
    return `<!doctype html>
<html lang="zh-CN">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title}</title>
    <style>
        :root { color: #172c33; background: #f2f6f5; font: 16px/1.55 Inter, "Microsoft YaHei", system-ui, sans-serif; }
        body { margin: 0; }
        main { max-width: 860px; padding: 28px; }
        h1 { margin: 4px 0 8px; font-size: clamp(1.75rem, 4vw, 2.5rem); }
        p { margin: 0 0 16px; }
        section { margin-top: 20px; padding: 20px; border: 1px solid #cbdad7; border-radius: 12px; background: white; }
        .context { color: #375d56; font-size: .9rem; font-weight: 650; }
        .table-wrap { overflow-x: auto; }
        table { width: 100%; border-collapse: collapse; }
        caption { margin-bottom: 10px; text-align: left; font-weight: 700; }
        th, td { padding: 10px; border-bottom: 1px solid #dbe5e2; text-align: left; vertical-align: top; }
        th { background: #edf4f1; font-size: .9rem; }
        td:first-child { white-space: nowrap; font-variant-numeric: tabular-nums; }
        .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 16px; }
        button, input { box-sizing: border-box; min-height: 42px; padding: 7px 12px; border: 1px solid #68847d; border-radius: 7px; font: inherit; }
        button { background: white; color: #164f42; cursor: pointer; }
        button.primary { background: #164f42; color: white; }
        button:disabled { opacity: .55; cursor: default; }
        a { color: #164f42; text-underline-offset: 3px; }
        :focus-visible { outline: 3px solid #1e71a1; outline-offset: 3px; }
        #review { margin-top: 16px; padding-top: 14px; border-top: 1px solid #dbe5e2; }
        [data-state="attention"] { color: #793909; }
        label { display: block; margin-bottom: 6px; font-weight: 650; }
        form .actions { margin: 0 0 14px; }
        @media (min-width: 960px) { main { margin-right: 408px; } }
        @media (max-width: 600px) { main { padding: 16px; } section { padding: 14px; } th, td { padding: 7px; } }
    </style>
</head>
<body>
<main>
    <div class="context">科研管理 · 本地模拟</div>
    <h1>${title}</h1>
    ${content}
</main>
<script>
    const receiptKey = 'rpa-research-demo-receipts';
    const pendingKey = receiptKey + '-pending';
    const readReceipts = () => JSON.parse(sessionStorage.getItem(receiptKey) ?? '[]');

    function appendRow(body, values) {
        const row = body.insertRow();
        for (const value of values) {
            row.insertCell().textContent = value;
        }
        return row;
    }

    ${script}
</script>
</body>
</html>`;
}

const sample = [
    {number: 'KY-101', title: '校园能耗数据盘点', year: '2025'},
    {number: 'KY-102', title: '古籍图像标注样例', year: '2025'},
    {number: 'KY-103', title: '实验预约系统可用性研究', year: '2026'},
    {number: 'KY-104', title: '城市绿地观测记录', year: ''},
    {number: 'KY-102', title: '古籍图像标注样例（重复导入）', year: '2025'},
];

const sourcePage = renderPage('科研成果登记', `
    <p>先核对这份虚构清单。只有资料齐全且编号未登记的成果会进入本次提交。</p>
    <a href="/rpa-demo/research/entry">用自己的 Excel 登记成果</a>
    <section>
        <div class="table-wrap" tabindex="0" role="region" aria-label="来源清单表格">
            <table>
                <caption>来源清单（5 条）</caption>
                <thead><tr><th scope="col">成果编号</th><th scope="col">题名</th><th scope="col">年度</th><th scope="col">核对结果</th></tr></thead>
                <tbody id="sourceRows"></tbody>
            </table>
        </div>
        <div class="actions">
            <button id="previewResearch" class="primary" type="button">核对清单</button>
            <a href="${RESULTS_PATH}">查看回执</a>
        </div>
        <div id="review" hidden>
            <p id="reviewStatus" role="status"></p>
            <div class="actions">
                <button id="approveResearch" class="primary" type="button">确认登记</button>
                <button id="cancelReview" type="button">取消核对</button>
            </div>
        </div>
    </section>`, `
    const sample = ${JSON.stringify(sample)};
    const sourceRows = document.getElementById('sourceRows');
    const preview = document.getElementById('previewResearch');
    const review = document.getElementById('review');
    const reviewStatus = document.getElementById('reviewStatus');
    const approve = document.getElementById('approveResearch');

    function reviewRows(receipts) {
        const registered = new Set(receipts.map(row => row.number));
        const seen = new Set();
        return sample.map(row => {
            if (!row.year) { return {row, reason: '缺少年度，待人工补全'}; }
            if (seen.has(row.number)) { return {row, reason: '清单内编号重复，跳过'}; }
            seen.add(row.number);
            if (registered.has(row.number)) { return {row, reason: '已有登记，跳过'}; }
            return {row, reason: ''};
        });
    }

    function renderSource(checked) {
        if (sessionStorage.getItem(pendingKey)) {
            location.replace('${RESULTS_PATH}');
            return;
        }
        const rows = reviewRows(readReceipts());
        sourceRows.replaceChildren();
        for (const {row, reason} of rows) {
            const rendered = appendRow(sourceRows, [row.number, row.title, row.year || '—', checked ? reason || '待确认登记' : '待核对']);
            if (checked && reason) { rendered.lastElementChild.dataset.state = 'attention'; }
        }
        const count = rows.filter(({reason}) => !reason).length;
        review.hidden = !checked;
        approve.disabled = !checked || count === 0;
        if (checked) {
            reviewStatus.textContent = count
                ? '核对完成。' + count + ' 条待确认，' + (rows.length - count) + ' 条暂不登记。'
                : '本清单没有可新增的成果。请在回执列表核对已有记录。';
            approve.textContent = count ? '确认登记 ' + count + ' 条' : '无可登记记录';
        }
    }

    preview.addEventListener('click', () => renderSource(true));
    document.getElementById('cancelReview').addEventListener('click', () => {
        renderSource(false);
        preview.focus();
    });
    approve.addEventListener('click', () => {
        if (review.hidden || approve.disabled) { return; }
        approve.disabled = true;
        const receipts = readReceipts();
        const rows = reviewRows(receipts);
        sessionStorage.setItem(pendingKey, JSON.stringify(rows.filter(item => !item.reason).map(item => item.row.number)));
        reviewStatus.textContent = '正在核对回执…';
        for (const {row, reason} of rows) {
            if (!reason) {
                const receipt = 'KY-HZ-' + String(receipts.length + 1).padStart(3, '0');
                receipts.push({...row, receipt});
            }
        }
        try { sessionStorage.setItem(receiptKey, JSON.stringify(receipts)); }
        catch { /* The results page reconciles the pending batch before another submission. */ }
        location.assign('${RESULTS_PATH}');
    });
    window.addEventListener('pageshow', () => renderSource(false));
`);

const resultsPage = renderPage('科研成果登记回执', `
    <p>按成果编号查询已登记的题名、年度和回执号。记录仅在当前演示标签页内保留。</p>
    <section>
        <form action="${RESULTS_PATH}" method="get">
            <label for="researchNumber">成果编号</label>
            <div class="actions">
                <input id="researchNumber" name="number" maxlength="24" placeholder="例如 KY-102" autocomplete="off">
                <button class="primary" type="submit">查找回执</button>
                <a href="${RESULTS_PATH}">显示全部</a>
            </div>
        </form>
        <p id="verification" role="status"></p>
        <button id="retryVerification" type="button" hidden>重新查询回执</button>
        <p id="resultsStatus" role="status"></p>
        <div class="table-wrap" tabindex="0" role="region" aria-label="登记回执表格">
            <table>
                <caption>登记回执清单</caption>
                <thead><tr><th scope="col">成果编号</th><th scope="col">题名</th><th scope="col">年度</th><th scope="col">回执号</th></tr></thead>
                <tbody id="resultRows"></tbody>
            </table>
        </div>
        <div class="actions">
            <a href="${SOURCE_PATH}">返回来源清单</a>
            <button id="resetResearch" type="button">清空本页演示记录</button>
        </div>
    </section>`, `
    const search = document.getElementById('researchNumber');
    const status = document.getElementById('resultsStatus');
    const resultRows = document.getElementById('resultRows');
    const query = (new URLSearchParams(location.search).get('number') ?? '').trim().toUpperCase();

    function renderResults() {
        const pending = JSON.parse(sessionStorage.getItem(pendingKey) ?? '[]');
        const verification = document.getElementById('verification');
        const retry = document.getElementById('retryVerification');
        verification.textContent = pending.length ? '正在核对回执…' : '';
        let receipts;
        try { receipts = readReceipts(); }
        catch {
            resultRows.replaceChildren();
            status.textContent = '结果待核实，暂时无法读取登记记录。';
            verification.textContent = '';
            retry.hidden = false;
            return;
        }
        const missing = pending.filter(number => receipts.filter(row => row.number === number && row.receipt).length !== 1);
        retry.hidden = missing.length === 0;
        if (missing.length) { verification.textContent = '结果待核实，请重新查询：' + missing.join('、'); }
        else if (pending.length) {
            verification.textContent = '已按成果编号核实 ' + pending.length + ' 份回执。';
            sessionStorage.removeItem(pendingKey);
        }
        search.value = query;
        resultRows.replaceChildren();
        const matching = receipts.filter(row => !query || row.number === query);
        for (const {number, title, year, receipt} of matching) {
            appendRow(resultRows, [number, title, year, receipt]);
        }
        status.textContent = query
            ? query + ' · 查到 ' + matching.length + ' 条回执'
            : '已登记 ' + receipts.length + ' 条成果';
    }

    document.getElementById('retryVerification').addEventListener('click', renderResults);
    document.getElementById('resetResearch').addEventListener('click', () => {
        sessionStorage.removeItem(pendingKey);
        sessionStorage.removeItem(receiptKey);
        location.replace('${RESULTS_PATH}');
    });
    window.addEventListener('pageshow', renderResults);
`);

export const RESEARCH_DEMO_PAGES: ReadonlyMap<string, string> = new Map([
    [SOURCE_PATH + '/entry', renderPage('按表格登记科研成果', `
        <p>在右侧助手的「开始」中选择「Excel 批量填写」。本页也支持手工登记。</p>
        <form id="entry" aria-label="科研成果登记表"><section>
            <label>成果编号 <input name="number" required></label>
            <label>题名 <input name="title" required></label>
            <label>年度 <input name="year" required pattern="[0-9]{4}"></label>
            <button type="submit">保存成果</button><p role="status" id="entryStatus"></p>
        </section></form>
        <section><table><caption>登记回执</caption><thead><tr><th>成果编号</th><th>题名</th><th>年度</th><th>回执号</th></tr></thead><tbody id="entries"></tbody></table></section>
        <a href="${RESULTS_PATH}">查看回执</a>`, `
        function refreshEntries() {
            const body = document.getElementById('entries');
            body.replaceChildren();
            for (const row of readReceipts()) {appendRow(body, [row.number, row.title, row.year, row.receipt]);}
        }
        document.getElementById('entry').addEventListener('submit', event => {
            event.preventDefault();
            const form = event.currentTarget;
            const row = Object.fromEntries(new FormData(form));
            const receipts = readReceipts();
            if (receipts.some(saved => saved.number === row.number)) {
                document.getElementById('entryStatus').textContent = '编号已登记';
            } else {
                row.receipt = 'KY-HZ-' + String(receipts.length + 1).padStart(3, '0');
                receipts.push(row);
                sessionStorage.setItem(receiptKey, JSON.stringify(receipts));
                document.getElementById('entryStatus').textContent = '已登记 ' + row.receipt;
                form.reset();
            }
            refreshEntries();
        });
        window.addEventListener('pageshow', refreshEntries);`)],
    [SOURCE_PATH, sourcePage],
    [RESULTS_PATH, resultsPage],
]);
