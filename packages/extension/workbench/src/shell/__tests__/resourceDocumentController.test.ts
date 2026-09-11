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

const openTwoResources = async (
    service: WorkbenchDocumentService,
): Promise<Readonly<{
    controller: ReturnType<typeof createResourceDocumentController>;
    sourceId: string;
    dependentId: string;
}>> => {
    const controller = createResourceDocumentController(service);
    const sourceId = 'resource:procedure:source';
    const dependentId = 'resource:procedure:dependent';
    const source = controller.open(sourceId, 'procedure', 'source');
    const dependent = controller.open(dependentId, 'procedure', 'dependent');
    assert.ok(source);
    assert.ok(dependent);
    assert.equal((await source).status, 'applied');
    assert.equal((await dependent).status, 'applied');
    return {controller, sourceId, dependentId};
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
    assert.ok(latest);
    assert.equal(latest.status, 'ready');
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
    assert.ok(latest);
    assert.equal(latest.status, 'ready');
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
    assert.ok(latest);
    assert.equal(latest.status, 'ready');
    assert.equal(latest.document.draftSource, 'source B');
    assert.equal(controller.isClosing(id), false);
});

test('Resource rename applies a clean dependent refactor change to the already-open editor state', async () => {
    const source = resource('output source = true', 'rev-source-1', 'source');
    const dependent = resource('use checkpoint "source"', 'rev-dependent-1', 'dependent');
    const rewritten = resource('use checkpoint "procedure-renamed"', 'rev-dependent-2', 'dependent');
    const renamed = {...source, name: 'procedure-renamed', title: 'Renamed', persistedRevision: 'rev-source-2'};
    const {controller, sourceId, dependentId} = await openTwoResources(serviceOf({
        openResource: async (_kind, name) => name === 'source' ? source : dependent,
        renameResource: async () => ({
            ok: true,
            document: renamed,
            referencesChanged: 1,
            artifactsChanged: 2,
            changes: [
                {change: 'updated', document: renamed},
                {change: 'updated', document: rewritten},
            ],
        }),
    }));

    const request = controller.rename(sourceId, 'Renamed');
    assert.ok(request);
    assert.equal((await request).status, 'renamed');

    const latest = controller.get(dependentId);
    assert.equal(latest?.status, 'ready');
    if (latest?.status !== 'ready') {throw new Error('expected ready dependent');}
    assert.equal(latest.document.draftSource, 'use checkpoint "procedure-renamed"');
    assert.equal(latest.document.persistedRevision, 'rev-dependent-2');
    assert.equal(latest.document.dirty, false);
    assert.equal(latest.document.saveConflict, null);
});

test('Resource rename keeps a dirty dependent draft and projects the backend external refactor as an explicit conflict', async () => {
    const source = resource('output source = true', 'rev-source-1', 'source');
    const dependent = resource('use checkpoint "source"', 'rev-dependent-1', 'dependent');
    const renamed = {...source, name: 'procedure-renamed', title: 'Renamed', persistedRevision: 'rev-source-2'};
    const service = serviceOf({
        openResource: async (_kind, name) => name === 'source' ? source : dependent,
        updateResourceDraft: async (_documentId, nextSource) => ({...dependent, draftSource: nextSource, dirty: true}),
        renameResource: async () => ({
            ok: true,
            document: renamed,
            referencesChanged: 1,
            artifactsChanged: 2,
            changes: [
                {change: 'updated', document: renamed},
                {
                    change: 'external_change',
                    documentId: dependent.documentId,
                    resourceKind: 'procedure',
                    name: dependent.name,
                    previousRevision: 'rev-dependent-1',
                    currentRevision: 'rev-dependent-2',
                },
            ],
        }),
    });
    const {controller, sourceId, dependentId} = await openTwoResources(service);
    controller.editSource(dependentId, 'use checkpoint "source"\noutput local = true');

    const request = controller.rename(sourceId, 'Renamed');
    assert.ok(request);
    await request;

    const latest = controller.get(dependentId);
    assert.equal(latest?.status, 'ready');
    if (latest?.status !== 'ready') {throw new Error('expected ready dependent');}
    assert.equal(latest.document.draftSource, 'use checkpoint "source"\noutput local = true');
    assert.deepEqual(latest.document.saveConflict, {
        expectedRevision: 'rev-dependent-1',
        actualRevision: 'rev-dependent-2',
    });
    assert.match(latest.error ?? '', /another open resource was renamed/u);
});

test('Resource rename never overwrites a dependent edit that began while the refactor request was pending', async () => {
    const source = resource('output source = true', 'rev-source-1', 'source');
    const dependent = resource('use checkpoint "source"', 'rev-dependent-1', 'dependent');
    const rewritten = resource('use checkpoint "procedure-renamed"', 'rev-dependent-2', 'dependent');
    const renamed = {...source, name: 'procedure-renamed', title: 'Renamed', persistedRevision: 'rev-source-2'};
    const rename = deferred<Awaited<ReturnType<WorkbenchDocumentService['renameResource']>>>();
    const {controller, sourceId, dependentId} = await openTwoResources(serviceOf({
        openResource: async (_kind, name) => name === 'source' ? source : dependent,
        updateResourceDraft: async (_documentId, nextSource) => ({...dependent, draftSource: nextSource, dirty: true}),
        renameResource: async () => await rename.promise,
    }));

    const request = controller.rename(sourceId, 'Renamed');
    assert.ok(request);
    controller.editSource(dependentId, 'use checkpoint "source"\noutput local = true');
    rename.resolve({
        ok: true,
        document: renamed,
        referencesChanged: 1,
        artifactsChanged: 2,
        changes: [
            {change: 'updated', document: renamed},
            {change: 'updated', document: rewritten},
        ],
    });
    await request;

    const latest = controller.get(dependentId);
    assert.equal(latest?.status, 'ready');
    if (latest?.status !== 'ready') {throw new Error('expected ready dependent');}
    assert.equal(latest.document.draftSource, 'use checkpoint "source"\noutput local = true');
    assert.equal(latest.document.dirty, true);
    assert.deepEqual(latest.document.saveConflict, {
        expectedRevision: 'rev-dependent-1',
        actualRevision: 'rev-dependent-2',
    });
    assert.match(latest.error ?? '', /another open resource was renamed/u);
});
