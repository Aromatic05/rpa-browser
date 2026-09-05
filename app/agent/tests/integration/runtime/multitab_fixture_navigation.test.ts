import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {startFixtureServer} from '../../helpers/server';

test('multitab workbench knowledge control opens the visible knowledge workflow', async () => {
    const fixture = await startFixtureServer();
    const browser = await chromium.launch({
        headless: true,
        chromiumSandbox: false,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage();
        await page.goto(`${fixture.baseURL}/multitab/workbench.html`);
        const popupPromise = page.waitForEvent('popup');
        await page.locator('[data-testid="open-kb"]').click();
        const popup = await popupPromise;
        await popup.waitForLoadState('domcontentloaded');

        assert.equal(popup.url(), `${fixture.baseURL}/multitab/knowledge_base.html`);
        assert.equal(await popup.locator('[data-testid="kb-root"]').count(), 1);
        assert.equal(await page.locator('[data-testid="multi-status"]').getAttribute('data-open-request-count'), '1');
        assert.equal(await page.locator('[data-testid="final-result"]').getAttribute('data-result-text'), '已打开知识库页签');
    } finally {
        await browser.close();
        await fixture.close();
    }
});
