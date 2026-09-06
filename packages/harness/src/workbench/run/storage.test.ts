import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createRunEventStorage, RunEventStorageError} from './storage';
import {createAutomationRunCoordinator} from './service';

const automation = {id: 'invoice', name: 'Invoice', revision: 'sha256:v1'};

test('filesystem Run event storage rebuilds an authoritative Run projection in a new coordinator', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-history-'));
    try {
        const storage = createRunEventStorage({workspace: 'ws', dataDir});
        const first = createAutomationRunCoordinator({storage});
        first.append({runId: 'run-1', kind: 'run_started', occurredAt: 1, automation, input: {value: 7}});
        first.append({runId: 'run-1', kind: 'run_completed', occurredAt: 2, output: {result: 7}});

        const second = createAutomationRunCoordinator({storage: createRunEventStorage({workspace: 'ws', dataDir})});
        assert.equal(second.read('run-1')?.status, 'completed');
        assert.deepEqual(second.read('run-1')?.output, {result: 7});
        assert.equal(second.read('run-1')?.automation.revision, 'sha256:v1');
        assert.deepEqual(second.events('run-1').map((event) => event.kind), ['run_started', 'run_completed']);
        assert.deepEqual(second.list().map((run) => run.runId), ['run-1']);
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('Run event storage rejects corrupt history instead of silently dropping a Run document', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-history-corrupt-'));
    try {
        const storage = createRunEventStorage({workspace: 'ws', dataDir});
        storage.append({runId: 'run-corrupt', sequence: 1, kind: 'run_started', occurredAt: 1, automation, input: {}});
        const filePath = path.join(dataDir, 'workspaces', 'ws', 'runs', 'events', 'run-corrupt', '000000000001.json');
        fs.writeFileSync(filePath, '{broken json', 'utf8');
        assert.throws(
            () => createAutomationRunCoordinator({storage: createRunEventStorage({workspace: 'ws', dataDir})}),
            (error: unknown) => error instanceof RunEventStorageError
                && error.code === 'ERR_RUN_HISTORY_STORAGE',
        );
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});
