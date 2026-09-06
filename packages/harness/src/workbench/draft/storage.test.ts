import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createWorkbenchDraftStorage, WorkbenchDraftStorageError} from './storage';

test('filesystem draft storage persists atomically across storage instances and deletes explicitly', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-draft-'));
    try {
        const first = createWorkbenchDraftStorage({workspace: 'ws alpha', dataDir});
        first.save('program:main', {source: 'output value = true', revision: 'r1'});
        const second = createWorkbenchDraftStorage({workspace: 'ws alpha', dataDir});
        assert.deepEqual(second.load('program:main'), {source: 'output value = true', revision: 'r1'});
        second.delete('program:main');
        assert.equal(first.load('program:main'), null);
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('filesystem draft storage rejects corrupt JSON instead of silently discarding a user draft', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-draft-corrupt-'));
    try {
        const storage = createWorkbenchDraftStorage({workspace: 'ws', dataDir});
        storage.save('resource:procedure:login', {source: 'valid'});
        const filePath = path.join(
            dataDir,
            'workspaces',
            encodeURIComponent('ws'),
            'drafts',
            `${encodeURIComponent('resource:procedure:login')}.json`,
        );
        fs.writeFileSync(filePath, '{bad json', 'utf8');
        assert.throws(
            () => storage.load('resource:procedure:login'),
            (error: unknown) => error instanceof WorkbenchDraftStorageError
                && error.code === 'ERR_WORKBENCH_DRAFT_STORAGE',
        );
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});
