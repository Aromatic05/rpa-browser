import test from 'node:test';
import assert from 'node:assert/strict';
import type {Action} from '@rpa/shared/action';
import {
    createFloatingController,
    type FloatingControllerDeps,
    type FloatingUIOptions,
} from '../panels/floating/controller.js';

const flush = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
};

const result = (type: string, payload: Record<string, unknown>): Action => ({
    v: 1,
    id: `${type}-result`,
    type: `${type}.result`,
    payload,
});

const runningSnapshot = (sessionId = 'session-r'): Record<string, unknown> => ({
    sessionId,
    state: 'running',
    createdAt: 1,
    startedAt: 1,
    endedAt: null,
    request: {prompt: 'long', provider: 'faux', model: 'faux-model'},
    result: null,
    error: null,
    reportAvailable: false,
    resumable: false,
});

const settledSnapshot = (state: 'completed' | 'cancelled', reportAvailable = false): Record<string, unknown> => ({
    sessionId: 'session-r',
    state,
    createdAt: 1,
    startedAt: 1,
    endedAt: 2,
    request: {prompt: 'run a program', provider: 'faux', model: 'faux-model', executionMode: 'program'},
    result: state === 'completed' ? {text: 'program complete', executionMode: 'program', programs: []} : null,
    error: null,
    reportAvailable,
    resumable: false,
});

const reportPayload = (): Record<string, unknown> => ({
    run: {provider: 'faux', model: 'faux-model', executionMode: 'program'},
    terminal: {status: 'completed', output: 'orders summarized'},
    toolMetrics: {turns: 2, toolCalls: 1, effectCalls: 0, failedToolCalls: 0, repair: {rewindCalls: 0, rollbackCalls: 0, patchCalls: 0, recomputeCalls: 0, refreshCalls: 0}},
    effects: {availability: 'not-exposed', worldEffectCalls: 0, failedWorldChangingEffects: [], compensationEffects: []},
    programs: [{index: 0, status: 'completed', source: 'main.dsl'}],
    savedArtifacts: [],
    toolCalls: [],
});

const deps = (confirmPrune?: (message: string) => boolean): FloatingControllerDeps => ({
    mountCheckpointRecorderUI: () => ({setVisible: () => undefined, onPageChanged: () => undefined, unmount: () => undefined}),
    mountEntityRulesBrowserUI: () => ({setVisible: () => undefined, refresh: async () => undefined, close: async () => undefined, unmount: () => undefined}),
    ...(confirmPrune ? {confirmPrune} : {}),
});

const options = (onAction: FloatingUIOptions['onAction']): FloatingUIOptions => ({
    tabName: 'page-tab',
    workspaceName: 'ws-1',
    onAction,
});

test('controller loads a durable agent report through the workspace-scoped action flow', async () => {
    const sent: Array<{type: string; payload?: Record<string, unknown>; address?: {workspaceName?: string}}> = [];
    const controller = createFloatingController(options(async (type, payload, address) => {
        sent.push({type, payload, address});
        if (type === 'agent.sessions.list') {return result(type, {sessions: [settledSnapshot('completed', true)]});}
        if (type === 'agent.sessions.report') {return result(type, {sessionId: payload?.sessionId, report: reportPayload()});}
        return result(type, {});
    }), deps());
    try {
        await flush();
        await controller.agentHandlers.report?.('session-r');
        const reportCall = sent.findLast((call) => call.type === 'agent.sessions.report');
        assert.deepEqual(reportCall?.payload, {sessionId: 'session-r'});
        assert.deepEqual(reportCall?.address, {workspaceName: 'ws-1'});
        assert.equal(controller.view.agentReport?.status, 'loaded');
        assert.deepEqual(controller.view.agent.report?.lines.slice(0, 4), [
            'terminal: completed — orders summarized',
            'run: faux · faux-model · program',
            'governance: unavailable',
            'tool metrics: turns: 2 · toolCalls: 1 · effectCalls: 0 · failedToolCalls: 0 · rewind: 0 · rollback: 0 · patch: 0 · recompute: 0 · refresh: 0',
        ]);
    } finally {
        controller.unmount();
    }
});

test('controller keeps agent list refresh single-flight and preserves settled sessions', async () => {
    const pending: Array<(action: Action) => void> = [];
    let listCalls = 0;
    const controller = createFloatingController(options(async (type) => {
        if (type === 'agent.sessions.list') {
            listCalls += 1;
            if (listCalls === 1) {return result(type, {sessions: [settledSnapshot('cancelled')]});}
            return await new Promise<Action>((resolve) => {pending.push(resolve);});
        }
        return result(type, {});
    }), deps());
    try {
        await flush();
        const initialCalls = listCalls;
        const first = controller.agentHandlers.list();
        const second = controller.agentHandlers.list();
        await flush();
        assert.equal(listCalls, initialCalls + 1);
        assert.equal(pending.length, 1);
        pending[0]?.(result('agent.sessions.list', {sessions: [runningSnapshot()]}));
        await first;
        await second;
        assert.equal(controller.view.agentSessions[0]?.state, 'cancelled');
    } finally {
        controller.unmount();
    }
});

test('controller keeps agent start single-flight and scopes cancellation to the selected workspace', async () => {
    const pendingStarts: Array<(action: Action) => void> = [];
    const sent: Array<{type: string; payload?: Record<string, unknown>; address?: {workspaceName?: string}}> = [];
    let cancelled = false;
    const controller = createFloatingController(options(async (type, payload, address) => {
        sent.push({type, payload, address});
        if (type === 'agent.sessions.list') {return result(type, {sessions: [runningSnapshot()]});}
        if (type === 'agent.sessions.start') {return await new Promise<Action>((resolve) => {pendingStarts.push(resolve);});}
        if (type === 'agent.sessions.cancel') {
            cancelled = true;
            return result(type, {sessionId: payload?.sessionId, ...settledSnapshot('cancelled')});
        }
        return result(type, {});
    }), deps());
    try {
        await flush();
        controller.view.agentInputs.prompt = ' run this ';
        controller.view.agentInputs.provider = ' faux ';
        controller.view.agentInputs.model = ' model ';
        const first = controller.agentHandlers.start(controller.view.agentInputs);
        const second = controller.agentHandlers.start(controller.view.agentInputs);
        await flush();
        assert.equal(sent.filter((call) => call.type === 'agent.sessions.start').length, 1);
        pendingStarts[0]?.(result('agent.sessions.start', runningSnapshot('session-new')));
        await first;
        await second;
        const startCall = sent.findLast((call) => call.type === 'agent.sessions.start');
        assert.deepEqual(startCall?.payload, {prompt: 'run this', provider: 'faux', model: 'model'});
        await controller.agentHandlers.cancel('session-r');
        assert.equal(cancelled, true);
        const cancelCall = sent.findLast((call) => call.type === 'agent.sessions.cancel');
        assert.deepEqual(cancelCall?.payload, {sessionId: 'session-r'});
        assert.deepEqual(cancelCall?.address, {workspaceName: 'ws-1'});
        assert.equal(controller.view.agentSessions.find((session) => session.sessionId === 'session-r')?.state, 'cancelled');
    } finally {
        controller.unmount();
    }
});

test('controller confirms pruning, refreshes after pruning, and clears agent view state', async () => {
    const confirmations: string[] = [];
    const sent: string[] = [];
    let allowPrune = false;
    const controller = createFloatingController(options(async (type) => {
        sent.push(type);
        if (type === 'agent.sessions.list') {return result(type, {sessions: [settledSnapshot('completed')]});}
        return result(type, {});
    }), deps((message) => {
        confirmations.push(message);
        return allowPrune;
    }));
    try {
        await flush();
        await controller.agentHandlers.prune?.(5);
        assert.equal(sent.includes('agent.sessions.prune'), false);
        allowPrune = true;
        await controller.agentHandlers.prune?.(5);
        assert.equal(sent.includes('agent.sessions.prune'), true);
        assert.equal(sent.filter((type) => type === 'agent.sessions.list').length, 2);
        assert.deepEqual(confirmations, [
            'Delete all but the most recent 5 settled sessions? This cannot be undone.',
            'Delete all but the most recent 5 settled sessions? This cannot be undone.',
        ]);
        controller.agentHandlers.clear();
        assert.deepEqual(controller.view.agentSessions, []);
        assert.equal(controller.view.agentSelectedSessionId, null);
        assert.equal(controller.view.agentReport, null);
        assert.deepEqual(controller.view.agentInteractions, []);
    } finally {
        controller.unmount();
    }
});
