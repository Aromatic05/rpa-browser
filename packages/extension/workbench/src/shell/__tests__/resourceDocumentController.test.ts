import assert from 'node:assert/strict';
import test from 'node:test';

import {createResourceDocumentController} from '../resourceDocumentController.js';
import type {
    WorkbenchDocumentService,
    WorkbenchResourceDocument,
    WorkbenchResourceSaveResult,
} from '../workbenchDocuments.js';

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

const resource = (
    source: string,
    revision = 'rev-1',
    name = 'demo',
): WorkbenchResourceDocument => ({
    documentId: `procedure:${name}`,
    kind: 'procedure',
    name,
    title: name,
    persistedRevision: revision,
    edit: {kind: 'dsl_source'},
    draftSource: source,
    inputs: [],
    outputs: [],
    dirty: false,
    diagnostics: [],
    saveConflict: null,
});

const serviceOf = (overrides: Partial<WorkbenchDocumentService>): WorkbenchDocumentService =>
    overrides as WorkbenchDocumentService;

const openController = async (
    service: WorkbenchDocumentService,
    source = 'source A',
) => {
    const controller = createResourceDocumentController(service);
    const id = 'resource:procedure:demo';
    const request = controller.open(id, 'procedure', 'demo');
    assert.ok(request);
    assert.equal((await request).status, 'applied');
    assert.equal(controller.get(id)?.status, 'ready');
    return {controller, id, source};
};

test('Resource validation never overwrites a newer draft and releases busy state', async () => {
    const validation = deferred<WorkbenchResourceDocument>();
    const initial = resource('source A');
    const {controller, id} = await openController(serviceOf({
        openResource: async () => initial,
        updateResourceDraft: async (_documentId, source) => resource(source),
        validateResource: async () => await validation.promise,
    }));

    const request = controller.validate(id, 'source A', true);
    assert.ok(request);
    const validating = controller.get(id);
    assert.equal(validating?.status === 'ready' ? validating.busy : null, 'validating');
    controller.editSource(id, 'source B');
    validation.resolve({...resource('source A'), diagnostics: [{code: 'OLD', message: 'old validation'}]});
    await request;

    const latest = controller.get(id);
    assert.equal(latest?.status, 'ready');
    if (latest?.status !== 'ready') {return;}
    assert.equal(latest.document.draftSource, 'source B');
    assert.deepEqual(latest.document.diagnostics, []);
    assert.equal(latest.busy, null);
});

test('Resource save preserves edits made while saving and advances only persisted identity', async () => {
    const save = deferred<WorkbenchResourceSaveResult>();
    const {controller, id} = await openController(serviceOf({
        openResource: async () => resource('source A'),
        updateResourceDraft: async (_documentId, source) => resource(source),
        saveResource: async () => await save.promise,
    }));

    const request = controller.save(id, 'source A', true);
    assert.ok(request);
    controller.editSource(id, 'source B');
    save.resolve({ok: true, document: resource('source A', 'rev-2')});
    await request;

    const latest = controller.get(id);
    assert.equal(latest?.status, 'ready');
    if (latest?.status !== 'ready') {return;}
    assert.equal(latest.document.draftSource, 'source B');
    assert.equal(latest.document.dirty, true);
    assert.equal(latest.savedSource, 'source A');
    assert.equal(latest.document.persistedRevision, 'rev-2');
    assert.equal(latest.busy, null);
});

test('Resource close with a concurrent edit reopens and reattaches the newer draft', async () => {
    const close = deferred<Readonly<{ok: true}>>();
    let openCalls = 0;
    const reattachedSources: string[] = [];
    const controller = createResourceDocumentController(serviceOf({
        openResource: async () => {
            openCalls += 1;
            return resource('source A', openCalls === 1 ? 'rev-1' : 'rev-2');
        },
        closeResource: async () => await close.promise,
        updateResourceDraft: async (_documentId, source) => {
            reattachedSources.push(source);
            return {...resource(source, 'rev-2'), dirty: true};
        },
    }));
    const id = 'resource:procedure:demo';
    const opened = controller.open(id, 'procedure', 'demo');
    assert.ok(opened);
    await opened;

    const request = controller.close(id, false, 'procedure', 'demo', () => true);
    assert.ok(request);
    controller.editSource(id, 'source B');
    close.resolve({ok: true});
    const outcome = await request;

    assert.equal(outcome.status, 'reattached');
    assert.equal(openCalls, 2);
    assert.deepEqual(reattachedSources, ['source B']);
    const latest = controller.get(id);
    assert.equal(latest?.status, 'ready');
    if (latest?.status !== 'ready') {return;}
    assert.equal(latest.document.draftSource, 'source B');
    assert.equal(controller.isClosing(id), false);
});
