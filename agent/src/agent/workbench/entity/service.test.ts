import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkbenchEntityService, selectEntityRootLocatorId} from './service';

const inertDeps = {
    config: {waitPolicy: {pageReadyTimeoutMs: 500}},
} as never;

test('registered EntityRef is opaque and never exposes semantic lookup keys', () => {
    const tabs = {
        getActiveTab: () => ({name: 'tab-1'}),
        hasTab: () => true,
        setActiveTab: () => undefined,
        awaitTabPage: async () => {throw new Error('not used');},
    } as never;
    const service = createWorkbenchEntityService({workspaceName: 'ws', tabs, runStepsDeps: inertDeps});
    const ref = service.register({
        label: 'Order form',
        profileName: 'orders',
        entityKey: 'orderForm',
        businessTag: 'order.form',
        tabName: 'tab-1',
    });
    assert.ok(ref.revealTarget);
    const serialized = JSON.stringify(ref);
    assert.equal(serialized.includes('order.form'), false);
    assert.equal(serialized.includes('orderForm'), false);
    assert.equal(serialized.includes('orders'), false);
    assert.equal(service.get(ref.revealTarget)?.label, 'Order form');
});

test('hover never switches a background tab and reports the Entity as stale for that hover', async () => {
    let active = 'tab-other';
    const tabs = {
        getActiveTab: () => ({name: active}),
        hasTab: (name: string) => name === 'tab-1' || name === 'tab-other',
        setActiveTab: (name: string) => {active = name;},
        awaitTabPage: async () => {throw new Error('hover must not bind a background page');},
    } as never;
    const service = createWorkbenchEntityService({workspaceName: 'ws', tabs, runStepsDeps: inertDeps});
    const ref = service.register({
        label: 'Order form', profileName: 'orders', entityKey: 'orderForm', businessTag: 'order.form', tabName: 'tab-1',
    });
    const revealTarget = ref.revealTarget;
    assert.ok(revealTarget);
    const hover = await service.reveal(revealTarget, 'hover');
    assert.equal(hover.status, 'stale');
    assert.equal(active, 'tab-other');
});

test('expired reveal handle stays a historical label boundary instead of guessing a selector', async () => {
    const tabs = {
        getActiveTab: () => ({name: 'tab-1'}),
        hasTab: () => true,
        setActiveTab: () => undefined,
        awaitTabPage: async () => {throw new Error('not used');},
    } as never;
    const service = createWorkbenchEntityService({workspaceName: 'ws', tabs, runStepsDeps: inertDeps});
    const result = await service.reveal('missing-handle', 'reveal');
    assert.equal(result.status, 'stale');
    assert.equal(result.entity.resolvable, false);
});

test('Entity reveal locator selection is anchored to the Entity root, never its action member control', () => {
    const selected = selectEntityRootLocatorId(
        [{businessTag: 'order.form', nodeId: 'root-node'}],
        {
            'root-node': ['locator-root'],
            'submit-button-node': ['locator-action-member'],
        },
        'order.form',
    );
    assert.deepEqual(selected, {status: 'resolved', locatorId: 'locator-root'});
});
