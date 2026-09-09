import assert from 'node:assert/strict';
import test from 'node:test';

import {createWorkbenchChatController} from '../chatController.js';

test('Chat controller owns selection and load generations', () => {
    const chat = createWorkbenchChatController();
    const firstSelection = chat.select('chat-a');
    const firstLoad = chat.nextLoadGeneration('chat-a');
    assert.equal(chat.selectedChatId(), 'chat-a');
    assert.equal(chat.ownsSelection(firstSelection), true);
    assert.equal(chat.ownsLoad('chat-a', firstLoad), true);

    chat.select('chat-b');
    chat.nextLoadGeneration('chat-a');
    assert.equal(chat.ownsSelection(firstSelection), false, 'a later selection retires the old intent');
    assert.equal(chat.ownsLoad('chat-a', firstLoad), false, 'a later load retires the old response');
});

test('Chat controller scopes mutations to the selected Chat and independent create intents', () => {
    const chat = createWorkbenchChatController();
    chat.select('chat-a');
    const rename = chat.beginMutation('chat-a', 'rename');
    const createA = chat.beginMutation(null, 'create', '1');
    const createB = chat.beginMutation(null, 'create', '2');
    assert.ok(rename);
    assert.ok(createA);
    assert.ok(createB);
    assert.equal(chat.mutationPending('rename'), true);
    assert.equal(chat.mutationPending('create'), true);

    chat.failMutation(rename, new Error('rename failed'), 'fallback');
    assert.deepEqual(chat.mutationErrors(), ['rename failed']);
    chat.select('chat-b');
    assert.deepEqual(chat.mutationErrors(), [], 'Chat A errors never leak into Chat B');
    assert.equal(chat.mutationPending('create'), true, 'creation intents remain workspace-level');
});

test('Chat controller clears control pending only from authoritative turn state', () => {
    const chat = createWorkbenchChatController();
    chat.select('chat-a');
    chat.setControl({operation: 'pausing', chatId: 'chat-a', sessionId: 'session-a'});
    assert.equal(chat.currentControlOperation(), 'pausing');
    assert.equal(chat.confirmControl([{chatId: 'chat-a', sessionId: 'session-a', state: 'running', resumable: true}]), false);
    assert.equal(chat.currentControlOperation(), 'pausing');
    assert.equal(chat.confirmControl([{chatId: 'chat-a', sessionId: 'session-a', state: 'paused', resumable: true}]), true);
    assert.equal(chat.currentControlOperation(), null);
});

test('Chat controller retires mutation, load and scroll backing state for an archived Chat', () => {
    const chat = createWorkbenchChatController();
    chat.select('chat-a');
    chat.beginMutation('chat-a', 'rename');
    const load = chat.nextLoadGeneration('chat-a');
    chat.scrollSlot('chat-a').scrollTop = 120;
    chat.retireChat('chat-a');

    assert.equal(chat.mutationPending('rename'), false);
    assert.equal(chat.ownsLoad('chat-a', load), false);
    assert.equal(chat.scrollSlot('chat-a').scrollTop, 0, 'reopened Chat gets a fresh scroll slot');
});
