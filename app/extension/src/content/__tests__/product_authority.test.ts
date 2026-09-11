import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {
    browserContentCommandAuthority,
    guardContentProductClient,
    type ContentCommandAuthority,
} from '../product_authority.js';
import type {ProductBackendClient, WorkbenchBackendClient} from '../../shared/product_transport.js';
import {ProductFaultError} from '@rpa/shared/product';

const fakeClient = (calls: string[]): ProductBackendClient => {
    const workbench = {
        snapshot: async () => {
            calls.push('workbench.snapshot');
            return {workspace: 'ws-1', modelConfigured: true, chats: [], programs: [], openPrograms: [], activeTurns: [], runs: [], connection: 'connected'};
        },
        programList: async () => {
            calls.push('workbench.programList');
            return [];
        },
        programUpdateDraft: async () => {
            calls.push('workbench.programUpdateDraft');
            return {};
        },
        runStop: async () => {
            calls.push('workbench.runStop');
            return {};
        },
    } as unknown as WorkbenchBackendClient;
    return {
        workspaceView: async () => {
            calls.push('workspaceView');
            return {workspace: 'ws-1'};
        },
        listTasks: async () => ({active: [], history: []}),
        startTask: async () => {
            calls.push('startTask');
            return {};
        },
        taskView: async () => ({}),
        events: async () => ({events: [], nextSeq: 0, gap: false}),
        pauseTask: async () => ({}),
        resumeTask: async () => ({}),
        stopTask: async () => ({}),
        retryTask: async () => ({}),
        saveAutomation: async (_taskId, name) => ({saved: true, name}),
        approve: async () => ({}),
        deny: async () => ({}),
        answer: async () => ({}),
        chooseRecovery: async () => ({}),
        beginGuidance: async () => ({}),
        returnControl: async () => ({}),
        beginAuthoring: async () => {
            calls.push('beginAuthoring');
            return {};
        },
        endAuthoring: async () => ({}),
        librarySummary: async () => ({}),
        workbench,
    };
};

test('content authority keeps projection reads available but denies privileged Product/Workbench commands without a trusted event', async () => {
    const calls: string[] = [];
    let active = false;
    const authority: ContentCommandAuthority = {isActive: () => active};
    const client = guardContentProductClient(fakeClient(calls), authority);

    await client.workspaceView();
    await client.workbench?.snapshot();
    await client.workbench?.programList();
    assert.deepEqual(calls, ['workspaceView', 'workbench.snapshot', 'workbench.programList']);

    const denied = async (run: () => Promise<unknown>): Promise<void> => {
        await assert.rejects(run, (error: unknown) =>
            error instanceof ProductFaultError
            && error.fault.code === 'ERR_UNTRUSTED_PRODUCT_CALLER'
            && error.fault.category === 'precondition');
    };
    await denied(async () => await client.startTask('synthetic prompt'));
    await denied(async () => await client.beginAuthoring({activity: 'annotate'}));
    await denied(async () => await client.workbench!.programUpdateDraft('doc-1', 'synthetic source'));
    await denied(async () => await client.workbench!.runStop('run-1'));
    assert.deepEqual(calls, ['workspaceView', 'workbench.snapshot', 'workbench.programList']);

    active = true;
    await client.startTask('real prompt');
    await client.beginAuthoring({activity: 'annotate'});
    await client.workbench?.programUpdateDraft('doc-1', 'real source');
    await client.workbench?.runStop('run-1');
    assert.deepEqual(calls.slice(-4), ['startTask', 'beginAuthoring', 'workbench.programUpdateDraft', 'workbench.runStop']);
});

test('browser content authority never treats synthetic DOM events as command provenance', () => {
    const dom = new JSDOM('<!doctype html><button id="run">Run</button>');
    const authority = browserContentCommandAuthority(dom.window.document);
    try {
        const button = dom.window.document.getElementById('run');
        assert.ok(button);
        button.dispatchEvent(new dom.window.MouseEvent('click', {bubbles: true}));
        assert.equal(authority.isActive(), false, 'synthetic click is never trusted');
        button.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
        assert.equal(authority.isActive(), false, 'synthetic keyboard event is never trusted');
    } finally {
        authority.dispose?.();
    }
});
