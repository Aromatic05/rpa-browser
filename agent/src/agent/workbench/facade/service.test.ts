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


test('semantic BrowserAction activity coalesces into one persistent Chat block and one EntityRef', () => {
    const fake = createFakeManager();
    let registerCount = 0;
    const facade = createWorkbenchFacade({
        workspace: 'ws-actions',
        manager: fake.manager,
        defaults: {provider: 'test', model: 'test'},
        currentTabName: () => 'tab-orders',
        entityService: {
            register: () => {
                registerCount += 1;
                return {entityId: 'entity-1', label: 'Order Form', kind: 'form', pageOrTab: 'tab-orders', revealTarget: 'reveal-1', sensitivity: 'none', resolvable: true};
            },
        } as never,
    });
    const result = facade.chatAppendUser({chatId: 'default', text: 'submit the order'});
    const base = {
        presentationActionId: 'step-1',
        verb: 'submit order',
        entity: 'Order Form',
        entityBinding: {
            label: 'Order Form',
            profileName: 'orders',
            entityKey: 'orderForm',
            businessTag: 'order.form',
        },
        effectSemantics: 'irreversible' as const,
        sourceLocation: {source: 'main', line: 4},
    };
    fake.emitActivity(result.sessionId, {kind: 'browser_action', action: {...base, state: 'started'}});
    fake.emitActivity(result.sessionId, {kind: 'browser_action', action: {...base, state: 'finished', status: 'succeeded'}});

    const chat = facade.chatGet('default');
    const actions = chat.blocks.filter((block) => block.kind === 'browser_action');
    assert.equal(actions.length, 1);
    assert.equal(registerCount, 1);
    const action = actions[0];
    assert.equal(action.action.state, 'finished');
    assert.equal(action.action.status, 'succeeded');
    assert.equal(action.action.entityRef?.revealTarget, 'reveal-1');
    assert.match(action.action.presentationActionId, /^session-1:/u);
});

import type {BuildAuthoringService} from '../authoring';

test('Build authors the current Script source, records a semantic ProgramChange, and returns a patchable candidate', async () => {
    const fake = createFakeManager();
    const build: BuildAuthoringService = {
        author: async ({currentSource, instruction, programName}) => {
            assert.equal(currentSource, 'output value = input.value');
            assert.equal(instruction, 'Add a second output.');
            assert.equal(programName, 'invoice');
            return {
                source: 'output value = input.value\noutput copied = input.value',
                semanticChangeSummary: 'Adds a copied output.',
            };
        },
    };
    const facade = createWorkbenchFacade({
        workspace: 'ws-build',
        manager: fake.manager,
        defaults: {provider: 'test', model: 'test'},
        buildAuthoringService: build,
    });

    const result = await facade.buildPropose({
        chatId: 'default',
        source: 'output value = input.value',
        programName: 'invoice',
        instruction: 'Add a second output.',
    });

    assert.equal(result.changed, true);
    assert.match(result.source, /output copied/u);
    const kinds = result.chat.blocks.map((block) => block.kind);
    assert.deepEqual(kinds, ['user_message', 'assistant_message']);
    const assistant = result.chat.blocks.find((block) => block.kind === 'assistant_message');
    assert.equal(assistant?.kind === 'assistant_message' ? assistant.text : '', '');
    assert.equal(assistant?.kind === 'assistant_message' ? assistant.status : '', 'streaming');
    const committed = facade.buildCommit(result.proposalId);
    const committedAssistant = committed.blocks.find((block) => block.kind === 'assistant_message');
    assert.equal(committedAssistant?.kind === 'assistant_message' ? committedAssistant.text : '', 'Adds a copied output.');
    assert.equal(committedAssistant?.kind === 'assistant_message' ? committedAssistant.status : '', 'complete');
    const change = committed.blocks.find((block) => block.kind === 'program_change');
    assert.equal(change?.kind === 'program_change' ? change.change.assetName : '', 'invoice');
    assert.equal(change?.kind === 'program_change' ? change.change.summary : '', 'Adds a copied output.');
});

test('Build supports an unnamed unsaved Script and serializes authoring turns per Chat', async () => {
    const fake = createFakeManager();
    let release: ((value: {source: string; semanticChangeSummary: string}) => void) | undefined;
    const build: BuildAuthoringService = {
        author: async ({programName}) => {
            assert.equal(programName, undefined);
            return await new Promise((resolve) => {release = resolve;});
        },
    };
    const facade = createWorkbenchFacade({
        workspace: 'ws-build-draft',
        manager: fake.manager,
        defaults: {provider: 'test', model: 'test'},
        buildAuthoringService: build,
    });

    const pending = facade.buildPropose({chatId: 'default', source: '', instruction: 'Create an output.'});
    await Promise.resolve();
    await assert.rejects(
        () => facade.buildPropose({chatId: 'default', source: '', instruction: 'Another edit.'}),
        (error: unknown) => error instanceof Error
            && (error as Error & {code?: string}).code === 'ERR_BUILD_CONFLICT',
    );
    assert.ok(release);
    release({source: 'output created = input.value', semanticChangeSummary: 'Creates the output.'});
    const result = await pending;
    assert.equal(result.source, 'output created = input.value');
    assert.equal(result.chat.blocks.some((block) => block.kind === 'program_change'), false);
    const discarded = facade.buildDiscard(result.proposalId, 'Script changed before the proposal could be applied.');
    const discardedAssistant = discarded.blocks.find((block) => block.kind === 'assistant_message');
    assert.equal(discardedAssistant?.kind === 'assistant_message' ? discardedAssistant.status : '', 'failed');
    assert.equal(discardedAssistant?.kind === 'assistant_message' ? discardedAssistant.error?.code : '', 'ERR_BUILD_NOT_APPLIED');
    assert.throws(() => facade.buildDiscard(result.proposalId), /proposal not found/iu);
});
