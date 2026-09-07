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
    await new Promise((resolve) => setTimeout(resolve, 0));
};

const result = (type: string, payload: Record<string, unknown>): Action => ({
    v: 1,
    id: `${type}-result`,
    type: `${type}.result`,
    payload,
});

const failed = (type: string, message: string): Action => ({
    v: 1,
    id: `${type}-failed`,
    type: `${type}.failed`,
    payload: {code: 'ERR_STALE', message},
});

const pausedSession = (sessionId: string): Record<string, unknown> => ({
    sessionId,
    state: 'paused',
    createdAt: sessionId === 'session-a' ? 2 : 1,
    startedAt: 1,
    endedAt: 2,
    request: {prompt: 'run a program', provider: 'faux', model: 'faux-model', executionMode: 'program'},
    result: null,
    error: null,
    reportAvailable: false,
    resumable: true,
});

const completedSession = (sessionId: string): Record<string, unknown> => ({
    ...pausedSession(sessionId),
    state: 'completed',
    result: {text: 'program complete', executionMode: 'program', programs: []},
    resumable: false,
});

const cancelledSession = (sessionId: string, reason: string): Record<string, unknown> => ({
    ...pausedSession(sessionId),
    state: 'cancelled',
    error: {code: 'ERR_SESSION_INTERACTION_DENIED', message: reason},
    resumable: false,
});

const interaction = (id: string, sessionId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    id,
    sessionId,
    kind: 'irreversible-effect-approval',
    status: 'pending',
    createdAt: 1000,
    deadlineAt: 901000,
    revision: 0,
    prompt: 'Approve irreversible effect for step send-order',
    evidence: {summary: 'Send order to downstream API', riskLevel: 'high', toolName: 'http.send'},
    decision: null,
    ...overrides,
});

const deps = (): FloatingControllerDeps => ({
    mountCheckpointRecorderUI: () => ({setVisible: () => undefined, onPageChanged: () => undefined, unmount: () => undefined}),
    mountEntityRulesBrowserUI: () => ({setVisible: () => undefined, refresh: async () => undefined, close: async () => undefined, unmount: () => undefined}),
});

const options = (onAction: FloatingUIOptions['onAction']): FloatingUIOptions => ({
    tabName: 'page-tab',
    workspaceName: 'ws-1',
    onAction,
});

test('controller approval resolves a paused session and refreshes it to completed', async () => {
    let approved = false;
    const sent: Array<{type: string; payload?: Record<string, unknown>; address?: {workspaceName?: string}}> = [];
    const controller = createFloatingController(options(async (type, payload, address) => {
        sent.push({type, payload, address});
        if (type === 'agent.sessions.list') {
            return result(type, {sessions: [approved ? completedSession('session-a') : pausedSession('session-a')]});
        }
        if (type === 'agent.interactions.list') {
            return result(type, {sessionId: payload?.sessionId, interactions: approved ? [] : [interaction('it-1', 'session-a')]});
        }
        if (type === 'agent.interactions.approve') {
            approved = true;
            return result(type, {session: completedSession('session-a')});
        }
        return result(type, {});
    }), deps());
    try {
        await flush();
        assert.equal(controller.view.agentSelectedSessionId, 'session-a');
        assert.equal(controller.view.agentInteractions[0]?.id, 'it-1');
        await controller.agentHandlers.approve?.({sessionId: 'session-a', interactionId: 'it-1', revision: 0});
        await flush();
        const approveCall = sent.findLast((call) => call.type === 'agent.interactions.approve');
        assert.deepEqual(approveCall?.payload, {
            sessionId: 'session-a',
            interactionId: 'it-1',
            revision: 0,
            approvedBy: 'extension-operator',
        });
        assert.deepEqual(approveCall?.address, {workspaceName: 'ws-1'});
        assert.equal(sent.filter((call) => call.type === 'agent.interactions.approve').length, 1);
        assert.equal(controller.view.agentSessions[0]?.state, 'completed');
        assert.deepEqual(controller.view.agentInteractions, []);
    } finally {
        controller.unmount();
    }
});

test('controller denial sends the required reason and exposes the terminal cancellation reason', async () => {
    let denied = false;
    const reason = 'would leak customer data';
    const sent: Array<{type: string; payload?: Record<string, unknown>}> = [];
    const controller = createFloatingController(options(async (type, payload) => {
        sent.push({type, payload});
        if (type === 'agent.sessions.list') {
            return result(type, {sessions: [denied ? cancelledSession('session-a', reason) : pausedSession('session-a')]});
        }
        if (type === 'agent.interactions.list') {
            return result(type, {sessionId: payload?.sessionId, interactions: denied ? [] : [interaction('it-1', 'session-a')]});
        }
        if (type === 'agent.interactions.deny') {
            denied = true;
            return result(type, {session: cancelledSession('session-a', reason)});
        }
        return result(type, {});
    }), deps());
    try {
        await flush();
        await controller.agentHandlers.deny?.({sessionId: 'session-a', interactionId: 'it-1', revision: 0, reason: `  ${reason}  `});
        await flush();
        const denyCall = sent.findLast((call) => call.type === 'agent.interactions.deny');
        assert.deepEqual(denyCall?.payload, {
            sessionId: 'session-a',
            interactionId: 'it-1',
            revision: 0,
            deniedBy: 'extension-operator',
            reason,
        });
        assert.equal(controller.view.agentSessions[0]?.state, 'cancelled');
        assert.equal(controller.view.agentSessions[0]?.error?.message.includes(reason), true);
        assert.deepEqual(controller.view.agentInteractions, []);
    } finally {
        controller.unmount();
    }
});

test('controller re-fetches interactions after a stale decision and re-enables the decision', async () => {
    let interactionCalls = 0;
    const controller = createFloatingController(options(async (type, payload) => {
        if (type === 'agent.sessions.list') {return result(type, {sessions: [pausedSession('session-a')]});}
        if (type === 'agent.interactions.list') {
            interactionCalls += 1;
            return result(type, {sessionId: payload?.sessionId, interactions: [interaction('it-1', 'session-a')]});
        }
        if (type === 'agent.interactions.approve') {return failed(type, 'stale revision for it-1: expected 0, got 1');}
        return result(type, {});
    }), deps());
    try {
        await flush();
        const before = interactionCalls;
        await controller.agentHandlers.approve?.({sessionId: 'session-a', interactionId: 'it-1', revision: 1});
        await flush();
        assert.equal(controller.view.agentInteractionError?.kind, 'decision');
        assert.match(controller.view.agentInteractionError?.message ?? '', /stale revision/);
        assert.equal(controller.view.agentPendingDecisions.has('it-1'), false);
        assert.equal(interactionCalls > before, true);
        assert.equal(controller.view.agent.interactionsLoading, false);
    } finally {
        controller.unmount();
    }
});

test('controller binds an in-flight decision to its original session when selection changes', async () => {
    const pendingApproves: Array<(action: Action) => void> = [];
    let sessionACompleted = false;
    const sent: Array<{type: string; payload?: Record<string, unknown>}> = [];
    const controller = createFloatingController(options(async (type, payload) => {
        sent.push({type, payload});
        if (type === 'agent.sessions.list') {
            return result(type, {
                sessions: [sessionACompleted ? completedSession('session-a') : pausedSession('session-a'), pausedSession('session-b')],
            });
        }
        if (type === 'agent.interactions.list') {
            const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : '';
            return result(type, {sessionId, interactions: [interaction(sessionId === 'session-a' ? 'it-a' : 'it-b', sessionId)]});
        }
        if (type === 'agent.interactions.approve') {
            return await new Promise<Action>((resolve) => {pendingApproves.push(resolve);});
        }
        return result(type, {});
    }), deps());
    try {
        await flush();
        await controller.agentHandlers.select?.('session-a');
        const approve = controller.agentHandlers.approve?.({sessionId: 'session-a', interactionId: 'it-a', revision: 0});
        await flush();
        await controller.agentHandlers.select?.('session-b');
        assert.equal(controller.view.agentSelectedSessionId, 'session-b');
        sessionACompleted = true;
        pendingApproves[0]?.(result('agent.interactions.approve', {session: completedSession('session-a')}));
        await approve;
        await flush();
        const approveCall = sent.findLast((call) => call.type === 'agent.interactions.approve');
        assert.deepEqual(approveCall?.payload, {
            sessionId: 'session-a',
            interactionId: 'it-a',
            revision: 0,
            approvedBy: 'extension-operator',
        });
        assert.equal(controller.view.agentSelectedSessionId, 'session-b');
        assert.equal(controller.view.agentInteractionsSessionId, 'session-b');
        assert.equal(controller.view.agentInteractions[0]?.id, 'it-b');
        assert.equal(controller.view.agentSessions.find((session) => session.sessionId === 'session-a')?.state, 'completed');
    } finally {
        controller.unmount();
    }
});

test('controller latches repeated interaction refreshes to one request', async () => {
    const pendingLists: Array<(action: Action) => void> = [];
    let interactionCalls = 0;
    const controller = createFloatingController(options(async (type, payload) => {
        if (type === 'agent.sessions.list') {return result(type, {sessions: [pausedSession('session-a')]});}
        if (type === 'agent.interactions.list') {
            interactionCalls += 1;
            if (interactionCalls === 1) {return result(type, {sessionId: payload?.sessionId, interactions: [interaction('it-1', 'session-a')]});}
            return await new Promise<Action>((resolve) => {pendingLists.push(resolve);});
        }
        return result(type, {});
    }), deps());
    try {
        await flush();
        const first = controller.agentHandlers.select?.('session-a');
        const second = controller.agentHandlers.select?.('session-a');
        await flush();
        assert.equal(interactionCalls, 2);
        assert.equal(pendingLists.length, 1);
        pendingLists[0]?.(result('agent.interactions.list', {sessionId: 'session-a', interactions: [interaction('it-1', 'session-a')]}));
        await first;
        await second;
        assert.equal(controller.view.agentInteractions.filter((item) => item.id === 'it-1').length, 1);
    } finally {
        controller.unmount();
    }
});
