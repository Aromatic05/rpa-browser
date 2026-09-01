import assert from 'node:assert/strict';
import test from 'node:test';
import type {
    BackendProgramDocument,
    WorkbenchBackendClient,
} from '../../shared/product_transport.js';
import {createWorkbenchProgramDocuments} from '../workbench_program_documents.js';

const backendDocument = (overrides: Partial<BackendProgramDocument> = {}): BackendProgramDocument => ({
    documentId: 'doc:invoice',
    workflowName: 'workspace',
    programName: 'invoice',
    persistedRevision: 'rev-1',
    draftSource: 'output result = input.value',
    dirty: false,
    diagnostics: [],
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
    chatPause: async () => null,
    chatResume: async () => null,
    chatStop: async () => null,
    programList: async () => [],
    programOpen: async () => backendDocument(),
    programCreate: async (name, source) => backendDocument({documentId: `doc:${name}`, programName: name, draftSource: source ?? ''}),
    programUpdateDraft: async (_documentId, source) => backendDocument({draftSource: source, dirty: true}),
    programValidate: async () => ({valid: true, diagnostics: [], document: backendDocument()}),
    programValidateSource: async () => ({valid: true, diagnostics: []}),
    programSave: async () => ({ok: true, document: backendDocument({persistedRevision: 'rev-2'})}),
    programReload: async () => backendDocument(),
    programClose: async () => ({ok: true, document: backendDocument({lifecycle: 'closed'})}),
    runStart: async () => ({status: 'not_found', automationName: 'unused'}),
    runGet: async () => null,
    runEvents: async () => [],
    runPause: async () => ({ok: false, run: null, reason: 'unused'}),
    runResume: async () => ({ok: false, run: null, reason: 'unused'}),
    runStop: async () => ({ok: false, run: null, reason: 'unused'}),
    ...overrides,
});

test('validates an unsaved Script buffer without persisting it', async () => {
    let validateCalls = 0;
    let mutationCalls = 0;
    const service = createWorkbenchProgramDocuments(fakeWorkbench({
        programValidateSource: async (source) => {
            validateCalls += 1;
            assert.equal(source, 'output x = input.x');
            return {valid: false, diagnostics: [{code: 'ERR_DSL_TEST', message: 'invalid', path: 'body.0'}]};
        },
        programUpdateDraft: async () => {mutationCalls += 1; return backendDocument();},
        programSave: async () => {mutationCalls += 1; return {ok: true, document: backendDocument()};},
    }));

    const diagnostics = await service.validateProgram('output x = input.x');
    assert.equal(validateCalls, 1);
    assert.equal(mutationCalls, 0);
    assert.deepEqual(diagnostics, [{severity: 'error', message: 'invalid (body.0)'}]);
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
    const service = createWorkbenchProgramDocuments(fakeWorkbench({
        programCreate: async (name, source) => {
            createCall = [name, source];
            return backendDocument({documentId: `doc:${name}`, programName: name, draftSource: source ?? '', persistedRevision: 'rev-new'});
        },
    }));

    const draft = service.createDraft();
    await assert.rejects(service.saveProgram({...draft, source: 'output ok = input.ok'}), /name is required/i);
    const saved = await service.saveProgram({...draft, source: 'output ok = input.ok'}, 'new-automation');
    assert.deepEqual(createCall, ['new-automation', 'output ok = input.ok']);
    assert.equal(saved.automationName, 'new-automation');
    assert.equal(saved.revision, 'rev-new');
});
