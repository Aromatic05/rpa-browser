import {expect, test} from '@playwright/test';
import {sendControlEval} from '../../../src/interface/control/client';
import {startAgent} from '../../helpers/e2e_multitab_helper';

test('the ticket demo records, replays after a redesign, and refuses to guess between two save buttons', async ({}, testInfo) => {
    test.setTimeout(150_000);
    const agent = await startAgent({headed: false});
    try {
        const result = await sendControlEval({
            timeoutMs: 90_000,
            source: `
                const home = ctx.resolveWorkspace('default').tabs.getActiveTab().page;
                const opened = home.context().waitForEvent('page');
                await home.locator('#openOrderDemo').click();
                const page = await opened;
                await page.setViewportSize({width: 1366, height: 900});
                await page.waitForURL(url => url.pathname === '/rpa-demo');
                const frame = page.frameLocator('#ticketDesk');
                const action = id => page.locator('[data-rpa-product-action="' + id + '"]');
                const receipt = frame.locator('#ticketResult');
                const count = frame.locator('#ticketCount');
                const replay = page.getByRole('button', {name: 'Replay 售后工单演示', exact: true});
                const completed = page.getByText('回放完成，请查看网页结果', {exact: true});
                const detail = ' · SO-1048 · 商品破损 · 外箱压损，申请换货';
                const expectReceipt = async number => {
                    await frame.getByText('已登记 AS-' + number + detail, {exact: true}).waitFor({timeout: 15000});
                    if (await count.textContent() !== '当前已登记 1 张') {
                        throw new Error('Expected exactly one ticket');
                    }
                };

                await action('start-teach').click();
                await action('stop-teach').waitFor();
                await frame.getByLabel('订单号').fill('SO-1048');
                await frame.getByLabel('问题类型').selectOption({label: '商品破损'});
                await frame.getByLabel('备注').fill('外箱压损，申请换货');
                await frame.getByRole('button', {name: '保存工单', exact: true}).click();
                await expectReceipt('001');
                await action('stop-teach').click();
                await page.locator('[data-rpa-product-field="demonstration-name"]').fill('售后工单演示');
                await action('save-teach').click();
                await page.getByText(/涉及写入操作.*保存/).waitFor();

                await page.locator('#resetDemo').click();
                await replay.click();
                await expectReceipt('002');
                await completed.waitFor();

                await page.locator('#resetDemo').click();
                await page.locator('#demoLayout').selectOption('updated');
                await frame.locator('#saveTicketV2').waitFor();
                await replay.click();
                await expectReceipt('003');
                await completed.waitFor();
                await page.screenshot({path: ${JSON.stringify(testInfo.outputPath('replay-after-redesign.png'))}});

                await page.locator('#resetDemo').click();
                await page.locator('#demoLayout').selectOption('ambiguous');
                await frame.locator('#saveTicketDuplicate').waitFor();
                await replay.click();
                const failure = page.locator('[data-rpa-product-playback="failed"]');
                await failure.waitFor({timeout: 15000});
                return {
                    message: await failure.textContent(),
                    result: await receipt.textContent(),
                    count: await count.textContent(),
                };
            `,
        }, {endpoint: agent.endpoint, timeoutMs: 95_000});
        expect(result.ok, result.error?.message).toBe(true);
        const outcome = result.result as {message: string; result: string; count: string};
        expect(outcome.message).toMatch(/第 \d+ 步 · 备用定位线索匹配到了多个控件/);
        expect(outcome.result).toBe('等待登记。');
        expect(outcome.count).toBe('当前已登记 0 张');
    } finally {
        await agent.close();
    }
});
