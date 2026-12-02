import {expect, test} from '@playwright/test';
import ExcelJS from 'exceljs';
import {writeFile} from 'node:fs/promises';
import {sendControlEval} from '../../../src/interface/control/client';
import {startAgent} from '../../helpers/e2e_multitab_helper';

test('import maps a worksheet, trials without saving and reconciles a lost row-eight acknowledgement', async ({}, testInfo) => {
    test.setTimeout(100_000);
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('说明').addRow(['说明']);
    const sheet = workbook.addWorksheet('科研清单');
    sheet.addRow(['成果名称','年度','来源编号']);
    sheet.addRow(['校园样例','2025','00123']);
    sheet.addRow(['缺年度','','00124']);
    sheet.addRow(['重复','2025','00123']);
    sheet.getRow(8).values = ['实验样例',2026,125];
    sheet.getCell('C8').numFmt = '00000';
    sheet.getRow(9).values = ['末行样例',2026,'00126'];
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64');
    await writeFile(testInfo.outputPath('科研成果批量登记样表.xlsx'), Buffer.from(bytes,'base64'));
    const agent = await startAgent({headed:false});
    try {
        const outcome = await sendControlEval({timeoutMs:75_000,input:{bytes},source: `
            const home = ctx.resolveWorkspace('default').tabs.getActiveTab().page;
            const opened = home.context().waitForEvent('page');
            await home.locator('#openResearchDemo').click();
            const page = await opened;
            await page.setViewportSize({width:1366,height:900});
            await page.getByText('用自己的 Excel 登记成果').click();
            page.setDefaultTimeout(10000);
            const batch = page.locator('#rpa-excel-batch');
            const open = async () => {
                const launcher = page.locator('[data-rpa-product-launcher]');
                if (await launcher.isVisible()) {await launcher.click();}
                await page.locator('[data-rpa-product-nav="home"]').click();
                await page.getByRole('button',{name:'Excel 批量填写'}).click();
                await batch.locator('input[type=file]').setInputFiles({name:'样例.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(input.bytes,'base64')});
                try {await batch.getByLabel('工作表',{exact:true}).selectOption({label:'科研清单'});}
                catch (cause) {throw new Error(await batch.locator('main').innerText() + String(cause));}
                await batch.getByLabel('网页字段 成果编号',{exact:true}).selectOption('3');
                await batch.getByRole('button',{name:'预览并试填一行'}).click();
            };
            await open();
            await batch.getByText('缺少年度',{exact:true}).waitFor();
            await batch.getByText('清单内编号重复',{exact:true}).waitFor();
            const trial = await page.locator('input[name=number]').inputValue();
            const before = await page.locator('#entries tr').count();
            await page.evaluate(() => {
                document.querySelector('#entry').addEventListener('submit', () => {
                    const rows = document.querySelectorAll('#entries tr');
                    if (rows.length===2) {rows[1].remove();}
                });
            });
            await batch.getByRole('button',{name:'确认并逐行提交'}).click();
            await batch.getByText('结果待核实',{exact:true}).waitFor();
            await page.reload();
            const after = await page.locator('#entries tr').count();
            await open();
            await page.evaluate(() => {
                document.querySelector('#entry').addEventListener('submit', () => {
                    document.querySelector('#entries tr:last-child')?.remove();
                });
            });
            await batch.getByRole('button',{name:'确认并逐行提交'}).click();
            await batch.getByText('结果待核实',{exact:true}).waitFor();
            await page.reload();
            await open();
            await batch.getByText('没有可新增的有效行，请查看逐行结果').waitFor();
            return {trial,before,after,ids:await page.locator('#entries tr td:first-child').allTextContents()};
`},
            {endpoint:agent.endpoint,timeoutMs:80_000});
        expect(outcome.ok,outcome.error?.message).toBe(true);
        expect(outcome.result).toEqual({trial:'00123', before:0, after:2, ids:['00123','00125','00126']});
    } finally {await agent.close();}
});
