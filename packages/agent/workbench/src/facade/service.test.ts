import test from 'node:test';
import {SessionManager as PiSessionManager} from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import {createWorkbenchFacade} from './service';

test('workbench facade exposes durable chat identity without task UI state', () => {
    const manager = {subscribeActivity: () => () => undefined} as never;
    const facade = createWorkbenchFacade({workspace: 'ws-test', manager});
    const created = facade.chatCreate('Invoice');
    const snapshot = facade.snapshot();
    assert.equal(snapshot.workspace, 'ws-test');
    assert.equal(snapshot.defaultChatId, 'default');
    assert.deepEqual(snapshot.chats.map((chat) => chat.chatId), ['default', created.chatId]);
    assert.equal(facade.chatGet(created.chatId).title, 'Invoice');
});

test('Workbench snapshot carries renamed Chat summaries with title and freshness identity', () => {
    const manager = {subscribeActivity: () => () => undefined} as never;
    const facade = createWorkbenchFacade({workspace: 'ws-chat-summary', manager, now: () => 40});
    const created = facade.chatCreate('First title');
    facade.chatRename(created.chatId, 'Renamed invoices');

    const snapshot = facade.snapshot();
    const renamed = snapshot.chats.find((chat) => chat.chatId === created.chatId);
    assert.ok(renamed, 'snapshot indexes each Chat by typed summary rather than bare id');
    assert.equal(renamed.title, 'Renamed invoices');
    assert.equal(typeof renamed.updatedAt, 'number');
    assert.ok((renamed.lastSeq ?? 0) >= 2, 'summary exposes monotonic freshness for rename');
});

const testRunControls = Object.freeze({
    pause: Object.freeze({supported: false}),
    resume: Object.freeze({supported: false}),
    stepInto: Object.freeze({supported: false}),
    stepOver: Object.freeze({supported: false}),
    stepOut: Object.freeze({supported: false}),
    restart: Object.freeze({supported: false}),
    stop: Object.freeze({supported: false}),
});

const testAutomationRun = (runId: string, status: AutomationRunStatus, startedAt: number): AutomationRun => Object.freeze({
    runId,
    automation: Object.freeze({id: 'invoice', name: 'invoice', revision: 'sha256:test'}),
    input: Object.freeze({}),
    status,
    startedAt,
    ...(status === 'completed' || status === 'failed' || status === 'stopped' ? {endedAt: startedAt + 1} : {}),
    callStack: Object.freeze([]),
    loops: Object.freeze([]),
    hitl: Object.freeze({resolved: Object.freeze([])}),
    recovery: Object.freeze({attempts: 0}),
    provenance: Object.freeze({dependencies: Object.freeze([])}),
    controls: testRunControls,
    eventSequence: 1,
});

const fakeRunService = (runs: readonly AutomationRun[]): SavedAutomationRunService => {
    const byId = new Map(runs.map((run) => [run.runId, run]));
    const unsupported = async () => ({ok: false as const, run: null, reason: 'unsupported'});
    return {
        start: async () => {throw new Error('unused');},
        startFrozen: async () => {throw new Error('unused');},
        get: (runId) => byId.get(runId) ?? null,
        events: () => [],
        list: () => runs,
        pause: unsupported,
        resume: unsupported,
        stepInto: unsupported,
        stepOver: unsupported,
        stepOut: unsupported,
        restart: async () => ({ok: false, run: null, reason: 'unsupported'}),
        stop: unsupported,
    };
};

test('Workbench snapshot excludes 100+ terminal Run history while bounded Run history still reopens full runs', () => {
    const manager = {subscribeActivity: () => () => undefined} as never;
    const terminalRuns = Array.from({length: 105}, (_, index) =>
        testAutomationRun(`history-${String(index + 1)}`, 'completed', 1_000 - index));
    const active = testAutomationRun('active-run', 'running', 2_000);
    const facade = createWorkbenchFacade({
        workspace: 'ws-run-scaling',
        manager,
        runService: fakeRunService([active, ...terminalRuns]),
    });

    assert.deepEqual(facade.snapshot().runs.map((run) => run.runId), ['active-run'],
        'high-frequency snapshot carries active/non-terminal Run detail only');

    const first = facade.runHistory({limit: 25});
    assert.equal(first.items.length, 25);
    assert.ok(first.items.every((item) => item.status === 'completed'));
    assert.ok(first.nextCursor, 'more historical runs are available through an explicit page cursor');
    const second = facade.runHistory({limit: 25, cursor: first.nextCursor});
    assert.equal(second.items.length, 25);
    assert.notEqual(second.items[0]?.runId, first.items[0]?.runId);
    assert.equal(facade.runGet(first.items[0]!.runId)?.runId, first.items[0]!.runId,
        'historical detail remains authoritative through runGet(runId)');
});

test('Workbench facade converts raw Run-domain rejection reasons into canonical ProductFault', async () => {
    const manager = {subscribeActivity: () => () => undefined} as never;
    const active = testAutomationRun('run-rejected', 'running', 2_000);
    const base = fakeRunService([active]);
    const raw = 'RAW_SENTINEL ERR_BAD_STATE entity_rules.annotator.check';
    const facade = createWorkbenchFacade({
        workspace: 'ws-run-fault',
        manager,
        runService: {
            ...base,
            pause: async () => ({ok: false, run: active, reason: raw}),
            restart: async () => ({ok: false, run: active, reason: raw}),
        },
    });

    const paused = await facade.runPause(active.runId);
    assert.equal(paused.ok, false);
    if (paused.ok) {throw new Error('expected rejected pause');}
    assert.equal(paused.fault.category, 'precondition');
    assert.equal(paused.fault.message, 'This Run control is not available in the current state.');
    assert.equal(JSON.stringify(paused).includes(raw), false);
    assert.equal(JSON.stringify(paused).includes('reason'), false);

    const restarted = await facade.runRestart(active.runId);
    assert.equal(restarted.ok, false);
    if (restarted.ok) {throw new Error('expected rejected restart');}
    assert.equal(restarted.fault.message, 'Restart is not available for this Run in the current state.');
    assert.equal(JSON.stringify(restarted).includes(raw), false);
});

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createWorkflowOnFs, deleteWorkflowFromFs} from '@rpa/workflow/storage';
import type {CheckpointProvider} from '@rpa/script/checkpoint';
import {createSavedAutomationRunService} from '../run/runtime';
import type {SavedAutomationRunService} from '../run/runtime';
import type {AutomationRun, AutomationRunStatus} from '../run';
import type {AgentRunRequest} from '@rpa/harness/execution';
import {
    createAgentConversationBranchId,
    type AgentConversationForkInput,
    type AgentConversationStore,
} from '@rpa/harness/conversation';
import type {SessionActivityEvent, SessionActivityListener} from '@rpa/harness/session';
import type {SessionSnapshot, SessionState} from '@rpa/harness/session';
import type {WorkbenchSessionPort} from './session';

const createFakeManager = () => {
    const sessions = new Map<string, SessionSnapshot>();
    const listeners = new Set<SessionActivityListener>();
    const amendments: Array<{sessionId: string; text: string}> = [];
    let next = 1;
    const snapshot = (sessionId: string, request: AgentRunRequest, state: SessionState): SessionSnapshot => Object.freeze({
        sessionId,
        state,
        createdAt: 1,
        startedAt: 1,
        endedAt: state === 'running' || state === 'paused' ? null : 2,
        request: {
            prompt: request.prompt,
            ...(request.attachments?.length ? {attachments: structuredClone(request.attachments)} : {}),
            provider: request.provider,
            model: request.model,
            ...(request.conversationId ? {conversationId: request.conversationId} : {}),
            ...(request.conversationTurnId ? {conversationTurnId: request.conversationTurnId} : {}),
            ...(request.executionMode ? {executionMode: request.executionMode} : {}),
        },
        result: null,
        error: state === 'failed' ? {code: 'ERR_TEST', message: 'failed'} : null,
        reportAvailable: false,
        resumable: state === 'paused',
        interactions: [],
    });
    const update = (sessionId: string, state: SessionState): SessionSnapshot | null => {
        const current = sessions.get(sessionId);
        if (!current) {return null;}
        const request: AgentRunRequest = {
            prompt: current.request.prompt,
            ...(current.request.attachments?.length ? {attachments: structuredClone(current.request.attachments)} : {}),
            provider: current.request.provider,
            model: current.request.model,
            ...(current.request.conversationId ? {conversationId: current.request.conversationId} : {}),
            ...(current.request.conversationTurnId ? {conversationTurnId: current.request.conversationTurnId} : {}),
            ...(current.request.executionMode ? {executionMode: current.request.executionMode} : {}),
        };
        const nextSnapshot = snapshot(sessionId, request, state);
        sessions.set(sessionId, nextSnapshot);
        return nextSnapshot;
    };
    const manager: WorkbenchSessionPort = {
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
        amend: async (sessionId: string, text: string) => {
            const current = sessions.get(sessionId);
            if (current?.state !== 'running') {return false;}
            amendments.push({sessionId, text});
            return true;
        },
    };
    return {
        manager,
        emitAssistant: (sessionId: string, text: string) => {
            for (const listener of listeners) {listener(sessionId, {kind: 'assistant_output', text});}
        },
        emitActivity: (sessionId: string, event: SessionActivityEvent) => {
            for (const listener of listeners) {listener(sessionId, event);}
        },
        setState: update,
        amendments,
    };
};

const createRecordingConversationStore = () => {
    const forks: AgentConversationForkInput[] = [];
    const conversations = new Map<string, Awaited<ReturnType<AgentConversationStore['open']>>>();
    const conversation = (conversationId: string) => {
        const existing = conversations.get(conversationId);
        if (existing) {return existing;}
        const sessionManager = PiSessionManager.inMemory(process.cwd());
        const created = {
            conversationId,
            sessionManager,
            modelSessionId: sessionManager.getSessionId(),
            beginTurn: (_turnId: string) => undefined,
            syncHead: () => sessionManager.appendCustomEntry('test.pointer', {conversationId}),
            completeTurn: (turnId: string) => sessionManager.appendCustomEntry('test.turn', {conversationId, turnId}),
        };
        conversations.set(conversationId, created);
        return created;
    };
    const store: AgentConversationStore = {
        open: async (conversationId) => conversation(conversationId),
        fork: async (input) => {
            forks.push(structuredClone(input));
            return conversation(input.targetConversationId);
        },
    };
    return {store, forks};
};

test('Workbench facade exposes stable domain codes for expected product failures', () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({workspace: 'ws-errors', manager: fake.manager});
    const hasCode = (code: string) => (error: unknown): boolean =>
        error instanceof Error && (error as Error & {code?: string}).code === code;

    assert.throws(() => facade.chatGet('missing-chat'), hasCode('ERR_CHAT_NOT_FOUND'));
    assert.throws(() => facade.chatSelectBranch('default', 'missing-branch'), hasCode('ERR_CHAT_BRANCH_NOT_FOUND'));
    assert.throws(() => facade.buildCommit('missing-proposal'), hasCode('ERR_BUILD_PROPOSAL_NOT_FOUND'));
    assert.throws(() => facade.programList(), hasCode('ERR_BAD_STATE'));
});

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



test('active Chat amendment steers the running Session and persists on the same turn', async () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({workspace: 'ws-chat-amend', manager: fake.manager, defaults: {provider: 'test', model: 'test'}});
    const started = facade.chatAppendUser({chatId: 'default', text: 'Inspect the page'});

    const amended = await facade.chatAmend({chatId: 'default', text: '  use the other tab  '});
    assert.equal(amended.ok, true);
    assert.deepEqual(fake.amendments, [{sessionId: started.sessionId, text: 'use the other tab'}]);
    const chat = facade.chatGet('default');
    assert.equal(chat.turns.length, 1, 'steer remains part of the existing turn');
    const amendment = chat.blocks.find((block) => block.kind === 'user_amendment');
    assert.equal(amendment?.kind, 'user_amendment');
    assert.equal(amendment?.kind === 'user_amendment' ? amendment.turnId : undefined, started.turn.turnId);
    assert.equal(amendment?.kind === 'user_amendment' ? amendment.text : undefined, 'use the other tab');

    fake.setState(started.sessionId, 'paused');
    assert.deepEqual(await facade.chatAmend({chatId: 'default', text: 'too late'}), {ok: false, reason: 'not_running'});
    fake.setState(started.sessionId, 'completed');
    facade.chatGet('default');
    assert.deepEqual(await facade.chatAmend({chatId: 'default', text: 'after completion'}), {ok: false, reason: 'no_active_turn'});
});

test('Chat attachments reach the Agent request while the projected transcript keeps metadata only', () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({workspace: 'ws-chat-attachments', manager: fake.manager, defaults: {provider: 'test', model: 'test'}});
    const attachment = {
        attachmentId: 'notes-1',
        name: 'notes.txt',
        kind: 'text' as const,
        mediaType: 'text/plain',
        size: 5,
        text: 'hello',
    };
    const result = facade.chatAppendUser({chatId: 'default', text: '', attachments: [attachment]});
    const request = fake.manager.status(result.sessionId)?.request;
    assert.deepEqual(request?.attachments, [attachment]);
    const user = facade.chatGet('default').blocks.find((block) => block.kind === 'user_message');
    assert.equal(user?.kind, 'user_message');
    assert.deepEqual(user.attachments, [{
        attachmentId: 'notes-1',
        name: 'notes.txt',
        kind: 'text',
        mediaType: 'text/plain',
        size: 5,
    }]);
    assert.equal(JSON.stringify(user).includes('hello'), false, 'attachment payload never enters the projected transcript');
});

test('later Chat turns send only the new user prompt and retain one model conversation identity', () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({workspace: 'ws-chat-context', manager: fake.manager, defaults: {provider: 'test', model: 'test'}});
    const first = facade.chatAppendUser({chatId: 'default', text: 'Inspect the invoice page'});
    fake.emitAssistant(first.sessionId, 'The invoice total is 42.');
    fake.setState(first.sessionId, 'completed');
    facade.chatGet('default');

    const second = facade.chatAppendUser({chatId: 'default', text: 'What total did you find?'});
    const firstRequest = fake.manager.status(first.sessionId)!.request;
    const secondRequest = fake.manager.status(second.sessionId)!.request;
    assert.equal(firstRequest.prompt, 'Inspect the invoice page');
    assert.equal(secondRequest.prompt, 'What total did you find?');
    assert.equal(firstRequest.conversationId, 'default');
    assert.equal(secondRequest.conversationId, 'default');
    assert.doesNotMatch(secondRequest.prompt, /Inspect the invoice page|The invoice total is 42/);
});

test('Chat conversation is single-writer across Agent and Build turns', async () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({
        workspace: 'ws-chat-single-writer',
        manager: fake.manager,
        defaults: {provider: 'test', model: 'test'},
    });
    const first = facade.chatAppendUser({chatId: 'default', text: 'Remember this.'});
    assert.throws(
        () => facade.chatAppendUser({chatId: 'default', text: 'Race this turn.'}),
        (error: unknown) => error instanceof Error
            && (error as Error & {code?: string}).code === 'ERR_CHAT_ACTIVE',
    );
    await assert.rejects(
        () => facade.buildPropose({chatId: 'default', source: '', instruction: 'Race Build against Agent.'}),
        (error: unknown) => error instanceof Error
            && (error as Error & {code?: string}).code === 'ERR_BUILD_CONFLICT',
    );
    fake.setState(first.sessionId, 'completed');
    facade.chatGet('default');
    assert.doesNotThrow(() => facade.chatAppendUser({chatId: 'default', text: 'Now the next turn is safe.'}));
});

test('Branch keeps the selected turn while Edit and Regenerate fork before it', async () => {
    const fake = createFakeManager();
    const conversations = createRecordingConversationStore();
    const facade = createWorkbenchFacade({
        workspace: 'ws-chat-branch',
        manager: fake.manager,
        conversationStore: conversations.store,
        defaults: {provider: 'test', model: 'test'},
    });
    const first = facade.chatAppendUser({chatId: 'default', text: 'Remember 42.'});
    fake.emitAssistant(first.sessionId, 'Remembered.');
    fake.setState(first.sessionId, 'completed');
    facade.chatGet('default');
    const second = facade.chatAppendUser({chatId: 'default', text: 'Use 99 instead.'});
    fake.emitAssistant(second.sessionId, 'Using 99.');
    fake.setState(second.sessionId, 'completed');
    facade.chatGet('default');

    const branch = await facade.chatBranch({chatId: 'default', turnId: first.turn.turnId});
    assert.notEqual(branch.activeBranchId, 'main');
    assert.deepEqual(branch.turns.map((turn) => turn.turnId), [first.turn.turnId]);
    assert.equal(conversations.forks[0].sourceConversationId, 'default');
    assert.equal(conversations.forks[0].throughTurnId, first.turn.turnId);
    assert.equal(conversations.forks[0].beforeTurnId, undefined);
    assert.equal(conversations.forks[0].targetConversationId, createAgentConversationBranchId('default', branch.activeBranchId));

    facade.chatSelectBranch('default', 'main');
    const edited = await facade.chatEditUser({
        chatId: 'default',
        turnId: second.turn.turnId,
        text: 'Keep 42 instead.',
    });
    assert.deepEqual(edited.chat.turns.slice(0, 1).map((turn) => turn.turnId), [first.turn.turnId]);
    const editedUser = edited.chat.blocks.find((block) => block.blockId === edited.turn.userMessageId);
    assert.equal(editedUser?.kind === 'user_message' ? editedUser.text : '', 'Keep 42 instead.');
    assert.equal(conversations.forks[1].beforeTurnId, second.turn.turnId);
    assert.equal(
        fake.manager.status(edited.sessionId)?.request.conversationId,
        createAgentConversationBranchId('default', edited.chat.activeBranchId),
    );

    fake.setState(edited.sessionId, 'completed');
    facade.chatGet('default');
    facade.chatSelectBranch('default', 'main');
    const regenerated = await facade.chatRegenerate({chatId: 'default', turnId: second.turn.turnId});
    const regeneratedUser = regenerated.chat.blocks.find((block) => block.blockId === regenerated.turn.userMessageId);
    assert.equal(regeneratedUser?.kind === 'user_message' ? regeneratedUser.text : '', 'Use 99 instead.');
    assert.equal(conversations.forks[2].beforeTurnId, second.turn.turnId);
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

test('Pi thinking and tool lifecycle project into ordered Chat block state machines without raw args', () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({
        workspace: 'ws-chat-blocks',
        manager: fake.manager,
        defaults: {provider: 'test', model: 'test'},
    });
    const result = facade.chatAppendUser({chatId: 'default', text: 'inspect the page'});

    fake.emitActivity(result.sessionId, {kind: 'assistant_thinking_started'});
    fake.emitActivity(result.sessionId, {kind: 'assistant_thinking_output', text: 'Inspecting the current page.'});
    fake.emitActivity(result.sessionId, {kind: 'assistant_thinking_end'});
    fake.emitActivity(result.sessionId, {
        kind: 'tool_started',
        toolCallId: 'tool-1',
        toolName: 'browser.goto',
        classification: 'effect',
        args: {url: 'https://example.test/orders', selector: '#must-not-render'},
        startedAt: 10,
    });
    const pendingOutput = facade.chatGet('default').blocks.find((block) => block.kind === 'tool_output');
    assert.equal(pendingOutput?.kind === 'tool_output' ? pendingOutput.output.status : '', 'pending');
    fake.emitActivity(result.sessionId, {
        kind: 'tool_output_update',
        toolCallId: 'tool-1',
        toolName: 'browser.goto',
        classification: 'effect',
    });
    const streamingOutput = facade.chatGet('default').blocks.find((block) => block.kind === 'tool_output');
    assert.equal(streamingOutput?.kind === 'tool_output' ? streamingOutput.output.status : '', 'streaming');
    fake.emitActivity(result.sessionId, {
        kind: 'tool_finished',
        toolCallId: 'tool-1',
        toolName: 'browser.goto',
        classification: 'effect',
        isError: false,
        durationMs: 4,
    });

    const blocks = facade.chatGet('default').blocks;
    const thinking = blocks.find((block) => block.kind === 'thinking');
    const call = blocks.find((block) => block.kind === 'tool_call');
    const output = blocks.find((block) => block.kind === 'tool_output');
    assert.equal(thinking?.kind === 'thinking' ? thinking.text : '', 'Inspecting the current page.');
    assert.equal(thinking?.kind === 'thinking' ? thinking.status : '', 'complete');
    assert.equal(call?.kind === 'tool_call' ? call.call.toolName : '', 'browser.goto');
    assert.equal(call?.kind === 'tool_call' ? call.call.status : '', 'succeeded');
    assert.deepEqual(call?.kind === 'tool_call' ? call.call.fields : [], [{label: 'url', value: 'https://example.test/orders'}]);
    assert.equal(JSON.stringify(call).includes('must-not-render'), false);
    assert.equal(output?.kind === 'tool_output' ? output.output.status : '', 'complete');
    assert.equal(output?.kind === 'tool_output' ? output.output.summary : '', 'Navigation completed');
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

test('a pending Build proposal owns the Chat until commit or discard', async () => {
    const fake = createFakeManager();
    const build: BuildAuthoringService = {
        author: async () => ({
            source: 'output built = input.value',
            semanticChangeSummary: 'Adds built output.',
        }),
    };
    const facade = createWorkbenchFacade({
        workspace: 'ws-build-proposal-owner',
        manager: fake.manager,
        defaults: {provider: 'test', model: 'test'},
        buildAuthoringService: build,
    });
    facade.chatCreate('Other');

    const proposal = await facade.buildPropose({
        chatId: 'default',
        source: '',
        instruction: 'Create an output.',
    });
    assert.throws(
        () => facade.chatAppendUser({chatId: 'default', text: 'Do not race the pending Build.'}),
        (error: unknown) => error instanceof Error
            && (error as Error & {code?: string}).code === 'ERR_CHAT_ACTIVE',
    );
    await assert.rejects(
        () => facade.buildPropose({chatId: 'default', source: '', instruction: 'Do not start another Build.'}),
        (error: unknown) => error instanceof Error
            && (error as Error & {code?: string}).code === 'ERR_BUILD_CONFLICT',
    );
    await assert.rejects(
        () => facade.chatBranch({chatId: 'default', turnId: proposal.turn.turnId}),
        (error: unknown) => error instanceof Error
            && (error as Error & {code?: string}).code === 'ERR_CHAT_BRANCH_ACTIVE',
    );
    assert.equal(facade.chatArchive('default'), false, 'a pending Build turn keeps its Chat open');

    facade.buildCommit(proposal.proposalId);
    assert.doesNotThrow(() => facade.chatAppendUser({chatId: 'default', text: 'The Build is settled now.'}));
});

test('Build authoring failure releases Chat single-writer ownership immediately', async () => {
    const fake = createFakeManager();
    const facade = createWorkbenchFacade({
        workspace: 'ws-build-failure-release',
        manager: fake.manager,
        defaults: {provider: 'test', model: 'test'},
        buildAuthoringService: {
            author: async () => {throw new Error('authoring failed');},
        },
    });

    await assert.rejects(
        () => facade.buildPropose({chatId: 'default', source: '', instruction: 'Try to build.'}),
        /authoring failed/u,
    );
    assert.doesNotThrow(() => facade.chatAppendUser({chatId: 'default', text: 'Continue after the failed Build.'}));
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
    assert.doesNotThrow(() => facade.chatAppendUser({chatId: 'default', text: 'Continue after discarding the stale Build.'}));
});


test('Workbench facade restores a durable Program draft through the real dataDir composition seam', () => {
    const workflowRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-facade-program-workflow-'));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-facade-program-data-'));
    process.env.RPA_WORKFLOW_ROOT = workflowRoot;
    const workflow = createWorkflowOnFs('facade-program-draft');
    const checkpointProvider: CheckpointProvider = {getCheckpoint: () => null};
    const create = () => createWorkbenchFacade({
        workspace: workflow.name,
        manager: createFakeManager().manager,
        dataDir,
        resolveProgramServices: () => ({workflow, checkpointProvider}),
    });
    try {
        const first = create();
        const created = first.programCreate({name: 'main', source: ''});
        first.programUpdateDraft(created.documentId, 'output durable = input.value');

        const second = create();
        const restored = second.programOpen('main');
        assert.equal(restored.dirty, true);
        assert.equal(restored.draftSource, 'output durable = input.value');
        assert.equal(restored.persistedRevision, created.persistedRevision);
    } finally {
        deleteWorkflowFromFs('facade-program-draft');
        fs.rmSync(workflowRoot, {recursive: true, force: true});
        fs.rmSync(dataDir, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});


test('Workbench facade reopens durable Run history from the backend service after reconstruction', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-facade-run-history-'));
    const createRunService = (runId: string) => {
        const executor = Object.assign(async (program: {source: string; input: Readonly<Record<string, unknown>>}) => ({summary: {
            source: program.source,
            input: program.input,
            status: 'completed' as const,
            text: JSON.stringify({result: program.input.value}),
            effects: [],
        }}), {
            preflight: async () => ({executable: true, diagnostics: []}),
        });
        return createSavedAutomationRunService({
            workspaceName: 'ws-run-history',
            dataDir,
            loader: {load: async () => ({status: 'loaded' as const, program: {
                name: 'invoice',
                source: 'output result = input.value',
                artifactRevision: 'sha256:v1',
                resolveSymbols: [],
            }})},
            executor,
            createRunId: () => runId,
            now: () => 100,
        });
    };
    try {
        const first = createWorkbenchFacade({
            workspace: 'ws-run-history',
            manager: createFakeManager().manager,
            dataDir,
            runService: createRunService('run-history-facade-1'),
        });
        const started = await first.runStart({automationName: 'invoice', input: {value: 11}});
        assert.equal(started.status, 'started');
        await new Promise<void>((resolve) => {setImmediate(resolve);});
        assert.equal(first.snapshot().runs.length, 0, 'terminal Run leaves the high-frequency snapshot');
        assert.equal(first.runHistory().items[0]?.status, 'completed');

        const second = createWorkbenchFacade({
            workspace: 'ws-run-history',
            manager: createFakeManager().manager,
            dataDir,
            runService: createRunService('run-history-facade-2'),
        });
        assert.equal(second.snapshot().runs.length, 0);
        const restoredSummary = second.runHistory().items[0];
        assert.equal(restoredSummary?.runId, 'run-history-facade-1');
        const restored = second.runGet(restoredSummary!.runId);
        assert.equal(restored?.automation.revision, 'sha256:v1');
        assert.deepEqual(restored?.output, {result: 11});
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('Workbench facade reconstructs the same Untitled Script draft from backend storage', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-untitled-draft-'));
    try {
        const first = createWorkbenchFacade({workspace: 'ws-untitled', manager: createFakeManager().manager, dataDir, now: () => 77});
        assert.deepEqual(first.programDraftGet(), {source: '', updatedAt: 0});
        assert.deepEqual(first.programDraftUpdate('output draft = input.value'), {
            source: 'output draft = input.value',
            updatedAt: 77,
        });

        const second = createWorkbenchFacade({workspace: 'ws-untitled', manager: createFakeManager().manager, dataDir});
        assert.equal(second.programDraftGet().source, 'output draft = input.value');
        second.programDraftDiscard();
        assert.deepEqual(createWorkbenchFacade({workspace: 'ws-untitled', manager: createFakeManager().manager, dataDir}).programDraftGet(), {
            source: '', updatedAt: 0,
        });
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});
