import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkbenchFacade} from './service';

test('workbench facade exposes durable chat identity without task UI state', () => {
    const manager = {subscribeActivity: () => () => undefined} as never;
    const facade = createWorkbenchFacade({workspace: 'ws-test', manager});
    const created = facade.chatCreate('Invoice');
    const snapshot = facade.snapshot();
    assert.equal(snapshot.workspace, 'ws-test');
    assert.equal(snapshot.defaultChatId, 'default');
    assert.deepEqual(snapshot.chats, ['default', created.chatId]);
    assert.equal(facade.chatGet(created.chatId).title, 'Invoice');
});

import fs from 'node:fs';
import path from 'node:path';
import type {AgentRunActivityEvent, AgentRunRequest} from '../../execution/types';
import type {SessionManager, SessionActivityListener} from '../../service/session/manager';
import type {SessionSnapshot, SessionState} from '../../service/session/types';

const createFakeManager = () => {
    const sessions = new Map<string, SessionSnapshot>();
    const listeners = new Set<SessionActivityListener>();
    let next = 1;
    const snapshot = (sessionId: string, request: AgentRunRequest, state: SessionState): SessionSnapshot => Object.freeze({
        sessionId,
        state,
        createdAt: 1,
        startedAt: 1,
        endedAt: state === 'running' || state === 'paused' ? null : 2,
        request: {prompt: request.prompt, provider: request.provider, model: request.model, ...(request.executionMode ? {executionMode: request.executionMode} : {})},
        result: null,
        error: state === 'failed' ? {code: 'ERR_TEST', message: 'failed'} : null,
        reportAvailable: false,
        resumable: state === 'paused',
        interactions: [],
    });
    const update = (sessionId: string, state: SessionState): SessionSnapshot | null => {
        const current = sessions.get(sessionId);
        if (!current) {return null;}
        const request: AgentRunRequest = {prompt: current.request.prompt, provider: current.request.provider, model: current.request.model, ...(current.request.executionMode ? {executionMode: current.request.executionMode} : {})};
        const nextSnapshot = snapshot(sessionId, request, state);
        sessions.set(sessionId, nextSnapshot);
        return nextSnapshot;
    };
    const manager = {
        subscribeActivity: (listener: SessionActivityListener) => {listeners.add(listener); return () => {listeners.delete(listener);};},
        start: (request: AgentRunRequest) => {
            const sessionId = `session-${String(next++)}`;
            const value = snapshot(sessionId, request, 'running');
            sessions.set(sessionId, value);
            return value;
        },
        status: (sessionId: string) => sessions.get(sessionId) ?? null,
        pause: (sessionId: string) => update(sessionId, 'paused'),
        resume: async (sessionId: string) => update(sessionId, 'running'),
        cancel: (sessionId: string) => update(sessionId, 'cancelled'),
    } as unknown as SessionManager;
    return {
        manager,
        emitAssistant: (sessionId: string, text: string) => {
            for (const listener of listeners) {listener(sessionId, {kind: 'assistant_output', text});}
        },
        emitActivity: (sessionId: string, event: Extract<AgentRunActivityEvent, {kind: 'browser_action'}>) => {
            for (const listener of listeners) {listener(sessionId, event);}
        },
        setState: update,
    };
};

test('chat turn streams into one reserved assistant block and reconciles terminal session without polling', () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({workspace: 'ws-chat', manager: fake.manager, defaults: {provider: 'test', model: 'test'}});
    const result = facade.chatAppendUser({chatId: 'default', text: 'summarize'});
    assert.notEqual(result.turn.userMessageId, result.assistantMessageId);
    fake.emitAssistant(result.sessionId, 'first ');
    fake.emitAssistant(result.sessionId, 'second');
    let chat = facade.chatGet('default');
    const streaming = chat.blocks.find((block) => block.kind === 'assistant_message');
    assert.equal(streaming?.kind === 'assistant_message' ? streaming.text : '', 'first second');
    assert.equal(streaming?.kind === 'assistant_message' ? streaming.status : '', 'streaming');

    fake.setState(result.sessionId, 'completed');
    chat = facade.chatGet('default');
    const completed = chat.blocks.find((block) => block.kind === 'assistant_message');
    assert.equal(completed?.kind === 'assistant_message' ? completed.status : '', 'complete');
    assert.deepEqual(facade.snapshot().activeTurns, []);
});

test('facade restores a durable streaming Chat to its authoritative Agent Session', () => {
    fs.mkdirSync(path.join(process.cwd(), '.artifacts'), {recursive: true});
    const dataDir = fs.mkdtempSync(path.join(process.cwd(), '.artifacts', 'workbench-facade-'));
    try {
        const fake = createFakeManager();
        const first = createWorkbenchFacade({workspace: 'ws-durable', manager: fake.manager, dataDir, defaults: {provider: 'test', model: 'test'}});
        const result = first.chatAppendUser({chatId: 'default', text: 'continue'});
        fake.emitAssistant(result.sessionId, 'persisted');

        const restored = createWorkbenchFacade({workspace: 'ws-durable', manager: fake.manager, dataDir, defaults: {provider: 'test', model: 'test'}});
        assert.deepEqual(restored.snapshot().activeTurns, [{sessionId: result.sessionId, state: 'running', resumable: false, chatId: 'default'}]);
        fake.setState(result.sessionId, 'completed');
        const chat = restored.chatGet('default');
        const assistant = chat.blocks.find((block) => block.kind === 'assistant_message');
        assert.equal(assistant?.kind === 'assistant_message' ? assistant.text : '', 'persisted');
        assert.equal(assistant?.kind === 'assistant_message' ? assistant.status : '', 'complete');
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});


test('semantic BrowserAction activity coalesces into one persistent Chat block', () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({workspace: 'ws-actions', manager: fake.manager, defaults: {provider: 'test', model: 'test'}});
    const result = facade.chatAppendUser({chatId: 'default', text: 'submit the order'});
    const base = {
        presentationActionId: 'step-1',
        verb: 'submit order',
        entity: 'Order Form',
        effectSemantics: 'irreversible' as const,
        sourceLocation: {source: 'main', line: 4},
    };
    fake.emitActivity(result.sessionId, {kind: 'browser_action', action: {...base, state: 'started'}});
    fake.emitActivity(result.sessionId, {kind: 'browser_action', action: {...base, state: 'finished', status: 'succeeded'}});

    const chat = facade.chatGet('default');
    const actions = chat.blocks.filter((block) => block.kind === 'browser_action');
    assert.equal(actions.length, 1);
    const action = actions[0];
    assert.equal(action.action.state, 'finished');
    assert.equal(action.action.status, 'succeeded');
    assert.match(action.action.presentationActionId, /^session-1:/u);
});
