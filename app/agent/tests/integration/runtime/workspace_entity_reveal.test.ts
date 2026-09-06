import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceEntityReveal} from '@rpa/workspace/runtime';

test('Workspace entity hover never activates or binds a background tab', async () => {
    let active = 'tab-other';
    let awaited = false;
    const reveal = createWorkspaceEntityReveal({
        workspaceName: 'ws',
        tabs: {
            getActiveTab: () => ({name: active}),
            hasTab: (name: string) => name === 'tab-1' || name === 'tab-other',
            setActiveTab: (name: string) => {active = name;},
            awaitTabPage: async () => {awaited = true; throw new Error('background hover must not bind a page');},
        } as never,
        runStepsDeps: {config: {waitPolicy: {pageReadyTimeoutMs: 500}}} as never,
    });

    const result = await reveal({
        profileName: 'orders',
        businessTag: 'order.form',
        tabName: 'tab-1',
        mode: 'hover',
    });
    assert.equal(result.status, 'stale');
    assert.equal(active, 'tab-other');
    assert.equal(awaited, false);
});

test('Workspace entity reveal activates the requested tab before resolving its Page', async () => {
    let active = 'tab-other';
    let activeWhenAwaited: string | null = null;
    const reveal = createWorkspaceEntityReveal({
        workspaceName: 'ws',
        tabs: {
            getActiveTab: () => ({name: active}),
            hasTab: (name: string) => name === 'tab-1' || name === 'tab-other',
            setActiveTab: (name: string) => {active = name;},
            awaitTabPage: async () => {
                activeWhenAwaited = active;
                return {isClosed: () => true};
            },
        } as never,
        runStepsDeps: {config: {waitPolicy: {pageReadyTimeoutMs: 500}}} as never,
    });

    const result = await reveal({
        profileName: 'orders',
        businessTag: 'order.form',
        tabName: 'tab-1',
        mode: 'reveal',
    });
    assert.equal(result.status, 'stale');
    assert.equal(active, 'tab-1');
    assert.equal(activeWhenAwaited, 'tab-1');
});
