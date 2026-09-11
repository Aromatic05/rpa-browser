import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createScriptDocumentController,
} from '../scriptDocumentController.js';
import type {
    ProgramDocumentService,
    ProgramDocumentState,
} from '../programDocument.js';

type Deferred<T> = Readonly<{
    promise: Promise<T>;
    resolve(value: T): void;
    reject(error: unknown): void;
}>;

const deferred = <T>(): Deferred<T> => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return {promise, resolve, reject};
};

const document = (
    source: string,
    automationName?: string,
    revision?: string,
): ProgramDocumentState => ({
    ...(automationName === undefined ? {} : {automationName}),
    source,
    savedSource: source,
    ...(revision === undefined ? {} : {revision}),
    analysis: null,
});

const serviceOf = (overrides: Partial<ProgramDocumentService>): ProgramDocumentService => ({
    available: true,
    openProgram: async () => document(''),
    createDraft: () => document(''),
    loadDraft: async () => document(''),
    updateDraft: async (source) => document(source),
    discardDraft: async () => document(''),
    validateProgram: async () => ({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
    saveProgram: async (current, name) => ({
        ...current,
        ...(name === undefined ? {} : {automationName: name}),
        savedSource: current.source,
        revision: 'saved',
    }),
    ...overrides,
});

test('Script controller never lets late draft hydration overwrite typed source', async () => {
    const hydration = deferred<ProgramDocumentState>();
    const controller = createScriptDocumentController(serviceOf({
        loadDraft: async () => await hydration.promise,
    }));

    const request = controller.initializeDraft();
    assert.ok(request);
    const epoch = controller.documentEpoch();
    controller.applySource('typed now', true);
    hydration.resolve(document('stored old draft'));

    assert.equal((await request).status, 'stale');
    assert.equal(controller.document()?.source, 'typed now');
    assert.equal(controller.documentEpoch(), epoch, 'typing and hydration do not replace the editor model');
});

test('Script save merges persisted identity without overwriting edits made while saving', async () => {
    const save = deferred<ProgramDocumentState>();
    const controller = createScriptDocumentController(serviceOf({
        saveProgram: async () => await save.promise,
    }));
    controller.createLocalDraft();
    controller.applySource('source A');
    const epoch = controller.documentEpoch();

    const request = controller.save('demo');
    assert.ok(request);
    controller.applySource('source B');
    save.resolve(document('source A', 'demo', 'rev-2'));

    assert.equal((await request).status, 'applied');
    assert.equal(controller.document()?.source, 'source B');
    assert.equal(controller.document()?.savedSource, 'source A');
    assert.equal(controller.document()?.automationName, 'demo');
    assert.equal(controller.document()?.revision, 'rev-2');
    assert.equal(controller.documentEpoch(), epoch, 'Save never replaces the persistent editor model');
});

test('Script discard cannot erase an edit made while discard is pending and always releases busy state', async () => {
    const discard = deferred<ProgramDocumentState>();
    const controller = createScriptDocumentController(serviceOf({
        discardDraft: async () => await discard.promise,
    }));
    controller.createLocalDraft();
    controller.applySource('before discard');

    const request = controller.discard();
    assert.ok(request);
    assert.equal(controller.busy(), 'reloading');
    controller.applySource('edited while pending');
    discard.resolve(document(''));

    assert.equal((await request).status, 'stale');
    assert.equal(controller.document()?.source, 'edited while pending');
    assert.equal(controller.busy(), null);
});

test('Script validation coalesces the same source request so Run can await an in-flight analysis', async () => {
    const validation = deferred<Awaited<ReturnType<ProgramDocumentService['validateProgram']>>>();
    const controller = createScriptDocumentController(serviceOf({
        validateProgram: async () => await validation.promise,
    }));
    controller.createLocalDraft();
    controller.applySource('output ok = input.value');

    const first = controller.validate();
    const second = controller.validate();
    assert.ok(first);
    assert.equal(second, first, 'same-source validation shares one authoritative request');
    validation.resolve({sourceHash: 'sha256:coalesced', executable: true, diagnostics: []});

    assert.equal((await first).status, 'applied');
    assert.equal(controller.document()?.analysis?.sourceHash, 'sha256:coalesced');
    assert.equal(controller.busy(), null);
});

