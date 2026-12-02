/** Offline training pages. The form stays in its own frame like an embedded ticketing tool. */
export const DEMO_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>售后工单演示</title>
    <style>
        body{margin:0;background:#eef3f8;color:#152b42;font:16px/1.5 system-ui,sans-serif}
        main{max-width:680px;margin:24px 420px 24px 24px}
        h1{margin:0;font-size:32px}p{margin:8px 0 16px}
        .controls{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px}
        button,select{font:inherit;background:#fff;color:inherit;border:1px solid #899db2;border-radius:6px;padding:6px 10px}
        button{cursor:pointer}
        iframe{display:block;width:100%;height:460px;border:1px solid #b8c8d7;border-radius:10px;background:white}
        @media(max-width:900px){main{margin:16px}iframe{height:490px}}
    </style>
</head>
<body>
<main>
    <h1>售后工单登记</h1>
    <p>收到退换货申请后，把订单号、问题类型和备注登记成工单，以便后续跟进。此演示只在当前页面保存虚构数据。</p>
    <div class="controls">
        <button id="resetDemo" type="button" disabled>清空表单及演示记录</button>
        <label for="demoLayout">演示页面版本</label>
        <select id="demoLayout" disabled>
            <option value="original">原页面</option>
            <option value="updated">改版：保存按钮位置与标识变更</option>
            <option value="ambiguous">异常：出现两个同名保存按钮</option>
        </select>
    </div>
    <iframe id="ticketDesk" title="工单登记表单" src="/rpa-demo/form"></iframe>
</main>
<script>
    const frame = document.getElementById('ticketDesk');
    const reset = document.getElementById('resetDemo');
    const layout = document.getElementById('demoLayout');
    frame.addEventListener('load', () => {
        reset.disabled = false;
        layout.disabled = false;
        layout.dispatchEvent(new Event('change'));
    });
    reset.addEventListener('click', () => frame.contentDocument.dispatchEvent(new Event('demo-reset')));
    layout.addEventListener('change', () => {
        frame.contentDocument.dispatchEvent(new CustomEvent('demo-layout', {detail: layout.value}));
    });
</script>
</body>
</html>`;

export const DEMO_FORM_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>工单登记表单</title>
    <style>
        body{margin:0;padding:18px;color:#152b42;font:16px/1.45 system-ui,sans-serif}
        h2{font-size:20px;margin:0 0 12px}
        form{display:grid;gap:10px}
        label{display:grid;gap:4px}
        input,select,button{font:inherit;border:1px solid #899db2;border-radius:6px;padding:6px 10px}
        button{justify-self:start;background:#1e5191;color:white;cursor:pointer}
        #ticketForm button{margin-right:8px}
        #ticketFooter{display:flex;justify-content:flex-end}
        .result{margin-top:12px;padding:10px;background:#edf5fc;border-radius:6px;overflow-wrap:anywhere}
        .result p{margin:6px 0 0;color:#405d79}
    </style>
</head>
<body>
    <h2>新建工单</h2>
    <form id="ticketForm">
        <label for="orderNo">订单号<input id="orderNo" name="order" required autocomplete="off" maxlength="24" placeholder="例如 SO-1048"></label>
        <label for="ticketType">问题类型<select id="ticketType" name="type" required>
            <option value="">请选择</option><option>商品破损</option><option>配件缺失</option><option>物流延误</option>
        </select></label>
        <label for="ticketNote">备注<input id="ticketNote" name="note" required autocomplete="off" maxlength="80" placeholder="例如 外箱压损，申请换货"></label>
        <div id="ticketActions"><button id="saveTicket" type="submit" form="ticketForm">保存工单</button></div>
    </form>
    <div id="ticketFooter"></div>
    <section class="result" aria-label="登记结果">
        <output id="ticketResult" aria-live="polite">等待登记。</output>
        <p id="ticketCount">当前已登记 0 张</p>
    </section>
    <script>
        const form = document.getElementById('ticketForm');
        const save = document.getElementById('saveTicket');
        const formActions = document.getElementById('ticketActions');
        const footer = document.getElementById('ticketFooter');
        const result = document.getElementById('ticketResult');
        const total = document.getElementById('ticketCount');
        let sequence = 0;
        let count = 0;
        let duplicate;

        function showCount() {
            total.textContent = '当前已登记 ' + count + ' 张';
        }

        form.addEventListener('submit', event => {
            event.preventDefault();
            const fields = new FormData(form);
            sequence += 1;
            count += 1;
            const receipt = 'AS-' + String(sequence).padStart(3, '0');
            result.textContent = '已登记 ' + receipt + ' · ' + fields.get('order') + ' · ' +
                fields.get('type') + ' · ' + fields.get('note');
            showCount();
        });
        document.addEventListener('demo-reset', () => {
            form.reset();
            count = 0;
            result.textContent = '等待登记。';
            showCount();
        });
        document.addEventListener('demo-layout', event => {
            duplicate?.remove();
            duplicate = undefined;
            const mode = event.detail;
            save.id = mode === 'original' ? 'saveTicket' : 'saveTicketV2';
            if (mode === 'original') {
                formActions.append(save);
                return;
            }
            footer.append(save);
            if (mode === 'ambiguous') {
                duplicate = save.cloneNode(true);
                duplicate.id = 'saveTicketDuplicate';
                footer.append(duplicate);
            }
        });
    </script>
</body>
</html>`;
