import assert from 'node:assert/strict';
import test from 'node:test';
import type {
    BackendAutomationRun,
    BackendChatDocument,
    BackendWorkbenchSnapshot,
    WorkbenchBackendClient,
} from '../../shared/product_transport.js';
import {createWorkbenchDocuments} from '../workbench_documents.js';

const run = (overrides: Partial<BackendAutomationRun> = {}): BackendAutomationRun => ({
    runId: 'run-1',
    automation: {id: 'invoice', name: 'Invoice run', revision: 'rev-7'},
    input: {},
    status: 'running',
    startedAt: 10,
    location: {programId: 'main', path: 'body.1', kind: 'for', source: {line: 8, column: 1, endLine: 8, endColumn: 20}, callStack: ['download_invoices']},
    callStack: ['download_invoices'],
    loops: [{path: 'body.0', item: 'vendor', iteration: 2, total: 4}],
    progress: {completed: 3, total: 4},
    action: {
        id: 'action-1',
        verb: 'download invoice',
        state: 'started',
        risk: 'reversible',
        entity: {id: 'invoice-row', label: 'Invoice #42'},
        location: {programId: 'main', path: 'body.1', kind: 'act', callStack: []},
    },
    hitl: {resolved: []},
    recovery: {attempts: 0},
    provenance: {dependencies: []},
    controls: {
        pause: {supported: false, reason: 'not available'},
        resume: {supported: false, reason: 'not available'},
        stop: {supported: false, reason: 'not available'},
    },
    eventSequence: 2,
    ...overrides,
});

const chat: BackendChatDocument = {
    chatId: 'default',
    title: 'Chat',
    createdAt: 1,
    updatedAt: 2,
    lastSeq: 3,
    turns: [{turnId: 'turn-1'}],
    blocks: [
        {kind: 'user_message', blockId: 'u1', text: 'do it', createdAt: 1},
        {kind: 'assistant_message', blockId: 'a1', text: 'Working', status: 'streaming', startedAt: 2},
        {kind: 'browser_action', blockId: 'b1', action: {presentationActionId: 'p1', verb: 'submit order', entity: 'Order Form', entityRef: {entityId: 'private-entity', label: 'Order Form', kind: 'form', pageOrTab: 'tab-1', revealTarget: 'opaque-reveal', resolvable: true}, state: 'finished', status: 'succeeded'}, at: 3},
    ],
};

const snapshot: BackendWorkbenchSnapshot = {
    workspace: 'workspace',
    modelConfigured: true,
    defaultChatId: 'default',
    chats: ['default'],
    programs: [],
    openPrograms: [],
    activeTurns: [],
    runs: [run()],
    connection: 'connected',
};

const backend = (overrides: Partial<WorkbenchBackendClient> = {}): WorkbenchBackendClient => ({
    snapshot: async () => snapshot,
    chatOpen: async () => chat,
    chatCreate: async () => chat,
    chatGet: async () => chat,
    chatAppendUser: async () => ({chat, turn: {turnId: 'turn-2', userMessageId: 'u2', assistantMessageId: 'a2', createdAt: 4}, assistantMessageId: 'a2', sessionId: 'session-2'}),
    chatPause: async () => null,
    chatResume: async () => null,
    chatStop: async () => null,
    buildPropose: async (_chatId, source) => ({proposalId: 'proposal-1', chat, turn: {turnId: 'build-turn', userMessageId: 'bu', assistantMessageId: 'ba', createdAt: 5}, assistantMessageId: 'ba', source: `${source}\noutput built = input.value`, semanticChangeSummary: 'Adds built output.', changed: true}),
    buildCommit: async () => chat,
    buildDiscard: async () => chat,
    programList: async () => [],
    programOpen: async () => {throw new Error('unused');},
    programCreate: async () => {throw new Error('unused');},
    programUpdateDraft: async () => {throw new Error('unused');},
    programValidate: async () => {throw new Error('unused');},
    programValidateSource: async () => ({valid: true, diagnostics: []}),
    programSave: async () => {throw new Error('unused');},
    programReload: async () => {throw new Error('unused');},
    programClose: async () => {throw new Error('unused');},
    entityReveal: async (revealTarget) => ({status: 'highlighted', entity: {entityId: 'private-entity', label: 'Order Form', revealTarget, resolvable: true}}),
    runStart: async () => ({status: 'started', run: run()}),
    runGet: async () => run(),
    runEvents: async () => [{runId: 'run-1', sequence: 1, occurredAt: 10, kind: 'run_started'}],
    runPause: async () => ({ok: false, run: run(), reason: 'unsupported'}),
    runResume: async () => ({ok: true, run: run({status: 'running'})}),
    runStop: async () => ({ok: false, run: run(), reason: 'unsupported'}),
    ...overrides,
});

test('maps persistent Chat blocks without exposing transport metadata', async () => {
    const service = createWorkbenchDocuments(backend());
    const mapped = await service.openChat('default');
    assert.equal(mapped.chatId, 'default');
    assert.deepEqual(mapped.blocks.map((block) => block.kind), ['user_message', 'assistant_message', 'browser_action']);
    const action = mapped.blocks[2];
    assert.equal(action?.kind, 'browser_action');
    if (action?.kind !== 'browser_action') {throw new Error('missing action');}
    assert.deepEqual(action.action, {verb: 'submit order', entity: 'Order Form', entityRef: {label: 'Order Form', kind: 'form', pageOrTab: 'tab-1', revealTarget: 'opaque-reveal', resolvable: true}, state: 'finished', status: 'succeeded'});
    const serialized = JSON.stringify(mapped);
    assert.equal(serialized.includes('presentationActionId'), false);
    assert.equal(serialized.includes('private-entity'), false, 'backend entity identity remains private');
});

test('maps real Run state, controls and true progress', async () => {
    const service = createWorkbenchDocuments(backend());
    const mapped = await service.getRun('run-1');
    assert.ok(mapped);
    assert.equal(mapped.location, 'download_invoices · Line 8');
    assert.deepEqual(mapped.progress, {completed: 3, total: 4});
    assert.deepEqual(mapped.action, {verb: 'download invoice', entity: 'Invoice #42', entityRef: {label: 'Invoice #42', resolvable: false}, state: 'started'});
    assert.equal(mapped.controls?.pause.supported, false);
});

test('renders structured Run output as prose-like lines, never a JSON dump', async () => {
    const service = createWorkbenchDocuments(backend({
        runGet: async () => run({
            status: 'completed',
            endedAt: 20,
            output: {count: 4, vendors: ['A', 'B'], details: {hidden: true}},
        }),
    }));
    const mapped = await service.getRun('run-1');
    assert.ok(mapped?.output);
    assert.match(mapped.output, /count: 4/u);
    assert.match(mapped.output, /vendors: A, B/u);
    assert.match(mapped.output, /details: structured result/u);
    assert.equal(mapped.output.includes('{'), false);
});

test('delegates Run start and controls to the typed backend', async () => {
    const calls: string[] = [];
    const service = createWorkbenchDocuments(backend({
        runStart: async (name, revision) => {calls.push(`start:${name}:${String(revision)}`); return {status: 'started', run: run()};},
        runResume: async (runId) => {calls.push(`resume:${runId}`); return {ok: true, run: run()};},
    }));
    const started = await service.startRun('invoice', 'rev-7');
    assert.equal(started.status, 'started');
    const resumed = await service.resumeRun('run-1');
    assert.equal(resumed.ok, true);
    assert.deepEqual(calls, ['start:invoice:rev-7', 'resume:run-1']);
});


test('Build proposal/commit/discard and Entity reveal delegate through the typed adapter', async () => {
    const calls: string[] = [];
    const service = createWorkbenchDocuments(backend({
        buildPropose: async (chatId, source, instruction, programName) => {
            calls.push(`propose:${chatId}:${source}:${instruction}:${String(programName)}`);
            return {proposalId: 'p1', chat, turn: {turnId: 't', userMessageId: 'u', assistantMessageId: 'a', createdAt: 1}, assistantMessageId: 'a', source: 'output ok = true', semanticChangeSummary: 'Adds output.', changed: true};
        },
        buildCommit: async (proposalId) => {calls.push(`commit:${proposalId}`); return chat;},
        buildDiscard: async (proposalId, reason) => {calls.push(`discard:${proposalId}:${String(reason)}`); return chat;},
        entityReveal: async (target, mode) => {
            calls.push(`reveal:${target}:${mode}`);
            return {status: 'highlighted', entity: {entityId: 'server-only', label: 'Submit', revealTarget: target, resolvable: true}};
        },
    }));
    const proposal = await service.buildPropose('default', '', 'Create it.', 'invoice');
    assert.equal(proposal.source, 'output ok = true');
    await service.buildCommit('p1');
    await service.buildDiscard('p2', 'conflict');
    const reveal = await service.revealEntity('opaque', 'hover');
    assert.equal(reveal.status, 'highlighted');
    assert.equal(JSON.stringify(reveal).includes('server-only'), false);
    assert.deepEqual(calls, [
        'propose:default::Create it.:invoice',
        'commit:p1',
        'discard:p2:conflict',
        'reveal:opaque:hover',
    ]);
});

test('maps the real Run Program tree/current node while stripping raw DSL source', async () => {
    const root = {id: 'main:', programId: 'main', path: '', kind: 'sequence' as const, label: 'Program', children: ['main:body.0'], lifecycle: 'completed' as const};
    const loop = {id: 'main:body.0', programId: 'main', path: 'body.0', kind: 'loop' as const, label: 'For each vendor', parentId: 'main:', children: [] as string[], lifecycle: 'running' as const, source: {line: 2, column: 1, endLine: 4, endColumn: 1}};
    const service = createWorkbenchDocuments(backend({
        runGet: async () => run({program: {programId: 'main', source: 'SECRET DSL SOURCE', nodes: [root, loop]}, currentNode: loop}),
    }));
    const mapped = await service.getRun('run-1');
    assert.ok(mapped?.program);
    assert.equal(mapped.program.nodes[1]?.label, 'For each vendor');
    assert.equal(mapped.currentNode?.path, 'body.0');
    assert.equal(mapped.currentNode?.lifecycle, 'running');
    assert.equal(JSON.stringify(mapped).includes('SECRET DSL SOURCE'), false, 'Run UI never receives raw DSL source');
});
