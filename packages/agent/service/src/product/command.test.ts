import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {dispatchProductCommand} from './command/dispatch';
import {parseProductCommand} from './command/parse';
import {createWorkbenchFacade, type WorkbenchFacade} from '@rpa/workbench/facade';

const manager = {subscribeActivity: () => () => undefined} as never;

test('Product command parser keeps Untitled Script draft verbs bounded and typed', () => {
    assert.deepEqual(parseProductCommand({verb: 'programDraftGet'}), {verb: 'programDraftGet'});
    assert.deepEqual(parseProductCommand({verb: 'programDraftUpdate', source: 'output ok = true'}), {
        verb: 'programDraftUpdate',
        source: 'output ok = true',
    });
    assert.deepEqual(parseProductCommand({verb: 'programDraftDiscard'}), {verb: 'programDraftDiscard'});
    assert.throws(() => parseProductCommand({verb: 'programDraftUpdate', source: 1}), /source must be a string/u);
    assert.throws(() => parseProductCommand({verb: 'programDraftGet', source: 'unexpected'}), /unexpected field/u);
});

test('Product command dispatch reaches durable Untitled Script state through the Workbench facade', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'product-untitled-'));
    try {
        const first = createWorkbenchFacade({workspace: 'ws', manager, dataDir, now: () => 12});
        await dispatchProductCommand({} as never, {verb: 'programDraftUpdate', source: 'output draft = input.value'}, first);
        const second = createWorkbenchFacade({workspace: 'ws', manager, dataDir});
        assert.deepEqual(await dispatchProductCommand({} as never, {verb: 'programDraftGet'}, second), {
            source: 'output draft = input.value',
            updatedAt: 12,
        });
        assert.deepEqual(await dispatchProductCommand({} as never, {verb: 'programDraftDiscard'}, second), {
            source: '', updatedAt: 0,
        });
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});


test('Product command keeps active-turn amendment distinct from a new Chat turn', async () => {
    assert.deepEqual(parseProductCommand({verb: 'chatAmend', chatId: 'chat-1', text: 'change course'}), {
        verb: 'chatAmend', chatId: 'chat-1', text: 'change course',
    });
    assert.throws(
        () => parseProductCommand({verb: 'chatAmend', chatId: 'chat-1', text: 'x', attachments: []}),
        /unexpected field/u,
    );
    const calls: unknown[] = [];
    const workbench = {
        chatAmend: async (input: unknown) => {
            calls.push(input);
            return {ok: false as const, reason: 'not_running' as const};
        },
    } as unknown as WorkbenchFacade;
    assert.deepEqual(
        await dispatchProductCommand({} as never, {verb: 'chatAmend', chatId: 'chat-1', text: 'change course'}, workbench),
        {ok: false, reason: 'not_running'},
    );
    assert.deepEqual(calls, [{chatId: 'chat-1', text: 'change course'}]);
});
