import {expect, test} from '@playwright/test';
import {sendControlEval} from '../../../src/interface/control/client';
import {startAgent} from '../../helpers/e2e_multitab_helper';

test('dragging the launcher leaves the page usable and keyboard activation still opens it', async () => {
    test.setTimeout(90_000);
    const agent = await startAgent({headed: false});
    try {
        const response = await sendControlEval({timeoutMs: 40_000, source: `
            const home = ctx.resolveWorkspace('default').tabs.getActiveTab().page;
            const opened = home.context().waitForEvent('page');
            await home.locator('#openResearchDemo').click();
            const page = await opened;
            await page.setViewportSize({width: 1024, height: 768});
            await page.locator('[data-rpa-product-action="collapse-panel"]').click();
            const launcher = page.locator('[data-rpa-product-launcher]');
            const panel = page.locator('[data-rpa-product-panel]');
            const box = await launcher.boundingBox();
            await page.mouse.move(box.x + 12, box.y + 12);
            await page.mouse.down();
            await page.mouse.move(650, 600, {steps: 8});
            await page.mouse.up();
            const dragged = await launcher.boundingBox();
            const closed = await panel.isHidden();
            await page.getByRole('link', {name: '查看回执'}).click();
            await page.waitForFunction(expected => {
                const item = document.querySelector('#rpa-product-panel')?.shadowRoot?.querySelector('[data-rpa-product-launcher]');
                const rect = item?.getBoundingClientRect();
                return rect && Math.abs(rect.x - expected.x) < 2 && Math.abs(rect.y - expected.y) < 2;
            }, dragged);
            await page.setViewportSize({width: 310, height: 360});
            await page.waitForFunction(() => {
                const item = document.querySelector('#rpa-product-panel').shadowRoot.querySelector('[data-rpa-product-launcher]');
                return item.getBoundingClientRect().right <= innerWidth && item.getBoundingClientRect().bottom <= innerHeight;
            });
            await launcher.press('Home');
            const reset = await launcher.boundingBox();
            await launcher.press('ArrowLeft');
            const nudged = await launcher.boundingBox();
            await launcher.press('Enter');
            return {closed, moved: Math.abs(dragged.x - 638) < 2 && Math.abs(dragged.y - 588) < 2,
                keyMoved: nudged.x < reset.x, panelWidth: (await panel.boundingBox()).width};
        `}, {endpoint: agent.endpoint, timeoutMs: 45_000});
        expect(response.ok, response.error?.message).toBe(true);
        expect(response.result).toEqual({closed: true, moved: true, keyMoved: true, panelWidth: 310});
    } finally {
        await agent.close();
    }
});
