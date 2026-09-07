import test from 'node:test';
import assert from 'node:assert/strict';
import {createEntityRulesController} from '../panels/entity_rules/controller.js';
import type {Action} from '@rpa/shared/action';

const flush = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
};

const reply = (type: string, payload: Record<string, unknown>): Action => ({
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

const rules = [{
    profileName: 'orders-page-rule',
    label: '订单页面',
    pageKind: 'table' as const,
    urlPattern: '/orders',
    entityCount: 2,
}];

const view = {
    ...rules[0],
    entities: [
        {
            profileName: 'orders-page-rule',
            businessTag: 'orders.query',
            entityKind: 'form' as const,
            label: '订单查询',
            fields: [{fieldKey: 'orderNo', label: '订单编号', targetKind: 'form.field' as const}],
            actions: [{actionIntent: 'query', label: '查询', targetKind: 'form.action' as const}],
            rowActions: [],
            columns: [],
            hasPagination: false,
        },
        {
            profileName: 'orders-page-rule',
            businessTag: 'orders.table',
            entityKind: 'table' as const,
            label: '订单列表',
            fields: [],
            actions: [{actionIntent: 'export', label: '导出', targetKind: 'table.module_action' as const}],
            rowActions: [{actionIntent: 'confirmShipment', label: '确认发货', targetKind: 'table.row_action' as const}],
            primaryKey: {fieldKey: 'orderNo', label: '订单编号'},
            columns: [{fieldKey: 'orderNo', label: '订单编号', primaryKey: true, actionCount: 0}],
            hasPagination: true,
        },
    ],
};

const options = (
    sendAction: (type: string, payload?: Record<string, unknown>) => Promise<Action>,
    previews: unknown[] = [],
    edits: string[] = [],
    active: boolean[] = [],
) => ({
    pageUrl: () => 'https://example.test/orders',
    sendAction,
    onCreate: () => undefined,
    onEdit: (profileName: string) => {edits.push(profileName);},
    onPreview: async (selection: unknown) => {
        previews.push(selection);
        return true;
    },
    onActiveChange: (value: boolean) => {active.push(value);},
});

test('rules controller lists rules, opens details, previews, and edits the current profile', async () => {
    const previews: unknown[] = [];
    const edits: string[] = [];
    const active: boolean[] = [];
    const controller = createEntityRulesController(options(async (type) =>
        type === 'entity_rules.list' ? reply(type, {rules}) : reply(type, {view}), previews, edits, active));

    await controller.launch();
    assert.equal(controller.view.phase, 'list');
    assert.equal(controller.view.visible, true);
    assert.equal(controller.view.busy, false);
    assert.deepEqual(controller.view.rules, rules);
    assert.equal(controller.view.ruleCards[0]?.current, true);

    await controller.openDetail('orders-page-rule');
    assert.equal(controller.view.phase, 'detail');
    assert.equal(controller.view.selectedEntity?.businessTag, 'orders.query');
    assert.deepEqual(controller.view.entityCards[0]?.descriptions, ['字段：订单编号', '操作：查询']);
    assert.deepEqual(controller.view.entityCards[1]?.descriptions, ['操作：导出', '行操作：确认发货', '列：订单编号（主键）', '分页']);

    await controller.togglePreview();
    assert.deepEqual(previews.at(-1), {
        profileName: 'orders-page-rule',
        businessTag: 'orders.query',
        entityKind: 'form',
    });
    assert.equal(controller.view.previewActive, true);
    await controller.editCurrent();
    assert.equal(edits.at(-1), 'orders-page-rule');
    assert.equal(previews.at(-1), null);
    assert.equal(controller.view.phase, 'closed');
    assert.deepEqual(active, [true, false]);
    controller.unmount();
});

test('closing and refreshing rule details always clear the page preview', async () => {
    const previews: unknown[] = [];
    const controller = createEntityRulesController(options(async (type) =>
        type === 'entity_rules.list' ? reply(type, {rules}) : reply(type, {view}), previews));

    await controller.launch();
    await controller.openDetail('orders-page-rule');
    await controller.togglePreview();
    await controller.close();
    assert.equal(previews.at(-1), null);
    assert.equal(controller.view.visible, false);

    await controller.launch();
    await controller.openDetail('orders-page-rule');
    await controller.togglePreview();
    await controller.refresh();
    assert.equal(previews.at(-1), null);
    assert.equal(controller.view.phase, 'list');
    assert.equal(controller.view.detail, null);
    controller.unmount();
});

test('late list responses cannot revive a closed rule controller', async () => {
    let resolveFirst!: (action: Action) => void;
    const firstList = new Promise<Action>((resolve) => {resolveFirst = resolve;});
    let listCalls = 0;
    const controller = createEntityRulesController(options(async (type) => {
        if (type !== 'entity_rules.list') {return reply(type, {view});}
        listCalls += 1;
        return listCalls === 1 ? await firstList : reply(type, {rules});
    }));

    const firstLaunch = controller.launch();
    await flush();
    assert.equal(controller.view.busy, true);
    await controller.close();
    resolveFirst(reply('entity_rules.list', {rules}));
    await firstLaunch;
    assert.equal(controller.view.visible, false);
    assert.equal(controller.view.phase, 'closed');

    await controller.launch();
    assert.equal(listCalls, 2);
    assert.equal(controller.view.visible, true);
    assert.equal(controller.view.rules[0]?.label, '订单页面');
    controller.unmount();
});

test('failed and thrown rule requests manage busy and error state', async () => {
    let resolveList!: (action: Action) => void;
    const pending = new Promise<Action>((resolve) => {resolveList = resolve;});
    const controller = createEntityRulesController(options(async (type) => {
        if (type === 'entity_rules.list') {return await pending;}
        throw new Error('详情请求失败');
    }));

    const list = controller.launch();
    assert.equal(controller.view.busy, true);
    resolveList(failure('entity_rules.list', '列表读取失败'));
    await list;
    assert.equal(controller.view.busy, false);
    assert.equal(controller.view.error, '列表读取失败');

    await controller.openDetail('missing');
    assert.equal(controller.view.error, '列表读取失败');

    const validController = createEntityRulesController(options(async (type) =>
        type === 'entity_rules.list' ? reply(type, {rules}) : (() => {throw new Error('详情请求失败');})()));
    await validController.launch();
    await validController.openDetail('orders-page-rule');
    assert.equal(validController.view.busy, false);
    assert.equal(validController.view.error, '详情请求失败');
    controller.unmount();
    validController.unmount();
});

test('failed previews remain inactive and Escape closes with cleanup', async () => {
    const previews: unknown[] = [];
    const controller = createEntityRulesController({
        ...options(async (type) => type === 'entity_rules.list' ? reply(type, {rules}) : reply(type, {view}), previews),
        onPreview: async (selection: unknown) => {
            previews.push(selection);
            return selection === null;
        },
    });

    await controller.launch();
    await controller.openDetail('orders-page-rule');
    await controller.togglePreview();
    assert.equal(controller.view.error, '无法在当前页面查看这条规则');
    assert.equal(controller.view.previewActive, false);
    assert.equal(controller.view.busy, false);
    assert.equal(controller.handleEscapeKey(), true);
    await flush();
    assert.equal(controller.view.phase, 'closed');
    assert.equal(previews.at(-1), null);
    assert.equal(controller.view.focusTarget, 'launcher');
    controller.unmount();
});

test('unmount invalidates active previews and active state', async () => {
    const previews: unknown[] = [];
    const active: boolean[] = [];
    const controller = createEntityRulesController(options(async (type) =>
        type === 'entity_rules.list' ? reply(type, {rules}) : reply(type, {view}), previews, [], active));

    await controller.launch();
    await controller.openDetail('orders-page-rule');
    await controller.togglePreview();
    controller.unmount();
    assert.equal(previews.at(-1), null);
    assert.equal(active.at(-1), false);
    assert.equal(controller.view.visible, false);
    assert.equal(controller.view.launcherVisible, false);
    await controller.launch();
    assert.equal(controller.view.phase, 'closed');
});

test('invalid persisted rules stay visible and cannot be opened', async () => {
    let getCalls = 0;
    const controller = createEntityRulesController(options(async (type) => {
        if (type === 'entity_rules.get') {getCalls += 1;}
        return reply(type, {
            rules: [{
                profileName: 'broken-profile',
                label: 'broken-profile',
                entityCount: 0,
                status: 'invalid',
                error: '规则文件无效或迁移失败',
            }],
        });
    }));

    await controller.launch();
    assert.equal(controller.view.rules[0]?.status, 'invalid');
    assert.equal(controller.view.ruleCards[0]?.invalid, true);
    assert.equal(controller.view.ruleCards[0]?.rule.error, '规则文件无效或迁移失败');
    await controller.openDetail('broken-profile');
    assert.equal(getCalls, 0);
    assert.equal(controller.view.phase, 'list');
    controller.unmount();
});
