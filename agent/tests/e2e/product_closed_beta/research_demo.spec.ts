import {expect, test} from '@playwright/test';
import {sendControlEval} from '../../../src/interface/control/client';
import {startAgent} from '../../helpers/e2e_multitab_helper';

test('campus demo reviews, registers once, and replays a read-only receipt lookup from the browser', async ({}, testInfo) => {
    test.setTimeout(120_000);
    const agent = await startAgent({headed: false});
    try {
        const outcome = await sendControlEval({
            timeoutMs: 85_000,
            source: `
                const home = ctx.resolveWorkspace('default').tabs.getActiveTab().page;
                const opened = home.context().waitForEvent('page');
                await home.getByRole('button', {name: '打开科研登记演示'}).click();
                const page = await opened;
                await page.setViewportSize({width: 1366, height: 900});
                page.setDefaultTimeout(12_000);
                const heading = name => page.getByRole('heading', {name, exact: true});
                const button = name => page.getByRole('button', {name, exact: true});
                const link = name => page.getByRole('link', {name, exact: true});
                const action = id => page.locator('[data-rpa-product-action="' + id + '"]');

                const library = page.locator('[data-rpa-product-nav="library"]');
                const waitText = text => page.getByText(text, {exact: true}).waitFor();
                const receiptRows = () => page.locator('#resultRows tr').allTextContents();
                const lookup = async number => {
                    await page.getByLabel('成果编号', {exact: true}).fill(number);
                    await button('查找回执').click();
                    await page.waitForURL(url => url.searchParams.get('number') === number);
                };
                const preview = async () => {
                    await button('核对清单').click();
                    await waitText('缺少年度，待人工补全');
                    await waitText('清单内编号重复，跳过');
                };
                await heading('科研成果登记').waitFor();
                await waitText('城市绿地观测记录');
                const sourceCount = await page.locator('#sourceRows tr').count();
                await preview();
                await button('取消核对').click();
                await button('确认登记 3 条').waitFor({state: 'hidden'});
                await preview();
                await link('查看回执').click();
                await waitText('已登记 0 条成果');
                const beforeConfirmation = await receiptRows();

                await link('返回来源清单').click();
                await preview();
                await page.screenshot({path: ${JSON.stringify(testInfo.outputPath('research-review.png'))}});
                await button('确认登记 3 条').click();
                await waitText('已登记 3 条成果');
                const registered = await receiptRows();
                await page.reload();
                await waitText('已登记 3 条成果');
                const afterReload = await receiptRows();
                await page.screenshot({path: ${JSON.stringify(testInfo.outputPath('research-receipts.png'))}});

                await action('record-demo').click();
                await action('start-teach').click();
                await action('stop-teach').waitFor();
                await lookup('KY-102');
                await waitText('KY-102 · 查到 1 条回执');
                await action('stop-teach').click();
                await page.locator('[data-rpa-product-field="demonstration-name"]').fill('查科研成果回执');
                await action('save-teach').click();

                await link('显示全部').click();
                await waitText('已登记 3 条成果');
                await library.click();
                await page.getByText(/起始页.*输入.*KY-102/).waitFor();
                await button('Replay 查科研成果回执').click();
                await waitText('KY-102 · 查到 1 条回执');
                const completed = page.getByText('回放完成，请查看网页结果', {exact: true});
                await library.click();
                await completed.waitFor();
                const replayed = await receiptRows();

                await lookup('KY-104');
                await waitText('KY-104 · 查到 0 条回执');
                const missing = await receiptRows();
                await link('返回来源清单').click();
                await preview();
                await waitText('本清单没有可新增的成果。请在回执列表核对已有记录。');
                const approveDisabled = await button('无可登记记录').isDisabled();
                await link('查看回执').click();
                await waitText('已登记 3 条成果');
                const afterRetry = await receiptRows();
                await button('清空本页演示记录').click();
                await waitText('已登记 0 条成果');
                const afterReset = await receiptRows();
                await link('返回来源清单').click();
                await preview();
                await page.evaluate(() => {
                    const save = Storage.prototype.setItem;
                    Storage.prototype.setItem = function(key, value) {
                        if (key === 'rpa-research-demo-receipts') {throw new Error('simulated write failure');}
                        save.call(this, key, value);
                    };
                });
                await button('确认登记 3 条').click();
                await page.getByText(/结果待核实.*KY-101/).waitFor();
                await button('重新查询回执').click();
                await waitText('已登记 0 条成果');
                await link('返回来源清单').click();
                await button('重新查询回执').waitFor();
                await button('清空本页演示记录').click();
                await link('返回来源清单').click();
                await preview();
                await button('确认登记 3 条').click();
                await waitText('已登记 3 条成果');
                return {sourceCount, beforeConfirmation, registered, afterReload, replayed, missing,
                    approveDisabled, afterRetry, afterReset, rerun: await receiptRows()};
            `,
        }, {endpoint: agent.endpoint, timeoutMs: 90_000});
        expect(outcome.ok, outcome.error?.message).toBe(true);
        const registered = [
            'KY-101校园能耗数据盘点2025KY-HZ-001',
            'KY-102古籍图像标注样例2025KY-HZ-002',
            'KY-103实验预约系统可用性研究2026KY-HZ-003',
        ];
        expect(outcome.result).toEqual({
            sourceCount: 5,
            beforeConfirmation: [],
            registered,
            afterReload: registered,
            replayed: [registered[1]],
            missing: [],
            approveDisabled: true,
            afterRetry: registered,
            afterReset: [],
            rerun: registered,
        });
    } finally {
        await agent.close();
    }
});
