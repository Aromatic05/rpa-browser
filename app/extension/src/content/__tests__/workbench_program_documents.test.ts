import assert from 'node:assert/strict';
import test from 'node:test';
import type {
    BackendProgramDocument,
    WorkbenchBackendClient,
} from '../../shared/product_transport.js';
import {createWorkbenchProgramDocuments} from '../workbench_program_documents.js';
import {productFault} from '@rpa/shared/product';

const unusedRunFault = () => productFault({
    code: 'ERR_RUN_CONTROL_REJECTED',
    category: 'precondition',
    message: 'This Run control is not available in the current state.',
    owner: 'run',
    retryable: false,
    suggestedActions: [],
});

const backendDocument = (overrides: Partial<BackendProgramDocument> = {}): BackendProgramDocument => ({
    documentId: 'doc:invoice',
    workflowName: 'workspace',
    programName: 'invoice',
    persistedRevision: 'rev-1',
    draftSource: 'output result = input.value',
    dirty: false,
    analysis: null,
    saveConflict: null,
    lifecycle: 'open',
    ...overrides,
});

const fakeWorkbench = (overrides: Partial<WorkbenchBackendClient> = {}): WorkbenchBackendClient => ({
    snapshot: async () => ({workspace: 'workspace', modelConfigured: true, chats: [], programs: [], openPrograms: [], activeTurns: [], runs: [], connection: 'connected'}),
    chatOpen: async () => {throw new Error('unused');},
    chatCreate: async () => {throw new Error('unused');},
    chatGet: async () => {throw new Error('unused');},
    chatAppendUser: async () => {throw new Error('unused');},
    chatAmend: async () => ({ok: false as const, reason: 'no_active_turn' as const}),
    chatPause: async () => null,
    chatResume: async () => null,
    chatStop: async () => null,
    programDraftGet: async () => ({source: '', updatedAt: 0}),
    programDraftUpdate: async (source) => ({source, updatedAt: 1}),
    programDraftDiscard: async () => ({source: '', updatedAt: 0}),
    programList: async () => [],
    programOpen: async () => backendDocument(),
    programCreate: async (name, source) => backendDocument({documentId: `doc:${name}`, programName: name, draftSource: source ?? ''}),
    programUpdateDraft: async (_documentId, source) => backendDocument({draftSource: source, dirty: true}),
    programValidate: async () => ({analysis: {sourceHash: 'sha256:test', executable: true, diagnostics: []}, document: backendDocument()}),
    programValidateSource: async () => ({sourceHash: 'sha256:test', executable: true, diagnostics: []}),
    programSave: async () => ({ok: true, document: backendDocument({persistedRevision: 'rev-2'})}),
    programReload: async () => backendDocument(),
    programClose: async () => ({ok: true, document: backendDocument({lifecycle: 'closed'})}),
    runStart: async () => ({status: 'not_found', automationName: 'unused'}),
    runGet: async () => null,
    runHistory: async () => ({items: []}),
    runEvents: async () => [],
    runPause: async () => ({ok: false, run: null, fault: unusedRunFault()}),
    runResume: async () => ({ok: false, run: null, fault: unusedRunFault()}),
    runStop: async () => ({ok: false, run: null, fault: unusedRunFault()}),
    ...overrides,
});

test('validates an unsaved Script buffer without persisting it', async () => {
    let validateCalls = 0;
    let mutationCalls = 0;
    const service = createWorkbenchProgramDocuments(fakeWorkbench({
        programValidateSource: async (source) => {
            validateCalls += 1;
            assert.equal(source, 'output x = input.x');
            return {sourceHash: 'sha256:invalid', executable: false, diagnostics: [{code: 'ERR_DSL_TEST', message: 'invalid', path: 'body.0'}]};
        },
        programUpdateDraft: async () => {mutationCalls += 1; return backendDocument();},
        programSave: async () => {mutationCalls += 1; return {ok: true, document: backendDocument()};},
    }));

    const analysis = await service.validateProgram('output x = input.x');
    assert.equal(validateCalls, 1);
    assert.equal(mutationCalls, 0);
    assert.equal(analysis.sourceHash, 'sha256:invalid');
    assert.equal(analysis.executable, false);
    assert.deepEqual(analysis.diagnostics, [{severity: 'error', message: 'invalid (body.0)'}]);
});

test('saves an opened Script through draft update and revision CAS', async () => {
    const calls: string[] = [];
    const service = createWorkbenchProgramDocuments(fakeWorkbench({
        programOpen: async () => {calls.push('open'); return backendDocument();},
        programUpdateDraft: async (documentId, source) => {
            calls.push(`draft:${documentId}:${source}`);
            return backendDocument({draftSource: source, dirty: true});
        },
        programSave: async (documentId, expectedRevision) => {
            calls.push(`save:${documentId}:${String(expectedRevision)}`);
            return {ok: true, document: backendDocument({draftSource: 'output edited = input.x', persistedRevision: 'rev-2'})};
        },
    }));

    const opened = await service.openProgram('invoice');
    const saved = await service.saveProgram({...opened, source: 'output edited = input.x'});
    assert.deepEqual(calls, ['open', 'draft:doc:invoice:output edited = input.x', 'save:doc:invoice:rev-1']);
    assert.equal(saved.revision, 'rev-2');
    assert.equal(saved.source, 'output edited = input.x');
    assert.equal(saved.savedSource, saved.source);
});

test('persists a new Script only when Save supplies a name', async () => {
    let createCall: readonly [string, string | undefined] | undefined;
    let savedNotifications = 0;
    const service = createWorkbenchProgramDocuments(fakeWorkbench({
        programCreate: async (name, source) => {
            createCall = [name, source];
            return backendDocument({documentId: `doc:${name}`, programName: name, draftSource: source ?? '', persistedRevision: 'rev-new'});
        },
    }), {onProgramSaved: async () => {savedNotifications += 1;}});

    const draft = service.createDraft();
    await assert.rejects(service.saveProgram({...draft, source: 'output ok = input.ok'}), /name is required/i);
    const saved = await service.saveProgram({...draft, source: 'output ok = input.ok'}, 'new-automation');
    assert.deepEqual(createCall, ['new-automation', 'output ok = input.ok']);
    assert.equal(saved.automationName, 'new-automation');
    assert.equal(saved.revision, 'rev-new');
    assert.equal(savedNotifications, 1, 'a committed Automation invalidates the outer Library exactly once');
});


test('loads and updates the durable Untitled Script draft without creating a Workflow Program', async () => {
    const calls: string[] = [];
    const service = createWorkbenchProgramDocuments(fakeWorkbench({
        programDraftGet: async () => {calls.push('get'); return {source: 'output restored = input.value', updatedAt: 1};},
        programDraftUpdate: async (source) => {calls.push(`update:${source}`); return {source, updatedAt: 2};},
        programCreate: async () => {throw new Error('Untitled update must not create a Program');},
    }));

    const restored = await service.loadDraft();
    assert.equal(restored.automationName, undefined);
    assert.equal(restored.source, 'output restored = input.value');
    assert.equal(restored.savedSource, '');
    const updated = await service.updateDraft('output latest = input.value');
    assert.equal(updated.source, 'output latest = input.value');
    assert.deepEqual(calls, ['get', 'update:output latest = input.value']);
});

test('serializes fast Untitled updates so an older request can never overwrite a newer source', async () => {
    const started: string[] = [];
    const releases = new Map<string, () => void>();
    const service = createWorkbenchProgramDocuments(fakeWorkbench({
        programDraftUpdate: async (source) => {
            started.push(source);
            await new Promise<void>((resolve) => {releases.set(source, resolve);});
            return {source, updatedAt: started.length};
        },
    }));

    const first = service.updateDraft('first');
    const second = service.updateDraft('second');
    await Promise.resolve();
    assert.deepEqual(started, ['first']);
    releases.get('first')?.();
    await first;
    await Promise.resolve();
    assert.deepEqual(started, ['first', 'second']);
    releases.get('second')?.();
    await second;
});

test('saving an Untitled Script as a named Program clears the durable draft after pending writes', async () => {
    const calls: string[] = [];
    const service = createWorkbenchProgramDocuments(fakeWorkbench({
        programDraftUpdate: async (source) => {calls.push(`draft:${source}`); return {source, updatedAt: 1};},
        programCreate: async (name, source) => {
            calls.push(`create:${name}:${source}`);
            return backendDocument({documentId: `doc:${name}`, programName: name, draftSource: source ?? '', persistedRevision: 'rev-new'});
        },
        programDraftDiscard: async () => {calls.push('discard'); return {source: '', updatedAt: 0};},
    }));

    const pending = service.updateDraft('output ok = input.ok');
    const saved = await service.saveProgram({...service.createDraft(), source: 'output ok = input.ok'}, 'named');
    await pending;
    assert.equal(saved.automationName, 'named');
    assert.equal(calls.at(-1), 'discard');
    assert.equal(calls.filter((call) => call === 'discard').length, 1);
});
