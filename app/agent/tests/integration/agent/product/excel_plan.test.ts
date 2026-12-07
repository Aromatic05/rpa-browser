import assert from 'node:assert/strict';
import test from 'node:test';
import {ProductFaultError} from '@rpa/shared/product';
import {parseExcelRequest, parseProductCommand, planExcel} from '@rpa/service/product';

test('parseExcelRequest and parseProductCommand validate strict planExcel payloads', () => {
    const valid = parseProductCommand({
        verb: 'planExcel',
        input: {
            instruction: '只处理 2026 年的记录，填写编号和题名，先试填',
            headers: ['来源编号', '年度', '成果名称'],
            fields: [
                {name: '编号', required: true},
                {name: '题名', required: true},
            ],
        },
    });
    assert.equal(valid.verb, 'planExcel');
    assert.equal(parseExcelRequest({instruction: '', headers: ['a'], fields: [{name: 'x', required: true}]}).ok, false);
    assert.equal(parseExcelRequest({instruction: 'ok', headers: ['a'], fields: [{name: 'x', required: true}], extra: 1}).ok, false);
});

test('planExcel fails closed with ProductFaultError when no model is configured', async () => {
    await assert.rejects(
        () => planExcel(undefined, {
            instruction: '只试填',
            headers: ['编号'],
            fields: [{name: '编号', required: true}],
        }),
        (error: unknown) => error instanceof ProductFaultError && error.message.includes('请先在 RPA Workbench 设置中配置 AI 模型'),
    );
});
