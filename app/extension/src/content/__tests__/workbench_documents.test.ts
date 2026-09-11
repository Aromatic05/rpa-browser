import assert from 'node:assert/strict';
import test from 'node:test';
import type {
    BackendAutomationRun,
    BackendChatDocument,
    BackendWorkbenchSnapshot,
    WorkbenchBackendClient,
} from '../../shared/product_transport.js';
import {createWorkbenchDocuments} from '../workbench_documents.js';
import {productFault} from '@rpa/shared/product';

const runControlFault = () => productFault({
    code: 'ERR_RUN_CONTROL_REJECTED',
    category: 'precondition',
    message: 'This Run control is not available in the current state.',
    owner: 'run',
    retryable: false,
    suggestedActions: [],
});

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
        stepInto: {supported: false, reason: 'not available'},
        stepOver: {supported: false, reason: 'not available'},
        stepOut: {supported: false, reason: 'not available'},
        restart: {supported: false, reason: 'not available'},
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
    lastSeq: 4,
    activeBranchId: 'main',
    branches: [{branchId: 'main', createdAt: 1, turnCount: 1}],
    turns: [{turnId: 'turn-1', userMessageId: 'u1', assistantMessageId: 'a1'}],
    blocks: [
        {kind: 'user_message', blockId: 'u1', text: 'do it', createdAt: 1},
        {kind: 'assistant_message', blockId: 'a1', text: 'Working', status: 'streaming', startedAt: 2},
        {kind: 'user_amendment', blockId: 'am1', turnId: 'turn-1', text: 'use the other tab', createdAt: 3},
        {kind: 'browser_action', blockId: 'b1', action: {presentationActionId: 'p1', verb: 'submit order', entity: 'Order Form', entityRef: {entityId: 'private-entity', label: 'Order Form', kind: 'form', pageOrTab: 'tab-1', revealTarget: 'opaque-reveal', resolvable: true}, state: 'finished', status: 'succeeded'}, at: 3},
    ],
};

const snapshot: BackendWorkbenchSnapshot = {
    workspace: 'workspace',
    modelConfigured: true,
    defaultChatId: 'default',
    chats: [{chatId: 'default', title: 'Renamed invoices', updatedAt: 9, lastSeq: 4}],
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
    chatEvents: async (_chatId, afterSeq) => ({
        chatId: 'default', afterSeq, lastSeq: afterSeq, title: chat.title, updatedAt: chat.updatedAt,
        activeBranchId: chat.activeBranchId, status: 'unchanged',
        branchUpserts: [], turnUpserts: [], blockUpserts: [],
    }),
    chatAppendUser: async () => ({chat, turn: {turnId: 'turn-2', userMessageId: 'u2', assistantMessageId: 'a2', createdAt: 4}, assistantMessageId: 'a2', sessionId: 'session-2'}),
    chatAmend: async () => ({ok: false as const, reason: 'no_active_turn' as const}),
    chatBranch: async () => chat,
    chatSelectBranch: async () => chat,
    chatEditUser: async () => ({chat, turn: {turnId: 'turn-edit', userMessageId: 'u-edit', assistantMessageId: 'a-edit', createdAt: 4}, assistantMessageId: 'a-edit', sessionId: 'session-edit'}),
    chatRegenerate: async () => ({chat, turn: {turnId: 'turn-regenerate', userMessageId: 'u-regenerate', assistantMessageId: 'a-regenerate', createdAt: 4}, assistantMessageId: 'a-regenerate', sessionId: 'session-regenerate'}),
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
    programValidateSource: async () => ({sourceHash: 'sha256:test', executable: true, diagnostics: []}),
    programSave: async () => {throw new Error('unused');},
    programReload: async () => {throw new Error('unused');},
    programClose: async () => {throw new Error('unused');},
    entityReveal: async (revealTarget) => ({status: 'highlighted', entity: {entityId: 'private-entity', label: 'Order Form', revealTarget, resolvable: true}}),
    runStart: async () => ({status: 'started', run: run()}),
    runGet: async () => run(),
    runHistory: async () => ({
        items: [{
            runId: 'run-history-1',
            automation: {id: 'invoice', name: 'Invoice run', revision: 'rev-7'},
            status: 'completed',
            startedAt: 1,
            endedAt: 2,
        }],
    }),
    runEvents: async () => [{runId: 'run-1', sequence: 1, occurredAt: 10, kind: 'run_started'}],
    runPause: async () => ({ok: false, run: run(), fault: runControlFault()}),
    runResume: async () => ({ok: true, run: run({status: 'running'})}),
    runStepInto: async () => ({ok: false, run: run(), fault: runControlFault()}),
    runStepOver: async () => ({ok: false, run: run(), fault: runControlFault()}),
    runStepOut: async () => ({ok: false, run: run(), fault: runControlFault()}),
    runApprove: async () => ({ok: false, run: run(), fault: runControlFault()}),
    runDeny: async () => ({ok: false, run: run(), fault: runControlFault()}),
    runRestart: async () => ({ok: false, run: run(), fault: runControlFault()}),
    runStop: async () => ({ok: false, run: run(), fault: runControlFault()}),
    ...overrides,
});

test('maps persistent Chat blocks without exposing transport metadata', async () => {
    const service = createWorkbenchDocuments(backend());
    const mapped = await service.openChat('default');
    assert.equal(mapped.chatId, 'default');
    assert.deepEqual(mapped.blocks.map((block) => block.kind), ['user_message', 'assistant_message', 'user_amendment', 'browser_action']);
    const amendment = mapped.blocks[2];
    assert.deepEqual(amendment, {kind: 'user_amendment', blockId: 'am1', turnId: 'turn-1', text: 'use the other tab', createdAt: 3});
    const action = mapped.blocks[3];
    assert.equal(action?.kind, 'browser_action');
    if (action?.kind !== 'browser_action') {throw new Error('missing action');}
    assert.deepEqual(action.action, {verb: 'submit order', entity: 'Order Form', entityRef: {label: 'Order Form', kind: 'form', pageOrTab: 'tab-1', revealTarget: 'opaque-reveal', resolvable: true}, state: 'finished', status: 'succeeded'});
    const serialized = JSON.stringify(mapped);
    assert.equal(serialized.includes('presentationActionId'), false);
    assert.equal(serialized.includes('private-entity'), false, 'backend entity identity remains private');
});

test('maps Chat delta block upserts through the same private-metadata sanitizer as full Chat documents', async () => {
    const service = createWorkbenchDocuments(backend({
        chatEvents: async (chatId, afterSeq) => ({
            chatId, afterSeq, lastSeq: afterSeq + 1, title: 'Renamed invoices', updatedAt: 10,
            activeBranchId: 'main', status: 'delta', branchUpserts: [], turnUpserts: [],
            blockUpserts: [{index: 3, block: chat.blocks[3]!}],
        }),
    }));
    const delta = await service.chatEvents('default', 4);
    assert.equal(delta.status, 'delta');
    const action = delta.blockUpserts[0]?.block;
    assert.equal(action?.kind, 'browser_action');
    const serialized = JSON.stringify(delta);
    assert.equal(serialized.includes('presentationActionId'), false);
    assert.equal(serialized.includes('private-entity'), false);
    assert.equal(serialized.includes('opaque-reveal'), true, 'opaque reveal capability remains available to the trusted Workbench');
});

test('maps typed Chat summaries and bounded Run history without reopening full Run detail', async () => {
    const calls: unknown[] = [];
    const service = createWorkbenchDocuments(backend({
        runHistory: async (limit, cursor) => {
            calls.push({limit, cursor});
            return {
                items: [{
                    runId: 'history-1',
                    automation: {id: 'invoice', name: 'Invoice run', revision: 'rev-7'},
                    status: 'completed',
                    startedAt: 1,
                    endedAt: 2,
                }],
                nextCursor: 'run-history:1',
            };
        },
    }));
    const mappedSnapshot = await service.snapshot();
    assert.deepEqual(mappedSnapshot.chats, [
        {chatId: 'default', title: 'Renamed invoices', updatedAt: 9, lastSeq: 4},
    ]);
    const history = await service.runHistory({limit: 1, cursor: 'run-history:0'});
    assert.deepEqual(history, {
        items: [{
            runId: 'history-1',
            automation: {id: 'invoice', name: 'Invoice run', revision: 'rev-7'},
            status: 'completed',
            startedAt: 1,
            endedAt: 2,
        }],
        nextCursor: 'run-history:1',
    });
    assert.deepEqual(calls, [{limit: 1, cursor: 'run-history:0'}]);
});

test('delegates Chat create and active-turn controls through the typed adapter', async () => {
    const calls: string[] = [];
    const service = createWorkbenchDocuments(backend({
        chatCreate: async (title) => {calls.push(`create:${String(title)}`); return {...chat, chatId: 'chat-2', title: title ?? 'New Chat'};},
        chatAmend: async (chatId, text) => {calls.push(`amend:${chatId}:${text}`); return {ok: true, sessionId: 'session-1', chat};},
        chatPause: async (sessionId) => {calls.push(`pause:${sessionId}`); return {sessionId, state: 'paused', resumable: true};},
        chatResume: async (sessionId) => {calls.push(`resume:${sessionId}`); return {sessionId, state: 'running', resumable: true};},
        chatStop: async (sessionId) => {calls.push(`stop:${sessionId}`); return {sessionId, state: 'cancelled', resumable: false};},
    }));
    const created = await service.createChat('Invoices');
    assert.equal(created.chatId, 'chat-2');
    assert.equal((await service.amendChatTurn('default', 'use the other tab')).ok, true);
    assert.equal((await service.pauseChatTurn('session-1'))?.state, 'paused');
    assert.equal((await service.resumeChatTurn('session-1'))?.state, 'running');
    assert.equal((await service.stopChatTurn('session-1'))?.state, 'cancelled');
    assert.deepEqual(calls, ['create:Invoices', 'amend:default:use the other tab', 'pause:session-1', 'resume:session-1', 'stop:session-1']);
});

test('delegates Chat branch, edit and regenerate with exact turn identity', async () => {
    const calls: Array<{name: string; args: unknown[]}> = [];
    const branched: BackendChatDocument = {
        ...chat,
        activeBranchId: 'branch-2',
        branches: [
            ...chat.branches,
            {branchId: 'branch-2', parentBranchId: 'main', forkedFromTurnId: 'turn-1', createdAt: 5, turnCount: 1},
        ],
    };
    const service = createWorkbenchDocuments(backend({
        chatBranch: async (...args) => {calls.push({name: 'branch', args}); return branched;},
        chatSelectBranch: async (...args) => {calls.push({name: 'select', args}); return chat;},
        chatEditUser: async (...args) => {
            calls.push({name: 'edit', args});
            return {chat: branched, turn: {turnId: 'turn-edit', userMessageId: 'u-edit', assistantMessageId: 'a-edit', createdAt: 6}, assistantMessageId: 'a-edit', sessionId: 'session-edit'};
        },
        chatRegenerate: async (...args) => {
            calls.push({name: 'regenerate', args});
            return {chat: branched, turn: {turnId: 'turn-regenerate', userMessageId: 'u-regenerate', assistantMessageId: 'a-regenerate', createdAt: 7}, assistantMessageId: 'a-regenerate', sessionId: 'session-regenerate'};
        },
    }));

    const branch = await service.branchChat?.('default', 'turn-1');
    assert.equal(branch?.activeBranchId, 'branch-2');
    await service.selectChatBranch?.('default', 'main');
    const edited = await service.editUserMessage?.('default', 'turn-1', 'edited prompt');
    const regenerated = await service.regenerateAssistant?.('default', 'turn-1');
    assert.equal(edited?.turnId, 'turn-edit');
    assert.equal(regenerated?.turnId, 'turn-regenerate');
    assert.deepEqual(calls, [
        {name: 'branch', args: ['default', 'turn-1']},
        {name: 'select', args: ['default', 'main']},
        {name: 'edit', args: ['default', 'turn-1', 'edited prompt']},
        {name: 'regenerate', args: ['default', 'turn-1']},
    ]);
});

test('maps real Run state, controls and true progress', async () => {
    const service = createWorkbenchDocuments(backend());
    const mapped = await service.getRun('run-1');
    assert.ok(mapped);
    assert.equal(mapped.location, 'download_invoices · Line 8');
    assert.deepEqual(mapped.sourceLocation, {line: 8, column: 1, endLine: 8, endColumn: 20});
    assert.deepEqual(mapped.progress, {completed: 3, total: 4});
    assert.deepEqual(mapped.action, {verb: 'download invoice', entity: 'Invoice #42', entityRef: {label: 'Invoice #42', resolvable: false}, state: 'started'});
    assert.equal(mapped.controls?.pause.supported, false);
});

test('maps only the pending formal Run interaction into the Workbench projection', async () => {
    const service = createWorkbenchDocuments(backend({
        runGet: async () => run({
            status: 'waiting_for_user',
            hitl: {
                pending: {
                    interactionId: 'interaction-7',
                    kind: 'approval',
                    summary: 'Approve submit invoice',
                    risk: 'irreversible',
                },
                resolved: [{
                    interactionId: 'interaction-old',
                    decision: {kind: 'approved', decidedBy: 'product-user'},
                }],
            },
        }),
    }));
    const mapped = await service.getRun('run-1');
    assert.deepEqual(mapped?.interaction, {
        interactionId: 'interaction-7',
        kind: 'approval',
        summary: 'Approve submit invoice',
        risk: 'irreversible',
    });
    assert.equal(JSON.stringify(mapped).includes('decidedBy'), false, 'resolved audit actor stays out of ordinary Workbench projection');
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
    const sourceHash = `sha256:${'a'.repeat(64)}` as `sha256:${string}`;
    const service = createWorkbenchDocuments(backend({
        runStart: async (name, revision) => {calls.push(`start:${name}:${String(revision)}`); return {status: 'started', run: run()};},
        runStartSource: async (source, hash, name) => {
            calls.push(`start-source:${source}:${hash}:${String(name)}`);
            return {
                status: 'preflight_rejected',
                sourceHash: hash,
                diagnostics: [{code: 'ERR_DSL_INPUT_REF_NOT_FOUND', message: 'DSL input ref is not provided: input.value'}],
            };
        },
        runResume: async (runId) => {calls.push(`resume:${runId}`); return {ok: true, run: run()};},
        runStepInto: async (runId) => {calls.push(`step-into:${runId}`); return {ok: true, run: run()};},
        runStepOver: async (runId) => {calls.push(`step-over:${runId}`); return {ok: true, run: run()};},
        runStepOut: async (runId) => {calls.push(`step-out:${runId}`); return {ok: true, run: run()};},
        runApprove: async (runId, interactionId) => {calls.push(`approve:${runId}:${interactionId}`); return {ok: true, run: run({status: 'running'})};},
        runDeny: async (runId, interactionId, reason) => {calls.push(`deny:${runId}:${interactionId}:${String(reason)}`); return {ok: true, run: run({status: 'stopped'})};},
        runRestart: async (runId) => {calls.push(`restart:${runId}`); return {ok: true, previousRun: run({status: 'stopped'}), run: run({runId: 'run-2'})};},
    }));
    const started = await service.startRun('invoice', 'rev-7');
    assert.equal(started.status, 'started');
    const rejected = await service.startRunSource('output ok = input.value', sourceHash, 'invoice');
    assert.deepEqual(rejected, {
        status: 'preflight_rejected',
        sourceHash,
        diagnostics: [{code: 'ERR_DSL_INPUT_REF_NOT_FOUND', message: 'DSL input ref is not provided: input.value'}],
    });
    const resumed = await service.resumeRun('run-1');
    assert.equal(resumed.ok, true);
    assert.equal((await service.stepIntoRun('run-1')).ok, true);
    assert.equal((await service.stepOverRun('run-1')).ok, true);
    assert.equal((await service.stepOutRun('run-1')).ok, true);
    assert.equal((await service.approveRun('run-1', 'interaction-1')).ok, true);
    assert.equal((await service.denyRun('run-1', 'interaction-2', 'not now')).ok, true);
    assert.equal((await service.restartRun('run-1')).ok, true);
    assert.deepEqual(calls, [
        'start:invoice:rev-7',
        `start-source:output ok = input.value:${sourceHash}:invoice`,
        'resume:run-1',
        'step-into:run-1',
        'step-over:run-1',
        'step-out:run-1',
        'approve:run-1:interaction-1',
        'deny:run-1:interaction-2:not now',
        'restart:run-1',
    ]);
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
