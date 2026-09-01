import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CHAT_DOCUMENT_ID,
    closeDocument,
    createDocumentsState,
    findDocument,
    openDocument,
    removeDocuments,
    runDocumentId,
    SCRIPT_DOCUMENT_ID,
    setScriptDirty,
    togglePinned,
} from '../model/documents.js';

test('the initial state holds exactly the pinned Script and Chat documents with Chat active', () => {
    const state = createDocumentsState();
    assert.deepEqual(state.documents.map((document) => document.id), [SCRIPT_DOCUMENT_ID, CHAT_DOCUMENT_ID]);
    assert.equal(state.activeId, CHAT_DOCUMENT_ID);
    assert.equal(findDocument(state, SCRIPT_DOCUMENT_ID)?.pinned, true);
    assert.equal(findDocument(state, CHAT_DOCUMENT_ID)?.pinned, true);
});

test('openDocument adds a run tab once and reactivates an existing one', () => {
    let state = createDocumentsState();
    const run = {
        kind: 'run' as const,
        id: runDocumentId('task-1'),
        pinned: false,
        title: 'Run: Invoice',
        status: 'running' as const,
        source: 'live' as const,
    };
    state = openDocument(state, run);
    assert.equal(state.documents.length, 3);
    assert.equal(state.activeId, run.id);

    state = openDocument(state, {
        kind: 'resource',
        id: 'resource:procedure:login',
        pinned: false,
        resourceKind: 'procedure',
        name: 'login',
        title: 'Procedure: login',
    });
    assert.equal(state.documents.length, 4);

    // Reopening the same run activates it instead of duplicating.
    state = openDocument(state, run);
    assert.equal(state.documents.length, 4);
    assert.equal(state.activeId, run.id);
});

test('pinned core documents refuse to close; closing a run tab falls back to the most recent document', () => {
    let state = createDocumentsState();
    assert.deepEqual(closeDocument(state, SCRIPT_DOCUMENT_ID), { ok: false, reason: 'pinned' });
    assert.deepEqual(closeDocument(state, CHAT_DOCUMENT_ID), { ok: false, reason: 'pinned' });
    assert.deepEqual(closeDocument(state, 'run:missing'), { ok: false, reason: 'missing' });

    state = openDocument(state, {
        kind: 'resource',
        id: 'resource:recovery:relogin',
        pinned: false,
        resourceKind: 'recovery',
        name: 'relogin',
        title: 'Recovery: relogin',
    });
    const result = closeDocument(state, 'resource:recovery:relogin');
    if (!result.ok) {
        throw new Error('closable resource tab must close');
    }
    assert.equal(findDocument(result.state, 'resource:recovery:relogin'), undefined);
    assert.equal(result.state.activeId, CHAT_DOCUMENT_ID, 'falls back to the most recent core document');
});

test('a dirty Script tab marker follows the editor buffer', () => {
    let state = createDocumentsState();
    state = setScriptDirty(state, true, 'invoice');
    const script = findDocument(state, SCRIPT_DOCUMENT_ID);
    assert.equal(script?.kind === 'script' && script.dirty, true);
    assert.equal(script?.kind === 'script' ? script.automationName : undefined, 'invoice');
    state = setScriptDirty(state, false);
    assert.equal(findDocument(state, SCRIPT_DOCUMENT_ID)?.kind === 'script'
        && (findDocument(state, SCRIPT_DOCUMENT_ID) as { dirty: boolean }).dirty, false);
});

test('pin toggling applies to on-demand documents only', () => {
    let state = createDocumentsState();
    state = togglePinned(state, SCRIPT_DOCUMENT_ID);
    assert.equal(findDocument(state, SCRIPT_DOCUMENT_ID)?.pinned, true, 'core documents stay pinned');

    state = openDocument(state, {
        kind: 'run',
        id: runDocumentId('task-9'),
        pinned: false,
        title: 'Run: Monthly',
        status: 'running',
        source: 'live',
    });
    state = togglePinned(state, runDocumentId('task-9'));
    const run = findDocument(state, runDocumentId('task-9'));
    assert.equal(run?.pinned, true);
    const closed = closeDocument(state, runDocumentId('task-9'));
    assert.deepEqual(closed, { ok: false, reason: 'pinned' }, 'pinned run tabs refuse to close');
});

test('removeDocuments drops matching tabs and repairs the active selection', () => {
    let state = createDocumentsState();
    state = openDocument(state, {
        kind: 'run',
        id: runDocumentId('task-1'),
        pinned: false,
        title: 'Run: Invoice',
        status: 'running',
        source: 'live',
    });
    state = removeDocuments(state, (document) => document.kind === 'run');
    assert.equal(findDocument(state, runDocumentId('task-1')), undefined);
    assert.equal(state.activeId, CHAT_DOCUMENT_ID);
});
