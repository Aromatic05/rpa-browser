import {expect, test} from '@playwright/test';
import {sendControlEval} from '../../../src/interface/control/client';
import {startAgent} from '../../helpers/e2e_multitab_helper';
import {startFixtureServer} from '../../helpers/server';

test('Flash fills the synthetic customer form from the sidebar and leaves it unsaved', async () => {
    test.skip(process.env.RPA_LIVE_FLASH !== '1', 'Explicit live-provider run required');
    test.setTimeout(210_000);
    const agent = await startAgent({headed: false});
    try {
        const fixture = await startFixtureServer();
        try {
            const result = await sendControlEval({timeoutMs: 175_000, source: `
                const page = ctx.resolveWorkspace('default').tabs.getActiveTab().page;
                await page.goto(${JSON.stringify(fixture.baseURL + '/step_actions/customer_profile.html')});
                await page.locator('[data-rpa-product-launcher]').click();
                await page.locator('[data-rpa-product-composer]').fill('把客户名称填成星河样例，填完后核对结果并停止，不要点击保存。');
                await page.locator('[data-rpa-product-action="start"]').click();
                await page.locator('[data-rpa-product-block="result"]').waitFor({timeout:155000});
                return {name: await page.locator('#customerName').inputValue(),
                    saved: await page.locator('#resultZone').getAttribute('data-saved'),
                    summary: await page.locator('[data-rpa-product-block="result"]').textContent()};
            `}, {endpoint: agent.endpoint, timeoutMs: 180_000});
            expect(result.ok, result.error?.message).toBe(true);
            expect(result.result).toMatchObject({name: '星河样例', saved: 'false', summary: expect.stringContaining('Task completed')});
        } finally {await fixture.close();}
    } finally {await agent.close();}
});
