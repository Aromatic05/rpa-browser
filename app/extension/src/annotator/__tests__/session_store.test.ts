import test from 'node:test';
import assert from 'node:assert/strict';
import {
    composeKey,
    createChromeSessionStorage,
    createRuntimeSessionStorage,
    createSessionStore,
    type SessionStorageLike,
} from '../state/session_store.js';
import type {CanvasDraft, PageIdentity} from '../types.js';

const createMemoryStorage = (): SessionStorageLike & {_store: Map<string, unknown>} => {
    const store = new Map<string, unknown>();
    return {
        _store: store,
        get: async (key) => store.get(key) ?? null,
        set: async (key, value) => {
            store.set(key, JSON.parse(JSON.stringify(value)));
        },
        remove: async (key) => {
            store.delete(key);
        },
    };
};

const draft: CanvasDraft = {
    version: 1,
    profileName: 'profile-a',
    page: {kind: 'table'},
    entities: [],
    preserved: {},
};

const pageA: PageIdentity = {workspaceName: 'ws-1', tabName: 'tab-1', url: 'http://test/a'};
const pageB: PageIdentity = {workspaceName: 'ws-1', tabName: 'tab-1', url: 'http://test/b'};
const stored = (value: CanvasDraft, baseArtifactRevision: string | null = 'rev-001') => ({
    draft: value,
    baseArtifactRevision,
});

const keyFor = (profileName: string | null = 'profile-a') => composeKey({
    workspaceName: 'ws-1',
    tabName: 'tab-1',
    pageIdentity: pageA,
    profileName,
});

test('composeKey embeds workspace, tab, url, profile', () => {
    const key = keyFor();
    assert.match(key, /ws-1/);
    assert.match(key, /tab-1/);
    assert.match(key, /http:\/\/test\/a/);
    assert.match(key, /profile-a/);
});

test('composeKey uses __none__ sentinel when profileName is null', () => {
    assert.match(keyFor(null), /__none__/);
});

test('saveDraft then loadDraft returns draft plus its original artifact revision', async () => {
    const store = createSessionStore(createMemoryStorage());
    const key = keyFor();
    await store.saveDraft(key, draft, pageA, 'rev-001');
    assert.deepEqual(await store.loadDraft(key, pageA), stored(draft));
});

test('chrome session adapter persists revision-bound drafts through the extension storage area', async () => {
    const values = new Map<string, unknown>();
    const storage = createChromeSessionStorage({
        get: async (key) => ({[key]: values.get(key)}),
        set: async (items) => {
            for (const [key, value] of Object.entries(items)) {values.set(key, value);}
        },
        remove: async (key) => {values.delete(key);},
    });
    const store = createSessionStore(storage);
    const key = keyFor();
    await store.saveDraft(key, draft, pageA, 'rev-001');
    assert.deepEqual(await store.loadDraft(key, pageA), stored(draft));
    await store.clearDraft(key);
    assert.equal(await store.loadDraft(key, pageA), null);
});

test('runtime session adapter proxies get/set/remove through the service worker message bridge', async () => {
    const values = new Map<string, unknown>();
    const messages: Record<string, unknown>[] = [];
    const storage = createRuntimeSessionStorage(async (message) => {
        messages.push(message);
        const key = String(message.key || '');
        if (message.operation === 'get') {return {ok: true, value: values.get(key) ?? null};}
        if (message.operation === 'set') {
            values.set(key, message.value);
            return {ok: true};
        }
        if (message.operation === 'remove') {
            values.delete(key);
            return {ok: true};
        }
        return {ok: false, error: 'unsupported'};
    });
    const store = createSessionStore(storage);
    const key = keyFor();
    await store.saveDraft(key, draft, pageA, 'rev-001');
    assert.deepEqual(await store.loadDraft(key, pageA), stored(draft));
    await store.clearDraft(key);
    assert.equal(await store.loadDraft(key, pageA), null);
    assert.deepEqual(messages.map((message) => message.operation), ['set', 'get', 'remove', 'get']);
});

test('loadDraft returns null when page identity mismatches', async () => {
    const store = createSessionStore(createMemoryStorage());
    const key = keyFor();
    await store.saveDraft(key, draft, pageA, 'rev-001');
    assert.equal(await store.loadDraft(key, pageB), null);
});

test('loadDraft returns null when nothing stored', async () => {
    const store = createSessionStore(createMemoryStorage());
    assert.equal(await store.loadDraft(keyFor(), pageA), null);
});

test('clearDraft removes the stored entry', async () => {
    const store = createSessionStore(createMemoryStorage());
    const key = keyFor();
    await store.saveDraft(key, draft, pageA, 'rev-001');
    await store.clearDraft(key);
    assert.equal(await store.loadDraft(key, pageA), null);
});

test('loadDraft returns null when stored value is malformed', async () => {
    const storage = createMemoryStorage();
    storage._store.set('bad-key', {notAnEntry: true});
    const store = createSessionStore(storage);
    assert.equal(await store.loadDraft('bad-key', pageA), null);
});

test('loadDraft rejects legacy unversioned drafts because their CAS base is unknowable', async () => {
    const storage = createMemoryStorage();
    storage._store.set('legacy-key', {pageIdentity: pageA, draft, savedAt: Date.now()});
    const store = createSessionStore(storage);
    assert.equal(await store.loadDraft('legacy-key', pageA), null);
});

test('clearDraft is ordered after an already-started save so stale async writes cannot resurrect a draft', async () => {
    let releaseSet: (() => void) | undefined;
    const values = new Map<string, unknown>();
    const storage: SessionStorageLike = {
        get: async (key) => values.get(key) ?? null,
        set: async (key, value) => {
            await new Promise<void>((resolve) => {releaseSet = resolve;});
            values.set(key, value);
        },
        remove: async (key) => {values.delete(key);},
    };
    const store = createSessionStore(storage);
    const key = keyFor();
    const saving = store.saveDraft(key, draft, pageA, 'rev-001');
    await Promise.resolve();
    const clearing = store.clearDraft(key);
    releaseSet?.();
    await Promise.all([saving, clearing]);
    assert.equal(await store.loadDraft(key, pageA), null);
});

test('saveDraft isolates drafts and base revisions by key', async () => {
    const store = createSessionStore(createMemoryStorage());
    const keyA = keyFor('profile-a');
    const keyB = keyFor('profile-b');
    await store.saveDraft(keyA, draft, pageA, 'rev-a');
    const draftB: CanvasDraft = {...draft, profileName: 'profile-b'};
    await store.saveDraft(keyB, draftB, pageA, 'rev-b');
    assert.deepEqual(await store.loadDraft(keyA, pageA), stored(draft, 'rev-a'));
    assert.deepEqual(await store.loadDraft(keyB, pageA), stored(draftB, 'rev-b'));
});
