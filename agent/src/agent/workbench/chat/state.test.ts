import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyEvent,
    assistantTextOf,
    emptyChat,
    projectChat,
} from './state';
import type {ChatDocument, ChatEvent} from './contracts';

test('projectChat requires a leading chat_created event', () => {
    const events: ChatEvent[] = [
        {
            seq: 1,
            kind: 'user_message_added',
            chatId: 'chat-1',
            blockId: 'msg-1',
            turnId: 'turn-1',
            text: 'hi',
            createdAt: 1,
        },
    ];
    assert.throws(() => projectChat(events), /must start with chat_created/);
});

test('projectChat rejects empty log', () => {
    assert.throws(() => projectChat([]), /empty event list/);
});

test('a user turn with a session link projects one turn and one block', () => {
    const events: ChatEvent[] = [
        {seq: 1, kind: 'chat_created', chatId: 'chat-1', title: 'Invoice', createdAt: 1},
        {
            seq: 2,
            kind: 'user_message_added',
            chatId: 'chat-1',
            blockId: 'msg-1',
            turnId: 'turn-1',
            sessionId: 'session-a',
            text: 'process invoices',
            createdAt: 2,
        },
    ];
    const chat = projectChat(events);
    assert.equal(chat.turns.length, 1);
    assert.equal(chat.turns[0].sessionId, 'session-a');
    assert.equal(chat.turns[0].turnId, 'turn-1');
    assert.equal(chat.blocks.length, 1);
    assert.equal(chat.blocks[0].kind, 'user_message');
});

test('assistant start/delta/finish updates ONE stable message identity', () => {
    const events: ChatEvent[] = [
        {seq: 1, kind: 'chat_created', chatId: 'chat-1', title: 't', createdAt: 1},
        {
            seq: 2,
            kind: 'user_message_added',
            chatId: 'chat-1',
            blockId: 'msg-user',
            turnId: 'turn-1',
            text: 'hi',
            createdAt: 2,
        },
        {seq: 3, kind: 'assistant_message_started', chatId: 'chat-1', blockId: 'msg-ai', startedAt: 3},
        {seq: 4, kind: 'assistant_message_delta', chatId: 'chat-1', blockId: 'msg-ai', delta: 'Hello'},
        {seq: 5, kind: 'assistant_message_delta', chatId: 'chat-1', blockId: 'msg-ai', delta: ' world'},
        {seq: 6, kind: 'assistant_message_finished', chatId: 'chat-1', blockId: 'msg-ai', finishedAt: 6},
    ];
    const chat = projectChat(events);
    const assistantBlocks = chat.blocks.filter((block) => block.kind === 'assistant_message');
    assert.equal(assistantBlocks.length, 1);
    const block = assistantBlocks[0];
    assert.equal(block.kind, 'assistant_message');
    assert.equal(block.text, 'Hello world');
    assert.equal(block.status, 'complete');
    assert.equal(assistantTextOf(chat, 'msg-ai'), 'Hello world');
});

test('replaying the same log yields a deterministic equal document', () => {
    const events: ChatEvent[] = [
        {seq: 1, kind: 'chat_created', chatId: 'chat-1', title: 't', createdAt: 1},
        {
            seq: 2,
            kind: 'user_message_added',
            chatId: 'chat-1',
            blockId: 'msg-1',
            turnId: 'turn-1',
            text: 'hi',
            createdAt: 2,
        },
        {seq: 3, kind: 'assistant_message_started', chatId: 'chat-1', blockId: 'msg-ai', startedAt: 3},
        {seq: 4, kind: 'assistant_message_delta', chatId: 'chat-1', blockId: 'msg-ai', delta: 'ok'},
        {seq: 5, kind: 'assistant_message_finished', chatId: 'chat-1', blockId: 'msg-ai', finishedAt: 5},
    ];
    const first: ChatDocument = projectChat(events);
    const second: ChatDocument = projectChat(events);
    assert.deepEqual(first, second);
    assert.equal(first.lastSeq, 5);
});

test('applyEvent rejects a non-consecutive sequence', () => {
    const chat = emptyChat('chat-1', 't', 1);
    assert.throws(
        () => { applyEvent(chat, {seq: 3, kind: 'chat_created', chatId: 'chat-1', title: 't', createdAt: 1}); },
        /non-consecutive/,
    );
});

test('applyEvent rejects a delta for an unknown block', () => {
    const chat = emptyChat('chat-1', 't', 1);
    applyEvent(chat, {seq: 1, kind: 'chat_created', chatId: 'chat-1', title: 't', createdAt: 1});
    assert.throws(
        () => { applyEvent(chat, {seq: 2, kind: 'assistant_message_delta', chatId: 'chat-1', blockId: 'nope', delta: 'x'}); },
        /unknown block/,
    );
});

test('applyEvent rejects a delta targeting a finished assistant block', () => {
    const chat = emptyChat('chat-1', 't', 1);
    applyEvent(chat, {seq: 1, kind: 'chat_created', chatId: 'chat-1', title: 't', createdAt: 1});
    applyEvent(chat, {seq: 2, kind: 'assistant_message_started', chatId: 'chat-1', blockId: 'msg-ai', startedAt: 2});
    applyEvent(chat, {seq: 3, kind: 'assistant_message_finished', chatId: 'chat-1', blockId: 'msg-ai', finishedAt: 3});
    assert.throws(
        () => { applyEvent(chat, {seq: 4, kind: 'assistant_message_delta', chatId: 'chat-1', blockId: 'msg-ai', delta: 'x'}); },
        /non-streaming block/,
    );
});

test('a failed assistant message keeps accumulated text and error', () => {
    const events: ChatEvent[] = [
        {seq: 1, kind: 'chat_created', chatId: 'chat-1', title: 't', createdAt: 1},
        {
            seq: 2,
            kind: 'user_message_added',
            chatId: 'chat-1',
            blockId: 'msg-user',
            turnId: 'turn-1',
            text: 'do it',
            createdAt: 2,
        },
        {seq: 3, kind: 'assistant_message_started', chatId: 'chat-1', blockId: 'msg-ai', startedAt: 3},
        {seq: 4, kind: 'assistant_message_delta', chatId: 'chat-1', blockId: 'msg-ai', delta: 'trying'},
        {
            seq: 5,
            kind: 'assistant_message_failed',
            chatId: 'chat-1',
            blockId: 'msg-ai',
            error: {code: 'ERR_X', message: 'boom'},
            finishedAt: 5,
        },
    ];
    const chat = projectChat(events);
    const block = chat.blocks.find((candidate) => candidate.kind === 'assistant_message');
    assert.ok(block);
    assert.equal(block.kind, 'assistant_message');
    assert.equal(block.status, 'failed');
    assert.equal(block.text, 'trying');
    assert.equal(block.error?.code, 'ERR_X');
});

test('browser action update targets the same block by presentationActionId', () => {
    const events: ChatEvent[] = [
        {seq: 1, kind: 'chat_created', chatId: 'chat-1', title: 't', createdAt: 1},
        {
            seq: 2,
            kind: 'browser_action_added',
            chatId: 'chat-1',
            blockId: 'action-1',
            action: {
                presentationActionId: 'action-1',
                verb: 'fill',
                entity: 'search-box',
                valuePresentation: 'CatOS',
                effectSemantics: 'reversible',
                state: 'started',
            },
            at: 2,
        },
        {
            seq: 3,
            kind: 'browser_action_updated',
            chatId: 'chat-1',
            blockId: 'action-1',
            action: {
                presentationActionId: 'action-1',
                verb: 'fill',
                entity: 'search-box',
                valuePresentation: 'CatOS',
                effectSemantics: 'reversible',
                state: 'finished',
                status: 'succeeded',
            },
            at: 3,
        },
    ];
    const chat = projectChat(events);
    const actions = chat.blocks.filter((block) => block.kind === 'browser_action');
    assert.equal(actions.length, 1);
    assert.equal(actions[0].kind, 'browser_action');
    assert.equal(actions[0].action.state, 'finished');
    assert.equal(actions[0].action.status, 'succeeded');
});

test('interaction added then resolved keeps one block', () => {
    const events: ChatEvent[] = [
        {seq: 1, kind: 'chat_created', chatId: 'chat-1', title: 't', createdAt: 1},
        {
            seq: 2,
            kind: 'interaction_added',
            chatId: 'chat-1',
            blockId: 'int-1',
            interaction: {interactionId: 'int-1', kind: 'approval', headline: 'submit order', status: 'pending'},
        },
        {
            seq: 3,
            kind: 'interaction_resolved',
            chatId: 'chat-1',
            blockId: 'int-1',
            interaction: {
                interactionId: 'int-1',
                kind: 'approval',
                headline: 'submit order',
                status: 'resolved',
                resolvedAt: 3,
            },
        },
    ];
    const chat = projectChat(events);
    const blocks = chat.blocks.filter((block) => block.kind === 'interaction');
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].kind, 'interaction');
    assert.equal(blocks[0].interaction.status, 'resolved');
    assert.equal(blocks[0].interaction.resolvedAt, 3);
});