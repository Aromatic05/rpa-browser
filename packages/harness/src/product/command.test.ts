import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {dispatchProductCommand, parseProductCommand} from './command';
import {createWorkbenchFacade} from '../workbench/facade';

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
