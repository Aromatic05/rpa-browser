import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    createFileSystemChatStorage,
    createInMemoryChatStorage,
} from './storage';
import type {ChatEvent} from './contracts';

const createdEvent = (chatId: string): ChatEvent => ({
    seq: 1,
    kind: 'chat_created',
    chatId,
    title: 't',
    createdAt: 1,
});

const userEvent = (chatId: string, seq: number): ChatEvent => ({
    seq,
    kind: 'user_message_added',
    chatId,
    blockId: `msg-${seq}`,
    turnId: `turn-${seq}`,
    text: `hello ${seq}`,
    createdAt: seq,
});

test('in-memory storage appends and loads in seq order, dedupes by seq', () => {
    const storage = createInMemoryChatStorage();
    storage.append('chat-1', [createdEvent('chat-1'), userEvent('chat-1', 2)]);
    storage.append('chat-1', [userEvent('chat-1', 2), userEvent('chat-1', 3)]);
    const events = storage.load('chat-1');
    assert.deepEqual(events.map((event) => event.seq), [1, 2, 3]);
    assert.equal(events.length, 3);
});

test('in-memory storage prune keeps only the bounded tail plus chat_created', () => {
    const storage = createInMemoryChatStorage();
    const events: ChatEvent[] = [createdEvent('chat-1')];
    for (let seq = 2; seq <= 10; seq++) {
        events.push(userEvent('chat-1', seq));
    }
    storage.append('chat-1', events);
    storage.prune('chat-1', 8);
    const retained = storage.load('chat-1');
    assert.deepEqual(retained.map((event) => event.seq), [1, 8, 9, 10]);
});

test('in-memory storage delete and list', () => {
    const storage = createInMemoryChatStorage();
    storage.append('chat-1', [createdEvent('chat-1')]);
    storage.append('chat-2', [createdEvent('chat-2')]);
    assert.deepEqual([...storage.list()].sort(), ['chat-1', 'chat-2']);
    storage.delete('chat-1');
    assert.deepEqual(storage.list(), ['chat-2']);
});

test('filesystem storage persists across instances', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpa-chat-test-'));
    try {
        const storageA = createFileSystemChatStorage({dataDir: dir});
        storageA.append('chat-1', [createdEvent('chat-1'), userEvent('chat-1', 2), userEvent('chat-1', 3)]);
        storageA.prune('chat-1', 2);

        const storageB = createFileSystemChatStorage({dataDir: dir});
        const events = storageB.load('chat-1');
        assert.deepEqual(events.map((event) => event.seq), [1, 2, 3]);
        assert.equal(events[0].kind, 'chat_created');
        assert.deepEqual(storageB.list(), ['chat-1']);
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

test('filesystem storage append is idempotent and atomic across re-reads', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpa-chat-test-'));
    try {
        const storage = createFileSystemChatStorage({dataDir: dir});
        storage.append('chat-1', [createdEvent('chat-1')]);
        storage.append('chat-1', [userEvent('chat-1', 2), userEvent('chat-1', 3)]);
        storage.append('chat-1', [userEvent('chat-1', 3), userEvent('chat-1', 4)]);
        const events = storage.load('chat-1');
        assert.deepEqual(events.map((event) => event.seq), [1, 2, 3, 4]);
        assert.equal(events.length, 4);
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

test('filesystem storage ignores a corrupt log file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpa-chat-test-'));
    try {
        const chatsDir = path.join(dir, 'chats');
        fs.mkdirSync(chatsDir, {recursive: true});
        fs.writeFileSync(path.join(chatsDir, 'broken.json'), '{not json', 'utf8');
        const storage = createFileSystemChatStorage({dataDir: dir});
        assert.deepEqual(storage.load('broken'), []);
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

test('in-memory storage returns a frozen copy so callers cannot mutate the log', () => {
    const storage = createInMemoryChatStorage();
    storage.append('chat-1', [createdEvent('chat-1')]);
    const first = storage.load('chat-1');
    const second = storage.load('chat-1');
    assert.deepEqual(first, second);
    assert.equal(Object.isFrozen(first), true);
    // Mutating a returned array must not affect the stored log.
    assert.throws(() => (first as ChatEvent[]).push(userEvent('chat-1', 99)), TypeError);
    assert.equal(storage.load('chat-1').length, 1);
});