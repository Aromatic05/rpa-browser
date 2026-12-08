import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {setLocale} from '@rpa/ex-workbench/i18n';
import {openExcelBatch} from '../excel_batch.js';

const withDom = async (html: string, run: (dom: JSDOM) => void | Promise<void>): Promise<void> => {
    const dom = new JSDOM(html, {url: 'https://example.test/form'});
    const prev = {
        window: globalThis.window,
        document: globalThis.document,
        HTMLElement: globalThis.HTMLElement,
        HTMLInputElement: globalThis.HTMLInputElement,
        HTMLSelectElement: globalThis.HTMLSelectElement,
        HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
        HTMLButtonElement: globalThis.HTMLButtonElement,
        Option: globalThis.Option,
        Event: globalThis.Event,
        KeyboardEvent: globalThis.KeyboardEvent,
        getComputedStyle: globalThis.getComputedStyle,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        HTMLElement: dom.window.HTMLElement,
        HTMLInputElement: dom.window.HTMLInputElement,
        HTMLSelectElement: dom.window.HTMLSelectElement,
        HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
        HTMLButtonElement: dom.window.HTMLButtonElement,
        Option: dom.window.Option,
        Event: dom.window.Event,
        KeyboardEvent: dom.window.KeyboardEvent,
        getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    });
    try {
        await run(dom);
    } finally {
        Object.assign(globalThis, prev);
        dom.window.close();
    }
};

test('openExcelBatch renders in active locale and updates live when rpaUiLocale switches', async () => {
    setLocale('zh-CN');
    await withDom('<!doctype html><html><body><div>No form here</div></body></html>', () => {
        openExcelBatch();
        const host = document.getElementById('rpa-excel-batch');
        assert.ok(host?.shadowRoot);
        const heading = host.shadowRoot.querySelector('h2');
        const closeBtn = host.shadowRoot.querySelector('button');
        const label = host.shadowRoot.querySelector('label');
        const status = host.shadowRoot.querySelector('output');

        assert.equal(heading?.textContent, 'Excel 批量填写');
        assert.equal(closeBtn?.textContent, '关闭');
        assert.ok(label?.textContent?.includes('选择 Excel 工作簿（.xlsx）'));
        assert.ok(status?.textContent?.includes('当前页面未检测到可见网页表单'));

        // Live switch to English updates open drawer in place without losing the host
        setLocale('en');
        assert.equal(heading?.textContent, 'Excel Batch Fill');
        assert.equal(closeBtn?.textContent, 'Close');
        assert.ok(label?.textContent?.includes('Select Excel workbook (.xlsx)'));
        assert.ok(status?.textContent?.includes('No visible form detected on this page'));

        // Close cleans up host and locale subscription
        closeBtn?.click();
        assert.equal(document.getElementById('rpa-excel-batch'), null);
        setLocale('zh-CN');
    });
});
