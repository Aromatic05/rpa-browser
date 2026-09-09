import assert from 'node:assert/strict';
import test from 'node:test';

import {
    EMPTY_WORKBENCH_PRESENTATION,
    createWorkbenchPresentationController,
    createWorkbenchPresentationStore,
    normalizeWorkbenchPresentation,
} from '../presentation.js';

const deferred = <T>() => {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {resolve = res; reject = rej;});
    return {promise, resolve, reject};
};

test('presentation normalization migrates legacy tab preferences and validates durable UI state', () => {
    assert.deepEqual(normalizeWorkbenchPresentation({
        order: ['script', 'chat', 'run:old'],
        pinned: ['run:old'],
        activeChatId: 'chat-b',
    }), {
        ...EMPTY_WORKBENCH_PRESENTATION,
        tabs: {
            order: ['script', 'chat', 'run:old'],
            pinned: ['run:old'],
            activeChatId: 'chat-b',
        },
    });

    assert.deepEqual(normalizeWorkbenchPresentation({
        tabs: {order: ['chat', 'script'], pinned: [], activeChatId: 'chat-b'},
        width: 700,
        activeDocumentId: 'script',
        composerMode: 'build',
        drafts: {'chat-b:build': 'keep this draft'},
    }), {
        tabs: {order: ['chat', 'script'], pinned: [], activeChatId: 'chat-b'},
        width: 700,
        activeDocumentId: 'script',
        composerMode: 'build',
        drafts: {'chat-b:build': 'keep this draft'},
        attachmentDrafts: {},
    });

    assert.equal(normalizeWorkbenchPresentation({width: 9}).width, 360);
    assert.equal(normalizeWorkbenchPresentation({width: 9_999}).width, 820);
    assert.equal(normalizeWorkbenchPresentation({composerMode: 'invalid'}).composerMode, 'agent');
});

test('presentation retains only staged attachment references and never attachment bodies', () => {
    const normalized = normalizeWorkbenchPresentation({
        attachmentDrafts: {
            'chat-b:agent': [{
                stageId: 'stage-1',
                attachmentId: 'attachment-1',
                name: 'diagram.png',
                kind: 'image',
                mediaType: 'image/png',
                size: 4096,
                data: 'BASE64_BODY_MUST_NOT_PERSIST',
                text: 'TEXT_BODY_MUST_NOT_PERSIST',
            }],
        },
    }) as unknown as {attachmentDrafts?: Record<string, readonly Record<string, unknown>[]>};

    assert.deepEqual(normalized.attachmentDrafts?.['chat-b:agent'], [{
        stageId: 'stage-1',
        attachmentId: 'attachment-1',
        name: 'diagram.png',
        kind: 'image',
        mediaType: 'image/png',
        size: 4096,
    }]);
    assert.equal(JSON.stringify(normalized).includes('BASE64_BODY_MUST_NOT_PERSIST'), false);
    assert.equal(JSON.stringify(normalized).includes('TEXT_BODY_MUST_NOT_PERSIST'), false);
});

test('presentation writes are serialized and coalesce queued state to the last intent', async () => {
    const firstWrite = deferred<undefined>();
    const writes: number[] = [];
    const store = createWorkbenchPresentationStore({
        read: async () => null,
        write: async (value) => {
            writes.push(value.width);
            if (writes.length === 1) {await firstWrite.promise;}
        },
    });

    const first = store.write({...EMPTY_WORKBENCH_PRESENTATION, width: 400});
    const second = store.write({...EMPTY_WORKBENCH_PRESENTATION, width: 500});
    const third = store.write({...EMPTY_WORKBENCH_PRESENTATION, width: 600});
    await new Promise<void>((resolve) => {setImmediate(resolve);});
    assert.deepEqual(writes, [400], 'only the first physical write may start while it is unresolved');

    firstWrite.resolve(undefined);
    await Promise.all([first, second, third]);
    assert.deepEqual(writes, [400, 600], 'queued intermediate presentation state is coalesced');
});

test('presentation controller replays pre-hydration intent over stored state', async () => {
    const read = deferred<typeof EMPTY_WORKBENCH_PRESENTATION>();
    const writes: number[] = [];
    const controller = createWorkbenchPresentationController({
        read: async () => await read.promise,
        write: async (preferences) => {writes.push(preferences.width);},
    });

    const loading = controller.load();
    controller.mutate((preferences) => ({...preferences, width: 640}));
    read.resolve({...EMPTY_WORKBENCH_PRESENTATION, width: 410});
    const result = await loading;
    await new Promise<void>((resolve) => {setImmediate(resolve);});

    assert.equal(result.hydrated, true);
    assert.equal(controller.current().width, 640, 'local intent after mount wins over stale stored width');
    assert.deepEqual(writes, [640], 'replayed local intent is written back after hydration');
});

test('presentation controller preserves visible local intent when hydration fails', async () => {
    const writes: number[] = [];
    const controller = createWorkbenchPresentationController({
        read: async () => {throw new Error('storage unavailable');},
        write: async (preferences) => {writes.push(preferences.width);},
    });
    controller.mutate((preferences) => ({...preferences, width: 610}));

    const result = await controller.load();
    await new Promise<void>((resolve) => {setImmediate(resolve);});

    assert.equal(result.hydrated, false);
    assert.equal(controller.current().width, 610);
    assert.deepEqual(writes, [610], 'failed hydration never overwrites the already-visible local intent');
});
