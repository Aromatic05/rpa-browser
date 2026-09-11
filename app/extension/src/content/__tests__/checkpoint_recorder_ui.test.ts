import test from 'node:test';
import assert from 'node:assert/strict';
import {createCheckpointRecorderController} from '../panels/checkpoint/controller.js';
import type {Action} from '@rpa/shared/action';

const reply = (type: string, payload: Record<string, unknown> = {}): Action => ({
    v: 1,
    id: `${type}-reply`,
    type: `${type}.result`,
    payload,
});

const failure = (type: string, message: string): Action => ({
    v: 1,
    id: `${type}-failed`,
    type: `${type}.failed`,
    payload: {message},
});

const flush = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
};

const procedureReviewPayload = {
    status: 'review',
    stepCount: 3,
    steps: [
        {index: 1, stepId: 'fill-order', stepName: 'browser.fill', label: '填写 订单编号', recordedValue: 'SO-001', profileName: 'order-query-rule', businessTag: 'orders.query', fieldKey: 'orderNo', fieldHint: '订单编号'},
        {index: 2, stepId: 'fill-buyer', stepName: 'browser.fill', label: '填写 采购人', recordedValue: '王小虎', profileName: 'order-query-rule', businessTag: 'orders.query', fieldKey: 'buyer', fieldHint: '采购人'},
        {index: 3, stepId: 'click-query', stepName: 'browser.click', label: '点击 查询', profileName: 'order-query-rule', businessTag: 'orders.query', actionHint: 'query'},
    ],
    kind: 'procedure',
    suggestedMappings: [
        {stepId: 'fill-order', kind: 'input', fieldKey: 'orderNo'},
        {stepId: 'fill-buyer', kind: 'input', fieldKey: 'buyer'},
        {stepId: 'click-query', kind: 'action', actionIntent: 'query'},
    ],
    entityRule: {profileName: 'order-query-rule', businessTag: 'orders.query', entityKind: 'table'},
    entityRules: [{
        profileName: 'order-query-rule',
        businessTag: 'orders.query',
        entityKind: 'table',
        label: '订单查询',
        fields: [
            {fieldKey: 'orderNo', label: '订单编号', targetKind: 'table.filter'},
            {fieldKey: 'buyer', label: '采购人', targetKind: 'table.filter'},
        ],
        actions: [{actionIntent: 'query', label: '查询', targetKind: 'table.module_action'}],
        outputs: [
            {kind: 'none', label: '无'},
            {kind: 'table.currentRows', label: '当前列表数据'},
        ],
    }],
};

const createController = (
    sendAction: (type: string, payload?: Record<string, unknown>) => Promise<Action>,
    onPreview: (selection: {profileName: string; businessTag: string; entityKind: 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv'} | null) => void | Promise<void> = () => undefined,
    active: boolean[] = [],
) => createCheckpointRecorderController({
    sendAction,
    onActiveChange: (value) => {active.push(value);},
    onEntityRulePreview: onPreview,
});

test('procedure recording preserves mappings after save failure and saves the review payload', async () => {
    const calls: Array<{type: string; payload?: Record<string, unknown>}> = [];
    const previews: unknown[] = [];
    const active: boolean[] = [];
    let saveAttempts = 0;
    const controller = createController(async (type, payload) => {
        calls.push({type, payload});
        if (type === 'checkpoint.record.get') {return reply(type, {...procedureReviewPayload, status: 'idle', steps: []});}
        if (type === 'checkpoint.record.start') {return reply(type, {status: 'recording'});}
        if (type === 'checkpoint.record.stop') {return reply(type, procedureReviewPayload);}
        if (type === 'checkpoint.record.save') {
            saveAttempts += 1;
            return saveAttempts === 1
                ? failure(type, '暂时无法保存')
                : reply(type, {saved: true, checkpointId: 'internal-id'});
        }
        return reply(type, {canceled: true});
    }, (selection) => {previews.push(selection);}, active);

    await flush();
    await controller.launch();
    assert.equal(controller.view.kind, 'procedure');
    assert.equal(controller.view.phase, 'setup');
    assert.equal(controller.view.title, '选择业务区域');
    assert.deepEqual(previews.at(-1), {
        profileName: 'order-query-rule',
        businessTag: 'orders.query',
        entityKind: 'table',
    });

    await controller.start();
    assert.equal(controller.view.phase, 'recording');
    assert.equal(controller.view.visible, false);
    assert.deepEqual(calls.find((call) => call.type === 'checkpoint.record.start')?.payload, {
        kind: 'procedure',
        profileName: 'order-query-rule',
        businessTag: 'orders.query',
        entityKind: 'table',
    });
    await controller.stop();
    assert.equal(controller.view.phase, 'review');
    assert.equal(controller.view.title, '编辑 Procedure');
    assert.equal(controller.view.summary, '已录制：填写 订单编号、填写 采购人、点击 查询');
    assert.equal(previews.at(-1), null);
    assert.equal(controller.view.procedureSteps[0]?.mapping, 'input:orderNo');
    assert.equal(controller.view.procedureSteps[1]?.mapping, 'input:buyer');
    assert.equal(controller.view.procedureSteps[2]?.mapping, 'action:query');

    controller.setName('查询订单');
    assert.equal(await controller.save(), false);
    assert.equal(controller.view.phase, 'review');
    assert.equal(controller.view.error, '暂时无法保存');
    assert.equal(controller.view.name, '查询订单');
    assert.equal(controller.view.mappings['fill-order'], 'input:orderNo');
    assert.equal(await controller.save(), true);
    assert.equal(controller.view.phase, 'success');
    assert.deepEqual(active, [true, false]);
    assert.deepEqual(calls.filter((call) => call.type === 'checkpoint.record.save').at(-1)?.payload, {
        kind: 'procedure',
        name: '查询订单',
        mappings: [
            {stepId: 'fill-order', kind: 'input', fieldKey: 'orderNo'},
            {stepId: 'fill-buyer', kind: 'input', fieldKey: 'buyer'},
            {stepId: 'click-query', kind: 'action', actionIntent: 'query'},
        ],
        outputKind: 'none',
    });
    controller.unmount();
});

test('procedure review never guesses a lone business action for a click without an action proposal', async () => {
    const calls: Array<{type: string; payload?: Record<string, unknown>}> = [];
    const payload = {
        status: 'review',
        stepCount: 2,
        steps: [
            {
                index: 1,
                stepId: 'focus-customer',
                stepName: 'browser.click',
                label: '点击 Customer name',
                profileName: 'page-localhost',
                businessTag: 'form.main',
                fieldKey: 'customer',
                fieldHint: 'Customer name',
            },
            {
                index: 2,
                stepId: 'submit',
                stepName: 'browser.click',
                label: '点击 Submit order',
                profileName: 'page-localhost',
                businessTag: 'form.main',
                actionHint: 'submit',
            },
        ],
        kind: 'procedure',
        suggestedMappings: [{stepId: 'submit', kind: 'action', actionIntent: 'submit'}],
        entityRule: {profileName: 'page-localhost', businessTag: 'form.main', entityKind: 'form'},
        entityRules: [{
            profileName: 'page-localhost',
            businessTag: 'form.main',
            entityKind: 'form',
            label: '业务表单',
            fields: [{fieldKey: 'customer', label: 'Customer name', targetKind: 'form.field'}],
            actions: [{actionIntent: 'submit', label: 'Submit order', targetKind: 'form.action'}],
            rowActions: [],
            outputs: [{kind: 'none', label: '无'}],
        }],
    };
    const controller = createController(async (type, body) => {
        calls.push({type, payload: body});
        if (type === 'checkpoint.record.get') {return reply(type, {...payload, status: 'idle', steps: []});}
        if (type === 'checkpoint.record.start') {return reply(type, {status: 'recording'});}
        if (type === 'checkpoint.record.stop') {return reply(type, payload);}
        return reply(type, {saved: true});
    });

    await flush();
    await controller.launch();
    await controller.start();
    await controller.stop();

    assert.equal(controller.view.procedureSteps.find((step) => step.stepId === 'focus-customer')?.mapping, 'recorded');
    assert.equal(controller.view.procedureSteps.find((step) => step.stepId === 'submit')?.mapping, 'action:submit');
    controller.setName('a5-safe-procedure');
    assert.equal(await controller.save(), true);
    assert.deepEqual(calls.at(-1)?.payload, {
        kind: 'procedure',
        name: 'a5-safe-procedure',
        mappings: [{stepId: 'submit', kind: 'action', actionIntent: 'submit'}],
        outputKind: 'none',
    });
    controller.unmount();
});

test('error recovery is a secondary checkpoint type with its own save payload', async () => {
    const calls: Array<{type: string; payload?: Record<string, unknown>}> = [];
    const previews: unknown[] = [];
    const controller = createController(async (type, payload) => {
        calls.push({type, payload});
        if (type === 'checkpoint.record.get') {return reply(type, {...procedureReviewPayload, status: 'idle', steps: []});}
        if (type === 'checkpoint.record.start') {return reply(type, {status: 'recording', kind: 'recovery'});}
        if (type === 'checkpoint.record.stop') {
            return reply(type, {
                status: 'review',
                kind: 'recovery',
                stepCount: 1,
                steps: [{index: 1, stepId: 'click-close', stepName: 'browser.click', label: '点击 关闭', profileName: 'order-query-rule', businessTag: 'orders.query', actionHint: 'query'}],
                entityRule: procedureReviewPayload.entityRule,
                entityRules: procedureReviewPayload.entityRules,
            });
        }
        return reply(type, {saved: true});
    }, (selection) => {previews.push(selection);});

    await flush();
    await controller.launch();
    controller.setKind('recovery');
    await flush();
    assert.equal(controller.view.title, '选择错误状态');
    assert.equal(controller.view.kind, 'recovery');
    assert.deepEqual(previews.at(-1), {
        profileName: 'order-query-rule',
        businessTag: 'orders.query',
        entityKind: 'table',
    });
    await controller.start();
    assert.deepEqual(calls.find((call) => call.type === 'checkpoint.record.start')?.payload, {
        kind: 'recovery',
        profileName: 'order-query-rule',
        businessTag: 'orders.query',
        entityKind: 'table',
    });
    await controller.stop();
    assert.equal(controller.view.kind, 'recovery');
    assert.equal(controller.view.selectedEntity?.label, '订单查询');
    controller.setName('关闭登录提示');
    assert.equal(await controller.save(), true);
    assert.deepEqual(calls.at(-1), {
        type: 'checkpoint.record.save',
        payload: {
            kind: 'recovery',
            name: '关闭登录提示',
            operation: 'any',
            retryOriginal: true,
        },
    });
    controller.unmount();
});

test('restored recording auto-hides while keeping the active launcher state', async () => {
    const controller = createCheckpointRecorderController({
        recordingAutoHideMs: 5,
        sendAction: async (type) => reply(type, {status: 'recording', stepCount: 0, steps: []}),
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(controller.view.phase, 'recording');
    assert.equal(controller.view.visible, false);
    assert.equal(controller.view.launcherLabel, '正在录制 Procedure');
    assert.equal(controller.view.launcherActive, true);
    controller.unmount();
});

test('closing setup and Escape both clear the selected entity preview', async () => {
    const previews: unknown[] = [];
    const active: boolean[] = [];
    const controller = createController(async (type) => reply(type, {
        ...procedureReviewPayload,
        status: 'idle',
        steps: [],
    }), (selection) => {previews.push(selection);}, active);

    await flush();
    await controller.launch();
    assert.notEqual(previews.at(-1), null);
    await controller.close();
    assert.equal(previews.at(-1), null);
    assert.equal(active.at(-1), false);
    assert.equal(controller.view.visible, false);
    assert.equal(controller.view.launcherLabel, '录制 Procedure / Recovery');

    await controller.launch();
    assert.equal(controller.handleEscapeKey(), true);
    await flush();
    assert.equal(previews.at(-1), null);
    assert.equal(active.at(-1), false);
    assert.equal(controller.view.visible, false);
    controller.unmount();
});

test('unmount clears checkpoint preview and active state', async () => {
    const previews: unknown[] = [];
    const active: boolean[] = [];
    const controller = createController(async (type) => reply(type, {
        ...procedureReviewPayload,
        status: 'idle',
        steps: [],
    }), (selection) => {previews.push(selection);}, active);

    await flush();
    await controller.launch();
    assert.notEqual(previews.at(-1), null);
    controller.unmount();
    assert.equal(previews.at(-1), null);
    assert.equal(active.at(-1), false);
    assert.equal(controller.view.visible, false);
    assert.equal(controller.view.launcherVisible, false);
});

test('Escape hides recording and review without canceling the recording', async () => {
    const calls: string[] = [];
    const previews: unknown[] = [];
    const controller = createController(async (type) => {
        calls.push(type);
        if (type === 'checkpoint.record.get') {return reply(type, {...procedureReviewPayload, status: 'idle', steps: []});}
        if (type === 'checkpoint.record.start') {return reply(type, {status: 'recording'});}
        if (type === 'checkpoint.record.stop') {return reply(type, procedureReviewPayload);}
        return reply(type, {canceled: true});
    }, (selection) => {previews.push(selection);});

    await flush();
    await controller.launch();
    await controller.start();
    assert.equal(controller.view.visible, false);
    assert.notEqual(previews.at(-1), null);
    await controller.launch();
    assert.equal(controller.view.visible, true);
    assert.equal(controller.handleEscapeKey(), true);
    assert.equal(controller.view.visible, false);
    assert.equal(controller.view.launcherLabel, '录制中');
    assert.equal(calls.includes('checkpoint.record.cancel'), false);

    await controller.launch();
    await controller.stop();
    assert.equal(controller.view.phase, 'review');
    assert.equal(controller.handleEscapeKey(), true);
    assert.equal(controller.view.visible, false);
    assert.equal(controller.view.launcherLabel, '保存 Procedure');
    assert.equal(calls.includes('checkpoint.record.cancel'), false);
    controller.unmount();
});

test('row actions explain their target and save a primary-key mapping', async () => {
    const calls: Array<{type: string; payload?: Record<string, unknown>}> = [];
    const rowPayload = {
        status: 'review',
        kind: 'procedure',
        stepCount: 2,
        steps: [
            {
                index: 1,
                stepId: 'fill-order',
                stepName: 'browser.fill',
                label: '填写 订单编号',
                recordedValue: 'SO-002',
                profileName: 'order-table-rule',
                businessTag: 'orders.table',
                fieldKey: 'orderNo',
                fieldHint: '订单编号',
            },
            {
                index: 2,
                stepId: 'confirm-shipment',
                stepName: 'browser.click',
                label: '点击 confirmShipment',
                profileName: 'order-table-rule',
                businessTag: 'orders.table',
                actionHint: 'confirmShipment',
                actionRole: 'row',
                rowPrimaryKey: {fieldKey: 'orderNo', value: 'SO-002'},
            },
        ],
        suggestedMappings: [
            {stepId: 'fill-order', kind: 'input', fieldKey: 'orderNo'},
            {
                stepId: 'confirm-shipment',
                kind: 'row_action',
                actionIntent: 'confirmShipment',
                primaryKeyFieldKey: 'orderNo',
                inputKey: 'orderNo',
            },
        ],
        entityRule: {profileName: 'order-table-rule', businessTag: 'orders.table', entityKind: 'table'},
        entityRules: [{
            profileName: 'order-table-rule',
            businessTag: 'orders.table',
            entityKind: 'table',
            label: '订单列表',
            fields: [{fieldKey: 'orderNo', label: '订单编号', targetKind: 'table.filter'}],
            actions: [],
            rowActions: [{actionIntent: 'confirmShipment', label: '确认发货', targetKind: 'table.row_action'}],
            primaryKey: {fieldKey: 'orderNo', label: '订单编号'},
            outputs: [{kind: 'none', label: '无'}],
        }],
    };
    const controller = createController(async (type, payload) => {
        calls.push({type, payload});
        if (type === 'checkpoint.record.get') {return reply(type, {...rowPayload, status: 'idle', steps: []});}
        if (type === 'checkpoint.record.start') {return reply(type, {status: 'recording'});}
        if (type === 'checkpoint.record.stop') {return reply(type, rowPayload);}
        return reply(type, {saved: true});
    });

    await flush();
    await controller.launch();
    await controller.start();
    await controller.stop();
    const rowStep = controller.view.procedureSteps.find((step) => step.stepId === 'confirm-shipment');
    assert.equal(rowStep?.mapping, 'row_action:confirmShipment');
    assert.equal(rowStep?.rowTargetText, '（目标行：订单编号 = SO-002）');
    assert.equal(rowStep?.options.at(-1)?.label, '行操作：确认发货（按订单编号定位）');
    controller.setName('查询并确认发货');
    assert.equal(await controller.save(), true);
    assert.deepEqual(calls.at(-1), {
        type: 'checkpoint.record.save',
        payload: {
            kind: 'procedure',
            name: '查询并确认发货',
            mappings: [
                {stepId: 'fill-order', kind: 'input', fieldKey: 'orderNo'},
                {
                    stepId: 'confirm-shipment',
                    kind: 'row_action',
                    actionIntent: 'confirmShipment',
                    primaryKeyFieldKey: 'orderNo',
                    inputKey: 'orderNo',
                },
            ],
            outputKind: 'none',
        },
    });
    controller.unmount();
});

test('failed and thrown setup reads expose errors without dropping the setup surface', async () => {
    const failed = createCheckpointRecorderController({
        sendAction: async (type) => failure(type, '状态读取失败'),
    });
    await flush();
    await failed.launch();
    assert.equal(failed.view.phase, 'idle');
    assert.equal(failed.view.visible, true);
    assert.equal(failed.view.error, '状态读取失败');

    const thrown = createCheckpointRecorderController({
        sendAction: async () => {throw new Error('状态读取异常');},
    });
    await flush();
    await thrown.launch();
    assert.equal(thrown.view.phase, 'idle');
    assert.equal(thrown.view.visible, true);
    assert.equal(thrown.view.error, '状态读取异常');
    failed.unmount();
    thrown.unmount();
});
