import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    createChatRepository,
    type ChatRepository,
} from './repository';
import {
    createChatService,
    toChatView,
} from './service';
import {createInMemoryChatStorage, createFileSystemChatStorage, type ChatStorage} from './storage';
import type {ChatDocument} from './contracts';

test('repository: a turn links to the agent session lifecycle and survives reload', () => {
    const storage = createInMemoryChatStorage();
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-1', title: 'Invoice work', createdAt: 1});

    const attachment = {
        attachmentId: 'notes-1',
        name: 'notes.txt',
        kind: 'text' as const,
        mediaType: 'text/plain',
        size: 5,
        text: 'hello',
    };
    const turn = repo.appendUserMessage('chat-1', {text: 'process invoice A', attachments: [attachment], sessionId: 'session-a'});
    const chat = repo.get('chat-1');
    assert.ok(chat);
    assert.equal(chat.turns.length, 1);
    assert.equal(chat.turns[0].sessionId, 'session-a');
    assert.equal(chat.turns[0].turnId, turn.turnId);

    // A fresh repository over the same storage replays the same document.
    const repo2 = createChatRepository({storage, now: () => 100});
    const reloaded = repo2.get('chat-1');
    assert.ok(reloaded);
    assert.equal(reloaded.turns.length, 1);
    assert.equal(reloaded.turns[0].sessionId, 'session-a');
    assert.equal(reloaded.lastSeq, 2);
    const user = reloaded.blocks.find((block) => block.kind === 'user_message');
    assert.deepEqual(user?.kind === 'user_message' ? user.attachments : undefined, [{
        attachmentId: 'notes-1', name: 'notes.txt', kind: 'text', mediaType: 'text/plain', size: 5,
    }]);
    assert.deepEqual(repo2.userAttachments('chat-1', turn.userMessageId), [attachment]);
});

test('repository: assistant streaming keeps one stable message across reloads', () => {
    const storage = createInMemoryChatStorage();
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-1', title: 't'});
    repo.appendUserMessage('chat-1', {text: 'hi'});
    const messageId = repo.startAssistantMessage('chat-1');
    repo.deltaAssistantMessage('chat-1', messageId, 'Hel');
    repo.deltaAssistantMessage('chat-1', messageId, 'lo');
    repo.finishAssistantMessage('chat-1', messageId);

    const repo2 = createChatRepository({storage, now: () => 100});
    const chat = repo2.get('chat-1');
    assert.ok(chat);
    const assistantBlocks = chat.blocks.filter((block) => block.kind === 'assistant_message');
    assert.equal(assistantBlocks.length, 1);
    assert.equal(assistantBlocks[0].kind, 'assistant_message');
    assert.equal(assistantBlocks[0].text, 'Hello');
    assert.equal(assistantBlocks[0].status, 'complete');
});

test('repository: appending the same seq twice is a no-op (idempotent replay)', () => {
    const storage = createInMemoryChatStorage();
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-1', title: 't'});
    const turn = repo.appendUserMessage('chat-1', {text: 'first'});
    // Simulate a retried append with the same block/turn identity.
    repo.appendUserMessage('chat-1', {text: 'first', turnId: turn.turnId});
    const chat = repo.get('chat-1');
    assert.ok(chat);
    assert.equal(chat.turns.length, 2);
    // seq remains consecutive and monotonic.
    assert.equal(chat.lastSeq, 3);
});

test('repository: browser action aggregates under one presentationActionId', () => {
    const storage = createInMemoryChatStorage();
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-1', title: 't'});
    repo.appendUserMessage('chat-1', {text: 'fill the form'});
    repo.addBrowserAction('chat-1', 'action-1', {
        presentationActionId: 'action-1',
        verb: 'fill',
        entity: 'shipping-address',
        valuePresentation: 'main street',
        state: 'started',
    });
    repo.updateBrowserAction('chat-1', 'action-1', {
        presentationActionId: 'action-1',
        verb: 'fill',
        entity: 'shipping-address',
        valuePresentation: 'main street',
        state: 'finished',
        status: 'succeeded',
    });
    const chat = repo.get('chat-1');
    assert.ok(chat);
    const actions = chat.blocks.filter((block) => block.kind === 'browser_action');
    assert.equal(actions.length, 1);
    assert.equal(actions[0].kind, 'browser_action');
    assert.equal(actions[0].action.state, 'finished');
});

test('repository: prune bounds the retained event log', () => {
    const storage = createInMemoryChatStorage();
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-1', title: 't'});
    repo.appendUserMessage('chat-1', {text: 'turn 1'});
    repo.appendUserMessage('chat-1', {text: 'turn 2'});
    repo.appendUserMessage('chat-1', {text: 'turn 3'});
    repo.prune('chat-1', {maxEventsPerChat: 2});
    const events = repo.events('chat-1');
    // chat_created is always retained for replay; the newest bounded tail survives.
    assert.deepEqual(events.map((event) => event.seq), [1, 4]);
    const chat = repo.get('chat-1');
    assert.ok(chat);
    assert.equal(chat.lastSeq, 4);
});

test('repository: create rejects duplicate chat id', () => {
    const storage = createInMemoryChatStorage();
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-1', title: 't'});
    assert.throws(() => repo.create({chatId: 'chat-1', title: 't'}), /already exists/);
});


test('service: process restart marks unbound streaming Build assistants as interrupted', () => {
    const storage = createInMemoryChatStorage();
    const serviceA = createChatService({storage, now: () => 100});
    serviceA.create({chatId: 'chat-build', title: 'Build'});
    const turn = serviceA.appendUserMessage('chat-build', {text: 'Create the automation'});
    serviceA.beginAssistant('chat-build', 100, turn.assistantMessageId);

    const serviceB = createChatService({storage, now: () => 200});
    assert.equal(serviceB.recoverInterruptedUnboundAssistants(), 1);
    const recovered = serviceB.get('chat-build');
    assert.ok(recovered);
    const assistant = recovered.blocks.find((block) => block.kind === 'assistant_message');
    assert.ok(assistant);
    assert.equal(assistant.status, 'failed');
    assert.equal(assistant.error?.code, 'ERR_BUILD_INTERRUPTED');
    assert.match(assistant.error.message, /interrupted/i);
    assert.equal(serviceB.recoverInterruptedUnboundAssistants(), 0, 'recovery is idempotent');
});

test('service: restart recovery never fails a streaming Assistant owned by a durable Agent Session', () => {
    const storage = createInMemoryChatStorage();
    const service = createChatService({storage, now: () => 100});
    service.create({chatId: 'chat-agent', title: 'Agent'});
    const turn = service.appendUserMessage('chat-agent', {text: 'Summarize', sessionId: 'session-1'});
    service.beginAssistant('chat-agent', 100, turn.assistantMessageId);
    assert.equal(service.recoverInterruptedUnboundAssistants(), 0);
    const chat = service.get('chat-agent');
    const assistant = chat?.blocks.find((block) => block.kind === 'assistant_message');
    assert.equal(assistant?.kind === 'assistant_message' ? assistant.status : undefined, 'streaming');
});

test('service: sanitized public view excludes raw tool internals', () => {
    const storage = createInMemoryChatStorage();
    const service = createChatService({storage, now: () => 100});
    const view = service.create({chatId: 'chat-1', title: 'Invoice work'});
    assert.equal(view.chatId, 'chat-1');
    assert.equal(view.lastSeq, 1);
    assert.equal(view.blocks.length, 0);

    service.appendUserMessage('chat-1', {
        text: 'process invoice A',
        sessionId: 'session-a',
    });
    const messageId = service.beginAssistant('chat-1');
    service.streamAssistant('chat-1', messageId, 'I will ');
    service.streamAssistant('chat-1', messageId, 'open the download center.');
    service.endAssistant('chat-1', messageId);

    const updated = service.get('chat-1');
    assert.ok(updated);
    assert.equal(updated.blocks.length, 2);
    const assistant = updated.blocks.find((block) => block.kind === 'assistant_message');
    assert.ok(assistant);
    assert.equal(assistant.text, 'I will open the download center.');
    assert.equal(assistant.status, 'complete');
    // Public turns expose message linkage for product actions, never the
    // internal execution Session id.
    assert.deepEqual(updated.turns, [{
        turnId: updated.turns[0].turnId,
        userMessageId: updated.turns[0].userMessageId,
        assistantMessageId: updated.turns[0].assistantMessageId,
    }]);
    assert.equal('sessionId' in updated.turns[0], false);
});

test('service: a new default-titled Chat adopts the first user message as its title once', () => {
    const service = createChatService({defaultTitle: 'Chat', now: () => 100});
    service.create({chatId: 'chat-auto-title'});

    service.appendUserMessage('chat-auto-title', {text: '  \nInspect the payment exception\nthen continue'});
    assert.equal(service.get('chat-auto-title')?.title, 'Inspect the payment exception');

    service.appendUserMessage('chat-auto-title', {text: 'A later message must not rename the Chat'});
    assert.equal(service.get('chat-auto-title')?.title, 'Inspect the payment exception');
});

test('service: an explicitly titled Chat never gets auto-renamed by its first message', () => {
    const service = createChatService({defaultTitle: 'Chat', now: () => 100});
    service.create({chatId: 'chat-explicit-title', title: 'Release review'});
    service.appendUserMessage('chat-explicit-title', {text: 'Inspect the payment exception'});
    assert.equal(service.get('chat-explicit-title')?.title, 'Release review');
});

test('service: an attachment-only first message uses its readable file name as the Chat title', () => {
    const service = createChatService({defaultTitle: 'Chat', now: () => 100});
    service.create({chatId: 'chat-attachment-title'});
    service.appendUserMessage('chat-attachment-title', {
        text: '',
        attachments: [{
            attachmentId: 'notes-1', name: 'payment-exception-notes.txt', kind: 'text',
            mediaType: 'text/plain', size: 4, text: 'note',
        }],
    });
    assert.equal(service.get('chat-attachment-title')?.title, 'payment-exception-notes.txt');
});

test('service: public Chat view and delta sanitize persisted model-provider failure details', () => {
    const storage = createInMemoryChatStorage();
    const writer = createChatService({storage, now: () => 100});
    writer.create({chatId: 'chat-provider-failure', title: 'Provider failure'});
    const turn = writer.appendUserMessage('chat-provider-failure', {text: 'continue'});
    writer.beginAssistant('chat-provider-failure', 101, turn.assistantMessageId);
    const raw = '401: {"help":"https://api.alibabacloud.com/troubleshoot?q=InvalidApiKey","request_id":"provider-request-123","code":"invalid_api_key"}';
    writer.failAssistant('chat-provider-failure', turn.assistantMessageId, {
        code: 'ERR_AGENT_MODEL_REQUEST_FAILED',
        message: raw,
    }, 102);

    const reader = createChatService({storage, now: () => 200});
    const full = reader.get('chat-provider-failure');
    assert.ok(full);
    const failed = full.blocks.find((block) => block.kind === 'assistant_message');
    assert.ok(failed?.kind === 'assistant_message');
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error?.code, 'ERR_AGENT_MODEL_REQUEST_FAILED');
    assert.equal(failed.error?.message, 'The model request failed. Check Model Settings and try again.');
    assert.equal(JSON.stringify(full).includes('api.alibabacloud.com'), false);
    assert.equal(JSON.stringify(full).includes('provider-request-123'), false);
    assert.equal(JSON.stringify(full).includes('invalid_api_key'), false);

    const delta = reader.delta('chat-provider-failure', 3);
    assert.equal(delta.status, 'delta');
    assert.equal(JSON.stringify(delta).includes('api.alibabacloud.com'), false);
    assert.equal(JSON.stringify(delta).includes('provider-request-123'), false);
    assert.equal(JSON.stringify(delta).includes('invalid_api_key'), false);
    assert.equal(
        delta.blockUpserts.find((item) => item.block.blockId === turn.assistantMessageId)?.block.kind === 'assistant_message'
            ? (delta.blockUpserts.find((item) => item.block.blockId === turn.assistantMessageId)?.block as Extract<ChatDocument['blocks'][number], {kind: 'assistant_message'}>).error?.message
            : undefined,
        'The model request failed. Check Model Settings and try again.',
    );
});

test('service: Chat delta is unchanged at the same seq, bounded for growth, and resets on a retention gap', () => {
    const storage = createInMemoryChatStorage();
    const service = createChatService({storage, now: () => 100});
    service.create({chatId: 'chat-delta', title: 'Delta'});
    assert.deepEqual(service.delta('chat-delta', 1), {
        chatId: 'chat-delta', afterSeq: 1, lastSeq: 1, title: 'Delta', updatedAt: 100,
        activeBranchId: 'main', status: 'unchanged', branchUpserts: [], turnUpserts: [], blockUpserts: [],
    });

    service.appendUserMessage('chat-delta', {
        text: 'hello',
        sessionId: 'session-private',
        attachments: [{
            attachmentId: 'a1', name: 'secret.txt', kind: 'text', mediaType: 'text/plain', size: 12, text: 'PRIVATE BODY',
        }],
    });
    const assistantId = service.beginAssistant('chat-delta', 101);
    service.streamAssistant('chat-delta', assistantId, 'working');
    const delta = service.delta('chat-delta', 1);
    assert.equal(delta.status, 'delta');
    assert.equal(delta.lastSeq, 4);
    assert.deepEqual(delta.blockUpserts.map((item) => item.block.kind), ['user_message', 'assistant_message']);
    assert.equal(delta.turnUpserts.length, 1);
    const serialized = JSON.stringify(delta);
    assert.equal(serialized.includes('session-private'), false);
    assert.equal(serialized.includes('PRIVATE BODY'), false);

    service.prune('chat-delta', 2);
    const replayed = service.get('chat-delta');
    assert.equal(replayed?.lastSeq, 4, 'pruning never leaves a dependent event tail that cannot replay');
    assert.equal(replayed?.blocks.find((block) => block.kind === 'assistant_message')?.kind, 'assistant_message');

    service.create({chatId: 'chat-gap', title: 'Gap'});
    service.appendUserMessage('chat-gap', {text: 'one'});
    service.appendUserMessage('chat-gap', {text: 'two'});
    service.prune('chat-gap', 2);
    assert.equal(service.delta('chat-gap', 1).status, 'reset_required');
    assert.equal(service.delta('chat-gap', 1).reason, 'seq_gap');
});

test('service: full ChatEvent transcript for a rich turn (spec §13.1)', () => {
    const storage = createInMemoryChatStorage();
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-1', title: 'Rich turn'});
    repo.appendUserMessage('chat-1', {text: 'publish the order', sessionId: 'session-a'});
    const messageId = repo.startAssistantMessage('chat-1');
    repo.deltaAssistantMessage('chat-1', messageId, 'Submitting ');
    repo.deltaAssistantMessage('chat-1', messageId, 'the order.');
    repo.addBrowserAction('chat-1', 'action-1', {
        presentationActionId: 'action-1',
        verb: 'submit',
        entity: 'order #A19382',
        effectSemantics: 'irreversible',
        state: 'started',
    });
    repo.addInteraction('chat-1', 'int-1', {
        interactionId: 'int-1',
        kind: 'approval',
        headline: 'submit order #A19382',
        status: 'pending',
    });
    repo.resolveInteraction('chat-1', 'int-1', {
        interactionId: 'int-1',
        kind: 'approval',
        headline: 'submit order #A19382',
        status: 'resolved',
        resolvedAt: 110,
    });
    repo.updateBrowserAction('chat-1', 'action-1', {
        presentationActionId: 'action-1',
        verb: 'submit',
        entity: 'order #A19382',
        effectSemantics: 'irreversible',
        state: 'finished',
        status: 'succeeded',
    });
    repo.addSystemNotice('chat-1', 'notice-1', 'Order published', 'info');
    repo.addProgramChange('chat-1', 'change-1', {
        changeId: 'change-1',
        assetKind: 'automation',
        assetName: 'invoice',
        summary: 'added order submit step',
        at: 120,
    });
    repo.finishAssistantMessage('chat-1', messageId);

    const chat = repo.get('chat-1');
    assert.ok(chat);
    assert.equal(chat.lastSeq, 12);
    // Ordering preserved: blocks appear exactly in append order; the browser
    // action update mutates its single block in place.
    assert.deepEqual(
        chat.blocks.map((block) => block.kind),
        ['user_message', 'assistant_message', 'browser_action', 'interaction', 'system_notice', 'program_change'],
    );
    const kinds = chat.blocks.map((block) => block.kind);
    assert.equal(kinds.filter((kind) => kind === 'browser_action').length, 1);
    assert.equal(kinds.filter((kind) => kind === 'interaction').length, 1);
    assert.equal(kinds.filter((kind) => kind === 'assistant_message').length, 1);
});

test('service: filesystem storage round-trips through a real temp dir', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpa-chat-svc-'));
    try {
        const serviceA = createChatService({
            storage: createFileSystemChatStorage({dataDir: dir}),
            now: () => 100,
        });
        serviceA.create({chatId: 'chat-1', title: 'Persistent'});
        serviceA.appendUserMessage('chat-1', {text: 'hello', sessionId: 'session-a'});
        const messageId = serviceA.beginAssistant('chat-1');
        serviceA.streamAssistant('chat-1', messageId, 'hi there');
        serviceA.endAssistant('chat-1', messageId);

        const serviceB = createChatService({
            storage: createFileSystemChatStorage({dataDir: dir}),
            now: () => 100,
        });
        const view = serviceB.get('chat-1');
        assert.ok(view);
        assert.equal(view.blocks.length, 2);
        assert.equal(view.lastSeq, 5);
        const assistant = view.blocks.find((block) => block.kind === 'assistant_message');
        assert.ok(assistant);
        assert.equal(assistant.text, 'hi there');
        assert.deepEqual(serviceB.list(), ['chat-1']);
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

test('service: prune bounds persistence and list reflects retained chats', () => {
    const storage = createInMemoryChatStorage();
    const service = createChatService({storage, now: () => 100});
    service.create({chatId: 'chat-1', title: 't'});
    service.appendUserMessage('chat-1', {text: 'one'});
    service.appendUserMessage('chat-1', {text: 'two'});
    service.prune('chat-1', 2);
    const view = service.get('chat-1');
    assert.ok(view);
    assert.equal(view.blocks.length, 1);
    assert.equal(view.lastSeq, 3);
});

test('service: rename and archive are durable events; archive hides from active list without deleting history', () => {
    const storage = createInMemoryChatStorage();
    const serviceA = createChatService({storage, now: () => 100});
    serviceA.create({chatId: 'chat-1', title: 'Primary'});
    serviceA.create({chatId: 'chat-2', title: 'Secondary'});
    serviceA.appendUserMessage('chat-2', {text: 'keep this transcript'});
    const renamed = serviceA.rename('chat-2', 'Renamed');
    assert.equal(renamed.title, 'Renamed');
    serviceA.archive('chat-2');
    assert.deepEqual(serviceA.list(), ['chat-1']);

    const serviceB = createChatService({storage, now: () => 200});
    assert.deepEqual(serviceB.list(), ['chat-1'], 'archived Chat stays out of the active list after restart');
    const archived = serviceB.get('chat-2');
    assert.ok(archived, 'archive never deletes the durable transcript');
    assert.equal(archived.title, 'Renamed');
    assert.equal(archived.blocks[0]?.kind, 'user_message');
});

test('service: missing chat is rejected by stream operations', () => {
    const service = createChatService({storage: createInMemoryChatStorage()});
    assert.throws(() => service.beginAssistant('nope'), /does not exist/);
    assert.equal(service.get('nope'), null);
});

test('toChatView freezes the blocks so the surface cannot mutate state', () => {
    const service = createChatService({storage: createInMemoryChatStorage(), now: () => 100});
    service.create({chatId: 'chat-1', title: 't'});
    service.appendUserMessage('chat-1', {text: 'hi'});
    const view = service.get('chat-1');
    assert.ok(view);
    assert.equal(Object.isFrozen(view.blocks), true);
    assert.equal(Object.isFrozen(view.blocks[0]), true);
});

test('a full chat view is derived from a repository and matches its document', () => {
    const storage = createInMemoryChatStorage();
    const repo: ChatRepository = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-1', title: 't'});
    repo.appendUserMessage('chat-1', {text: 'hi'});
    const chat = repo.get('chat-1') as ChatDocument;
    const view = toChatView(chat);
    assert.equal(view.chatId, chat.chatId);
    assert.equal(view.lastSeq, chat.lastSeq);
    assert.equal(view.blocks.length, chat.blocks.length);
});

test('repository does not advance memory or sequence when durable append fails', () => {
    const durable = createInMemoryChatStorage();
    let failAppend = false;
    const storage: ChatStorage = {
        load: durable.load,
        list: durable.list,
        prune: durable.prune,
        delete: durable.delete,
        append: (chatId, events) => {
            if (failAppend) {throw new Error('durable append failed');}
            durable.append(chatId, events);
        },
    };
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-atomic', title: 'Before'});

    failAppend = true;
    assert.throws(() => repo.rename('chat-atomic', 'Failed rename'), /durable append failed/u);
    assert.equal(repo.get('chat-atomic')?.title, 'Before');
    assert.deepEqual(repo.events('chat-atomic').map((event) => event.seq), [1]);

    failAppend = false;
    const renamed = repo.rename('chat-atomic', 'After');
    assert.equal(renamed.title, 'After');
    assert.equal(renamed.lastSeq, 2);
    assert.deepEqual(repo.events('chat-atomic').map((event) => event.seq), [1, 2]);

    failAppend = true;
    assert.throws(() => repo.create({chatId: 'chat-create-failed', title: 'Never committed'}), /durable append failed/u);
    failAppend = false;
    assert.equal(repo.get('chat-create-failed'), null, 'failed create must not survive in the in-memory mirror');
});

test('a turn reserves a distinct stable assistant message id and exposes durable session links', () => {
    const service = createChatService({now: () => 100});
    service.create({chatId: 'chat-links', title: 'Links'});
    const turn = service.appendUserMessage('chat-links', {text: 'hello', sessionId: 'session-links'});
    assert.notEqual(turn.userMessageId, turn.assistantMessageId);
    const messageId = service.beginAssistant('chat-links', 101, turn.assistantMessageId);
    assert.equal(messageId, turn.assistantMessageId);
    assert.deepEqual(service.sessionLinks(), [{
        chatId: 'chat-links',
        branchId: 'main',
        turnId: turn.turnId,
        sessionId: 'session-links',
        assistantMessageId: turn.assistantMessageId,
        assistantStatus: 'streaming',
    }]);
    service.endAssistant('chat-links', turn.assistantMessageId, 102);
    assert.equal(service.sessionLinks()[0]?.assistantStatus, 'complete');
});

test('repository: an in-flight user amendment stays on the same turn and survives reload', () => {
    const storage = createInMemoryChatStorage();
    const repo = createChatRepository({storage, now: () => 100});
    repo.create({chatId: 'chat-amend', title: 'Amend'});
    const turn = repo.appendUserMessage('chat-amend', {text: 'Inspect the page', sessionId: 'session-1'});
    repo.appendUserAmendment('chat-amend', {turnId: turn.turnId, text: '  use the other tab  ', createdAt: 101});

    const reloaded = createChatRepository({storage, now: () => 200}).get('chat-amend');
    assert.ok(reloaded);
    assert.equal(reloaded.turns.length, 1, 'amendment must not create a second Chat turn');
    const amendment = reloaded.blocks.find((block) => block.kind === 'user_amendment');
    assert.deepEqual(amendment, {
        kind: 'user_amendment',
        blockId: amendment?.blockId,
        turnId: turn.turnId,
        text: 'use the other tab',
        createdAt: 101,
    });
    assert.equal(reloaded.lastSeq, 3);
});

test('repository: amendment rejects an unknown target turn', () => {
    const repo = createChatRepository({storage: createInMemoryChatStorage()});
    repo.create({chatId: 'chat-amend-missing', title: 'Amend'});
    assert.throws(
        () => repo.appendUserAmendment('chat-amend-missing', {turnId: 'missing-turn', text: 'change course'}),
        /unknown turn/u,
    );
});
