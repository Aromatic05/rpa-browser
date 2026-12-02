import ExcelJS from 'exceljs';
import {expect, test} from '@playwright/test';
import {startAgent} from '../../helpers/e2e_multitab_helper';
import {startClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {startClosedBetaFauxModel, wireText} from '../../helpers/product_closed_beta/faux_model_server';
import {sendControlEval} from '../../../src/interface/control/client';

test('an Excel instruction previews selected rows, respects preserved fields and waits for submission approval', async () => {
    test.setTimeout(210_000);
    const live = process.env.RPA_LIVE_FLASH === '1';
    const model = live ? null : await startClosedBetaFauxModel({script: ctx => {
        expect(ctx.lastUser).not.toContain('独立验证样例');
        const {instruction} = JSON.parse(ctx.lastUser) as {instruction: string};
        return wireText(JSON.stringify({mapping: [2,0,instruction.includes('保留年度') ? null : 1],
            filters:[{column:1,op:'equals',value:'2026'}],mode:instruction.includes('不提交') ? 'trial' : 'confirm'}));
    }});
    try {
        const agent = model ? await startClosedBetaSession({modelServer:model}) : await startAgent({headed:false});
        try {
            const book = new ExcelJS.Workbook();
            const sheet = book.addWorksheet('成果');
            sheet.addRows([['成果名称','年度','来源编号'],['排除样例','2025','00123'],['独立验证样例','2026','00125'],['末行','2026','00126']]);
            const bytes = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
            const result = await sendControlEval({timeoutMs:175000,input:{bytes},source: `
                const home = ctx.resolveWorkspace('default').tabs.getActiveTab().page;
                const opened = home.context().waitForEvent('page');
                await home.locator('#openResearchDemo').click();
                const page = await opened;
                page.setDefaultTimeout(10000);
                await page.setViewportSize({width:1366,height:900});
                await page.getByText('用自己的 Excel 登记成果').click();
                await page.locator('[data-rpa-product-nav="home"]').click();
                await page.getByRole('button',{name:'Excel 批量填写'}).click();
                const batch = page.locator('#rpa-excel-batch');
                await batch.locator('input[type=file]').setInputFiles({name:'样例.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(input.bytes,'base64')});
                const plan = async text => {
                    await batch.getByLabel('按指令生成计划（可选）').fill(text);
                    await batch.getByText('生成 AI 计划',{exact:true}).click();
                    await batch.locator('fieldset').waitFor();
                    await page.waitForFunction(() => !document.querySelector('#rpa-excel-batch').shadowRoot.querySelector('fieldset').disabled, null,{timeout:54000});
                    if (!(await batch.locator('output').innerText()).includes('请核对计划')) {throw new Error(await batch.locator('output').innerText());}
                    if (!(await batch.locator('fieldset p').innerText()).includes('命中 Excel 行：3、4')) {throw new Error('Unexpected plan: '+ await batch.locator('fieldset p').innerText());}
                };
                const trial = batch.getByText('预览并试填一行',{exact:true});
                const confirm = batch.getByText('确认并逐行提交',{exact:true});
                await plan('只处理年度等于2026的行。只填写成果编号和题名，保留年度网页原值。先试填，等我确认后再提交。');
                await batch.getByText(/必填字段未授权：年度/).waitFor();
                if (await page.locator('input[name=number]').inputValue()) {throw new Error('Planning mutated the form');}
                await trial.click();
                await batch.getByText(/已试填第 3 行/).waitFor();
                if (await page.locator('input[name=year]').inputValue() || !await confirm.isDisabled()) {throw new Error('Required-field conflict ignored');}
                await plan('只处理年度等于2026的行，填写成果编号、题名和年度，只试填，不提交。');
                await trial.click();
                await batch.getByText(/已试填第 3 行/).waitFor();
                if (!await confirm.isDisabled()) {throw new Error('Preview-only plan permits submission');}
                await plan('只处理年度等于2026的行，填写成果编号、题名和年度。先试填，等我确认后批量提交。');
                await trial.click();
                await batch.getByText(/已试填第 3 行/).waitFor();
                if (await confirm.isDisabled()) {throw new Error(await batch.locator('fieldset p').innerText() + ' ' + await batch.locator('output').innerText());}
                const before = await page.locator('#entries tr').count();
                await confirm.click();
                await batch.getByText('本批处理结束，请查看每行结果').waitFor();
                return {before,ids:await page.locator('#entries tr td:first-child').allTextContents()};
`},
                {endpoint:agent.endpoint,timeoutMs:180000});
            expect(result.ok,result.error?.message).toBe(true);
            expect(result.result).toEqual({before:0,ids:['00125','00126']});
        } finally {await agent.close();}
    } finally {await model?.close();}
});
