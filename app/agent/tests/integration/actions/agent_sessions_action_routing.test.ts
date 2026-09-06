import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import {
    classifyActionRoute,
    classifyActionType,
    isRequestActionType,
    isWorkspaceAction,
    REQUEST_ACTION_TYPES,
    validateActionEnvelope,
} from '@rpa/shared/action';
import type {Action} from '@rpa/shared/action';

const repoRoot = path.resolve(process.cwd(), '../..');

const action = (type: string, workspaceName?: string): Action => ({
    v: 1,
    id: crypto.randomUUID(),
    type,
    workspaceName,
});

const SESSION_TYPES = [
    'agent.sessions.start',
    'agent.sessions.list',
    'agent.sessions.status',
    'agent.sessions.cancel',
    'agent.sessions.report',
    'agent.sessions.prune',
] as const;

test('agent.sessions endpoint actions are registered as request actions', () => {
    assert.equal(REQUEST_ACTION_TYPES.AGENT_SESSIONS_START, 'agent.sessions.start');
    assert.equal(REQUEST_ACTION_TYPES.AGENT_SESSIONS_LIST, 'agent.sessions.list');
    assert.equal(REQUEST_ACTION_TYPES.AGENT_SESSIONS_STATUS, 'agent.sessions.status');
    assert.equal(REQUEST_ACTION_TYPES.AGENT_SESSIONS_CANCEL, 'agent.sessions.cancel');
    assert.equal(REQUEST_ACTION_TYPES.AGENT_SESSIONS_REPORT, 'agent.sessions.report');
    assert.equal(REQUEST_ACTION_TYPES.AGENT_SESSIONS_PRUNE, 'agent.sessions.prune');
    for (const type of SESSION_TYPES) {
        assert.equal(isRequestActionType(type), true, `${type} must be a request action`);
    }
});

test('agent.sessions commands are classified as workspace-scoped', () => {
    for (const type of SESSION_TYPES) {
        assert.equal(classifyActionRoute(action(type, 'ws-1')), 'workspace', `${type} with workspaceName`);
        assert.equal(classifyActionRoute(action(type)), 'workspace', `${type} without workspaceName`);
        assert.equal(isWorkspaceAction(action(type, 'ws-1')), true, `${type} is a workspace action`);
    }
});

test('agent.sessions reply types are derived replies', async () => {
    const {isReplyActionType} = await import('@rpa/shared/action');
    for (const type of SESSION_TYPES) {
        assert.equal(isReplyActionType(`${type}.result`), true);
        assert.equal(isReplyActionType(`${type}.failed`), true);
    }
});

test('extension consumes the shared action registry for agent.sessions', async () => {
    const dispatcherSource = await import('node:fs/promises').then(async ({readFile}) =>
        await readFile(path.resolve(repoRoot, 'app/extension/src/actions/dispatcher.ts'), 'utf8'),
    );
    assert.match(dispatcherSource, /from '@rpa\/shared\/action'/u);
    for (const type of SESSION_TYPES) {
        assert.equal(isRequestActionType(type), true, `${type} must be registered`);
        assert.equal(classifyActionType(type), 'command', `${type} classifies as command`);
        assert.equal(classifyActionRoute(action(type, 'ws-1')), 'workspace');
        assert.equal(classifyActionRoute(action(type)), 'workspace');
    }
});

test('shared envelope accepts agent.sessions commands used by the extension dispatcher', () => {
    for (const type of SESSION_TYPES) {
        const withWorkspace = validateActionEnvelope({v: 1, id: 'req-1', type, workspaceName: 'ws-1', payload: {}});
        assert.equal(withWorkspace.ok, true, `${type} envelope must validate`);
        const withoutWorkspace = validateActionEnvelope({v: 1, id: 'req-2', type, payload: {}});
        assert.equal(withoutWorkspace.ok, true, `${type} envelope must validate without workspaceName`);
    }
});

test('extension dispatcher routes agent.sessions.start to the workspace gateway', async () => {
    const {dispatchActionRequest} = await import(path.resolve(repoRoot, 'app/extension/src/actions/dispatcher.ts'));
    const calls: string[] = [];
    const wsClient = {
        sendAction: async (sent: {type: string}) => {
            calls.push(sent.type);
            return {v: 1, id: 'reply-1', type: `${sent.type}.result`, replyTo: 'req-1', payload: {}};
        },
    };
    const reply = await dispatchActionRequest(
        {v: 1, id: 'req-1', type: 'agent.sessions.start', workspaceName: 'ws-1', payload: {prompt: 'p', provider: 'prov', model: 'm'}},
        wsClient as never,
    );
    assert.equal(reply.type, 'agent.sessions.start.result');
    assert.deepEqual(calls, ['agent.sessions.start']);
});

test('extension dispatcher routes agent.sessions.report to the workspace gateway', async () => {
    const {dispatchActionRequest} = await import(path.resolve(repoRoot, 'app/extension/src/actions/dispatcher.ts'));
    const calls: string[] = [];
    const wsClient = {
        sendAction: async (sent: {type: string}) => {
            calls.push(sent.type);
            return {v: 1, id: 'reply-2', type: `${sent.type}.result`, replyTo: 'req-2', payload: {}};
        },
    };
    const reply = await dispatchActionRequest(
        {v: 1, id: 'req-2', type: 'agent.sessions.report', workspaceName: 'ws-1', payload: {sessionId: 'session-1'}},
        wsClient as never,
    );
    assert.equal(reply.type, 'agent.sessions.report.result');
    assert.deepEqual(calls, ['agent.sessions.report']);
});

test('extension dispatcher routes agent.sessions.prune to the workspace gateway', async () => {
    const {dispatchActionRequest} = await import(path.resolve(repoRoot, 'app/extension/src/actions/dispatcher.ts'));
    const calls: string[] = [];
    const wsClient = {
        sendAction: async (sent: {type: string}) => {
            calls.push(sent.type);
            return {v: 1, id: 'reply-3', type: `${sent.type}.result`, replyTo: 'req-3', payload: {}};
        },
    };
    const reply = await dispatchActionRequest(
        {v: 1, id: 'req-3', type: 'agent.sessions.prune', workspaceName: 'ws-1', payload: {maxCount: 20}},
        wsClient as never,
    );
    assert.equal(reply.type, 'agent.sessions.prune.result');
    assert.deepEqual(calls, ['agent.sessions.prune']);
});