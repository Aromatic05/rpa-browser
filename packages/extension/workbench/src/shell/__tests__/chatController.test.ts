import assert from 'node:assert/strict';
import test from 'node:test';

import {createWorkbenchChatController} from '../chatController.js';
import type {WorkbenchChatDocument, WorkbenchDocumentService} from '../workbenchDocuments.js';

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

const chatDocument = (chatId: string, title = chatId): WorkbenchChatDocument => ({
    chatId,
    title,
    lastSeq: 1,
    blocks: [],
});

const serviceOf = (overrides: Partial<WorkbenchDocumentService>): WorkbenchDocumentService =>
    overrides as WorkbenchDocumentService;

test('Chat controller owns selection and load generations through public requests', async () => {
    const first = deferred<WorkbenchChatDocument>();
    const second = deferred<WorkbenchChatDocument>();
    let calls = 0;
    const chat = createWorkbenchChatController(serviceOf({
        getChat: async () => await (++calls === 1 ? first.promise : second.promise),
    }));
    const selection = chat.select('chat-a');
    const firstRequest = chat.requestFull('chat-a');
    const secondRequest = chat.requestFull('chat-a');

    second.resolve(chatDocument('chat-a', 'newer'));
    assert.equal((await secondRequest).status, 'chat');
    first.resolve(chatDocument('chat-a', 'older'));
    assert.equal((await firstRequest).status, 'stale', 'older same-chat response is retired by the newer request');
    assert.equal(chat.ownsSelection(selection), true);

    const selected = chat.select('chat-b');
    assert.equal(chat.ownsSelection(selection), false, 'later selection retires the old intent');
    assert.equal(chat.ownsSelection(selected), true);
});

test('Chat controller scopes mutation pending/errors and keeps independent create intents', async () => {
    const createA = deferred<WorkbenchChatDocument>();
    const createB = deferred<WorkbenchChatDocument>();
    let createCalls = 0;
    const chat = createWorkbenchChatController(serviceOf({
        createChat: async () => await (++createCalls === 1 ? createA.promise : createB.promise),
        renameChat: async () => {throw new Error('rename failed');},
    }));
    chat.select('chat-a');

    const rename = chat.rename('chat-a', 'Renamed', () => undefined);
    const firstCreate = chat.create('1', () => undefined);
    const secondCreate = chat.create('2', () => undefined);
    assert.ok(rename);
    assert.ok(firstCreate);
    assert.ok(secondCreate);
    assert.equal(chat.mutationPending('rename'), true);
    assert.equal(chat.mutationPending('create'), true);

    await rename;
    assert.deepEqual(chat.mutationErrors(), ['rename failed']);
    chat.select('chat-b');
    assert.deepEqual(chat.mutationErrors(), [], 'Chat A errors never leak into Chat B');
    assert.equal(chat.mutationPending('create'), true, 'creation intents remain workspace-level');

    createA.resolve(chatDocument('new-a'));
    createB.resolve(chatDocument('new-b'));
    await Promise.all([firstCreate, secondCreate]);
    assert.equal(chat.mutationPending('create'), false);
});

test('Chat mutation stays pending until its cross-owner success callback completes', async () => {
    const callback = deferred<undefined>();
    const chat = createWorkbenchChatController(serviceOf({
        renameChat: async () => chatDocument('chat-a', 'Renamed'),
    }));
    chat.select('chat-a');
    const request = chat.rename('chat-a', 'Renamed', async () => {await callback.promise;});
    assert.ok(request);
    assert.equal(chat.mutationPending('rename'), true);
    await new Promise<void>((resolve) => {setImmediate(resolve);});
    assert.equal(chat.mutationPending('rename'), true, 'pending covers shell coordination after backend completion');
    callback.resolve(undefined);
    await request;
    assert.equal(chat.mutationPending('rename'), false);
});

test('Chat controller clears control pending only from authoritative turn state', async () => {
    const pause = deferred<ReturnType<WorkbenchDocumentService['pauseChatTurn']> extends Promise<infer T> ? T : never>();
    const chat = createWorkbenchChatController(serviceOf({
        pauseChatTurn: async () => await pause.promise,
    }));
    chat.select('chat-a');
    const request = chat.pause({chatId: 'chat-a', sessionId: 'session-a', state: 'running', resumable: true});
    assert.ok(request);
    assert.equal(chat.currentControlOperation(), 'pausing');
    assert.equal(chat.confirmControl([{chatId: 'chat-a', sessionId: 'session-a', state: 'running', resumable: true}]), false);
    assert.equal(chat.currentControlOperation(), 'pausing');
    assert.equal(chat.confirmControl([{chatId: 'chat-a', sessionId: 'session-a', state: 'paused', resumable: true}]), true);
    assert.equal(chat.currentControlOperation(), null);
    pause.resolve(null);
    assert.equal(await request, true);
});

test('Chat controller owns append/amend request errors and busy state per composer scope', async () => {
    const amend = deferred<ReturnType<WorkbenchDocumentService['amendChatTurn']> extends Promise<infer T> ? T : never>();
    const chat = createWorkbenchChatController(serviceOf({
        appendUserMessage: async () => {throw new Error('offline');},
        amendChatTurn: async () => await amend.promise,
    }));
    const scope = 'chat-a:agent';

    assert.equal(await chat.append('chat-a', 'hello', [], scope), null);
    assert.equal(chat.sendError(scope), 'The message could not be sent.');

    const request = chat.amend('chat-a', 'more', scope);
    assert.ok(request);
    assert.equal(chat.amendBusy(scope), true);
    assert.equal(chat.amend('chat-a', 'duplicate', scope), null, 'duplicate amend is suppressed while the scope is busy');
    amend.resolve({ok: false, reason: 'not_running'});
    assert.equal(await request, null);
    assert.equal(chat.amendBusy(scope), false);
    assert.equal(chat.amendError(scope), 'Additional instructions are available only while the Agent is running.');
});

test('Chat controller retires mutation, request and scroll backing state for an archived Chat', async () => {
    const load = deferred<WorkbenchChatDocument>();
    const rename = deferred<WorkbenchChatDocument>();
    const chat = createWorkbenchChatController(serviceOf({
        getChat: async () => await load.promise,
        renameChat: async () => await rename.promise,
    }));
    chat.select('chat-a');
    const renameRequest = chat.rename('chat-a', 'Renamed', () => undefined);
    const loadRequest = chat.requestFull('chat-a');
    chat.setSendError('chat-a:agent', 'send failed');
    chat.scrollSlot('chat-a').scrollTop = 120;
    chat.retireChat('chat-a');

    assert.equal(chat.mutationPending('rename'), false);
    assert.equal(chat.sendError('chat-a:agent'), null);
    assert.equal(chat.scrollSlot('chat-a').scrollTop, 0, 'reopened Chat gets a fresh scroll slot');
    load.resolve(chatDocument('chat-a'));
    assert.equal((await loadRequest).status, 'stale', 'retiring a Chat invalidates its in-flight load');
    rename.resolve(chatDocument('chat-a', 'Renamed'));
    await renameRequest;
});
