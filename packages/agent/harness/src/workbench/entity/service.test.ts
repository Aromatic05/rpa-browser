import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkbenchEntityService} from './service';
import type {WorkspaceEntityReveal} from '@rpa/workspace/runtime';

const inertDeps = {
    config: {waitPolicy: {pageReadyTimeoutMs: 500}},
} as never;

const inertReveal: WorkspaceEntityReveal = async () => ({status: 'stale', message: 'not used'});

test('registered EntityRef is opaque and never exposes semantic lookup keys', () => {
    const service = createWorkbenchEntityService({
        workspaceName: 'ws',
        runStepsDeps: inertDeps,
        revealEntity: inertReveal,
    });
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

test('reveal delegates the stored semantic target to the Workspace capability without exposing it in EntityRef', async () => {
    const calls: Parameters<WorkspaceEntityReveal>[0][] = [];
    const revealEntity: WorkspaceEntityReveal = async (input) => {
        calls.push(input);
        return {status: 'highlighted'};
    };
    const service = createWorkbenchEntityService({workspaceName: 'ws', runStepsDeps: inertDeps, revealEntity});
    const ref = service.register({
        label: 'Order form', profileName: 'orders', entityKey: 'orderForm', businessTag: 'order.form', tabName: 'tab-1',
    });
    assert.ok(ref.revealTarget);
    const result = await service.reveal(ref.revealTarget, 'hover', 450);
    assert.equal(result.status, 'highlighted');
    assert.deepEqual(calls, [{
        profileName: 'orders',
        businessTag: 'order.form',
        tabName: 'tab-1',
        mode: 'hover',
        highlightMs: 450,
    }]);
});

test('expired reveal handle stays a historical label boundary instead of guessing a selector', async () => {
    let called = false;
    const service = createWorkbenchEntityService({
        workspaceName: 'ws',
        runStepsDeps: inertDeps,
        revealEntity: async () => {
            called = true;
            return {status: 'highlighted'};
        },
    });
    const result = await service.reveal('missing-handle', 'reveal');
    assert.equal(result.status, 'stale');
    assert.equal(result.entity.resolvable, false);
    assert.equal(called, false);
});
