import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createUntitledProgramDraftService} from './untitled';

test('Untitled Script draft survives service reconstruction without becoming a Workflow artifact', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'untitled-script-'));
    try {
        const first = createUntitledProgramDraftService({workspace: 'ws', dataDir, now: () => 11});
        assert.deepEqual(first.read(), {source: '', updatedAt: 0});
        assert.deepEqual(first.update('output result = input.value'), {
            source: 'output result = input.value',
            updatedAt: 11,
        });

        const second = createUntitledProgramDraftService({workspace: 'ws', dataDir});
        assert.deepEqual(second.read(), {
            source: 'output result = input.value',
            updatedAt: 11,
        });
        assert.deepEqual(second.discard(), {source: '', updatedAt: 0});
        assert.deepEqual(createUntitledProgramDraftService({workspace: 'ws', dataDir}).read(), {
            source: '',
            updatedAt: 0,
        });
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('editing an Untitled Script back to the empty source removes the durable draft', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'untitled-script-empty-'));
    try {
        const service = createUntitledProgramDraftService({workspace: 'ws', dataDir, now: () => 20});
        service.update('output ok = true');
        assert.equal(service.read().source, 'output ok = true');
        assert.deepEqual(service.update(''), {source: '', updatedAt: 0});
        assert.deepEqual(createUntitledProgramDraftService({workspace: 'ws', dataDir}).read(), {
            source: '',
            updatedAt: 0,
        });
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});
