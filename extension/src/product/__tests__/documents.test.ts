import test from 'node:test';
import assert from 'node:assert/strict';
import {
    activateDocument,
    applyTabPreferences,
    CHAT_DOCUMENT_ID,
    closeDocument,
    createDocumentsState,
    EMPTY_TAB_PREFERENCES,
    findDocument,
    normalizeTabPreferences,
    openDocument,
    rememberActiveChat,
    rememberOpenedTab,
    rememberTabPin,
    rememberTabReorder,
    reorderDocument,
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
    state = activateDocument(state, SCRIPT_DOCUMENT_ID);
    state = activateDocument(state, 'resource:recovery:relogin');
    const result = closeDocument(state, 'resource:recovery:relogin');
    if (!result.ok) {
        throw new Error('closable resource tab must close');
    }
    assert.equal(findDocument(result.state, 'resource:recovery:relogin'), undefined);
    assert.equal(result.state.activeId, SCRIPT_DOCUMENT_ID, 'falls back to the most recent surviving document');
    assert.deepEqual(result.state.mru, [CHAT_DOCUMENT_ID, SCRIPT_DOCUMENT_ID], 'closing preserves surviving MRU order');
});

test('a dirty Script tab marker follows the editor buffer', () => {
    let state = createDocumentsState();
    state = setScriptDirty(state, true, 'invoice');
    const script = findDocument(state, SCRIPT_DOCUMENT_ID);
    assert.equal(script?.kind === 'script' && script.dirty, true);
    assert.equal(script?.kind === 'script' ? script.automationName : undefined, 'invoice');
    state = setScriptDirty(state, false);
    const untitled = findDocument(state, SCRIPT_DOCUMENT_ID);
    assert.equal(untitled?.kind === 'script' && untitled.dirty, false);
    assert.equal(untitled?.kind === 'script' ? untitled.automationName : 'unexpected', undefined, 'Untitled draft clears stale Automation identity');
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

test('tab reorder changes only visual order and preserves active document plus MRU', () => {
    let state = createDocumentsState();
    state = openDocument(state, {
        kind: 'run',
        id: runDocumentId('task-order'),
        pinned: false,
        title: 'Run: Ordered',
        status: 'running',
        source: 'live',
    });
    state = activateDocument(state, SCRIPT_DOCUMENT_ID);
    const beforeMru = [...state.mru];
    state = reorderDocument(state, runDocumentId('task-order'), CHAT_DOCUMENT_ID, 'before');
    assert.deepEqual(state.documents.map((document) => document.id), [
        SCRIPT_DOCUMENT_ID,
        runDocumentId('task-order'),
        CHAT_DOCUMENT_ID,
    ]);
    assert.equal(state.activeId, SCRIPT_DOCUMENT_ID);
    assert.deepEqual(state.mru, beforeMru, 'drag order and activation history are independent state');
});

test('tab preferences restore order and pin state only when a document actually exists', () => {
    const resourceId = 'resource:procedure:login';
    let preferences = rememberOpenedTab(EMPTY_TAB_PREFERENCES, resourceId);
    preferences = rememberTabReorder(preferences, resourceId, CHAT_DOCUMENT_ID, 'before');
    preferences = rememberTabPin(preferences, resourceId, true);

    const untouched = applyTabPreferences(createDocumentsState(), preferences);
    assert.deepEqual(untouched.documents.map((document) => document.id), [SCRIPT_DOCUMENT_ID, CHAT_DOCUMENT_ID], 'preferences never resurrect closed runtime documents');

    let reopened = openDocument(createDocumentsState(), {
        kind: 'resource',
        id: resourceId,
        pinned: false,
        resourceKind: 'procedure',
        name: 'login',
        title: 'Procedure: login',
    });
    reopened = applyTabPreferences(reopened, preferences);
    assert.deepEqual(reopened.documents.map((document) => document.id), [SCRIPT_DOCUMENT_ID, resourceId, CHAT_DOCUMENT_ID]);
    assert.equal(findDocument(reopened, resourceId)?.pinned, true);
});

test('tab preference decoding deduplicates ids and always retains the two core tabs', () => {
    assert.deepEqual(normalizeTabPreferences({
        order: ['resource:procedure:a', 'resource:procedure:a', CHAT_DOCUMENT_ID, 42],
        pinned: ['resource:procedure:a', 'resource:procedure:a', null],
    }), {
        order: [SCRIPT_DOCUMENT_ID, 'resource:procedure:a', CHAT_DOCUMENT_ID],
        pinned: ['resource:procedure:a'],
    });
});

test('tab preferences persist the active Chat independently from document existence', () => {
    const selected = rememberActiveChat(EMPTY_TAB_PREFERENCES, 'chat-b');
    assert.deepEqual(selected, {
        order: [SCRIPT_DOCUMENT_ID, CHAT_DOCUMENT_ID],
        pinned: [],
        activeChatId: 'chat-b',
    });
    assert.equal(normalizeTabPreferences({
        order: [SCRIPT_DOCUMENT_ID, CHAT_DOCUMENT_ID],
        pinned: [],
        activeChatId: 'chat-b',
    }).activeChatId, 'chat-b');
    assert.equal(normalizeTabPreferences({
        order: [SCRIPT_DOCUMENT_ID, CHAT_DOCUMENT_ID],
        pinned: [],
        activeChatId: '   ',
    }).activeChatId, undefined);
    assert.deepEqual(rememberActiveChat(selected, null), EMPTY_TAB_PREFERENCES);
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
