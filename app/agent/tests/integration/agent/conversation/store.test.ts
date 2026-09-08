import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fauxAssistantMessage, fauxToolCall} from '@earendil-works/pi-ai';
import {createAgentConversationBranchId, createAgentConversationStore} from '@rpa/harness/conversation';

test('structured Chat conversation survives store reconstruction without transcript replay', async () => {
    fs.mkdirSync(path.join(process.cwd(), '.artifacts'), {recursive: true});
    const dataDir = fs.mkdtempSync(path.join(process.cwd(), '.artifacts', 'agent-conversation-'));
    try {
        const firstStore = createAgentConversationStore({workspace: 'ws-durable-conversation', dataDir});
        const first = await firstStore.open('chat-durable');
        first.beginTurn('turn-1');
        first.sessionManager.appendMessage({
            role: 'user',
            content: [{type: 'text', text: 'Inspect the current page.'}],
            timestamp: 1,
        });
        first.sessionManager.appendMessage(fauxAssistantMessage(
            fauxToolCall('browser.list_tabs', {}, {id: 'tool-1'}),
            {timestamp: 2},
        ));
        first.sessionManager.appendMessage({
            role: 'toolResult',
            toolCallId: 'tool-1',
            toolName: 'browser.list_tabs',
            content: [{type: 'text', text: '1'}],
            details: {ok: true},
            isError: false,
            timestamp: 3,
        });
        first.completeTurn('turn-1');
        const modelSessionId = first.modelSessionId;

        const restoredStore = createAgentConversationStore({workspace: 'ws-durable-conversation', dataDir});
        const restored = await restoredStore.open('chat-durable');
        const messages = restored.sessionManager.buildSessionContext().messages;

        assert.equal(restored.modelSessionId, modelSessionId);
        assert.deepEqual(messages.map((message) => message.role), ['user', 'assistant', 'toolResult']);
        assert.equal(messages[2]?.role === 'toolResult' ? messages[2].toolCallId : undefined, 'tool-1');
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('conversation fork starts at an exact product turn boundary and preserves structured prefix only', async () => {
    fs.mkdirSync(path.join(process.cwd(), '.artifacts'), {recursive: true});
    const dataDir = fs.mkdtempSync(path.join(process.cwd(), '.artifacts', 'agent-conversation-fork-'));
    try {
        const store = createAgentConversationStore({workspace: 'ws-conversation-fork', dataDir});
        const main = await store.open('chat-1');
        const editedConversationId = createAgentConversationBranchId('chat-1', 'edited');
        const throughFirstConversationId = createAgentConversationBranchId('chat-1', 'through-first');
        main.beginTurn('turn-1');
        main.sessionManager.appendMessage({
            role: 'user',
            content: [{type: 'text', text: 'Remember invoice total 42.'}],
            timestamp: 1,
        });
        main.sessionManager.appendMessage(fauxAssistantMessage('I remember 42.', {timestamp: 2}));
        main.completeTurn('turn-1');

        main.beginTurn('turn-2');
        main.sessionManager.appendMessage({
            role: 'user',
            content: [{type: 'text', text: 'Now overwrite it with 99.'}],
            timestamp: 3,
        });
        main.sessionManager.appendMessage(fauxAssistantMessage('The new value is 99.', {timestamp: 4}));
        main.completeTurn('turn-2');

        const fork = await store.fork({
            sourceConversationId: 'chat-1',
            targetConversationId: editedConversationId,
            beforeTurnId: 'turn-2',
        });
        const forkMessages = fork.sessionManager.buildSessionContext().messages;
        assert.deepEqual(forkMessages.map((message) => message.role), ['user', 'assistant']);
        const prefixText = JSON.stringify(forkMessages);
        assert.match(prefixText, /invoice total 42/);
        assert.doesNotMatch(prefixText, /overwrite it with 99|new value is 99/);
        assert.equal(fork.modelSessionId, main.modelSessionId, 'native Pi tree branches stay inside one stable session identity');

        const through = await store.fork({
            sourceConversationId: 'chat-1',
            targetConversationId: throughFirstConversationId,
            throughTurnId: 'turn-1',
        });
        const throughMessages = through.sessionManager.buildSessionContext().messages;
        assert.deepEqual(throughMessages.map((message) => message.role), ['user', 'assistant']);
        assert.match(JSON.stringify(throughMessages), /I remember 42/);
        assert.doesNotMatch(JSON.stringify(throughMessages), /overwrite it with 99/);

        // Re-open the edited branch because all product branches share one Pi tree/leaf pointer.
        const editedFork = await store.open(editedConversationId);
        editedFork.beginTurn('turn-edit');
        editedFork.sessionManager.appendMessage({
            role: 'user',
            content: [{type: 'text', text: 'Keep 42 instead.'}],
            timestamp: 5,
        });
        editedFork.completeTurn('turn-edit');
        const restored = await createAgentConversationStore({workspace: 'ws-conversation-fork', dataDir})
            .open(editedConversationId);
        assert.deepEqual(restored.sessionManager.buildSessionContext().messages.map((message) => message.role), ['user', 'assistant', 'user']);
        assert.equal(restored.modelSessionId, editedFork.modelSessionId);
        const turnLinks = restored.sessionManager.getEntries().filter((entry) =>
            entry.type === 'custom' && entry.customType === 'rpa-browser.turn-link');
        const secondLink = turnLinks.find((entry) =>
            entry.type === 'custom' && (entry.data as {turnId?: string} | undefined)?.turnId === 'turn-2');
        assert.ok(secondLink && secondLink.type === 'custom');
        const link = secondLink.data as {beforeEntryId: string | null; afterEntryId: string | null};
        assert.ok(link.beforeEntryId !== null && restored.sessionManager.getEntry(link.beforeEntryId));
        assert.equal(restored.sessionManager.getEntry(link.afterEntryId ?? '')?.type, 'message', 'afterEntryId is a real Pi message entry');
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});
