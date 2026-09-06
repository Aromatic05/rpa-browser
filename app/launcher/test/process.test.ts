import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import {setTimeout} from 'node:timers';

import {
    acquireInstanceLock,
    isProcessAlive,
    spawnManagedProcess,
    terminateProcessTree,
} from '../src/process';

const withTempDir = async (run: (tempDir: string) => Promise<void>): Promise<void> => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rpa-launcher-test-'));
    try {
        await run(tempDir);
    } finally {
        await rm(tempDir, {recursive: true, force: true});
    }
};

const waitFor = async (predicate: () => boolean | Promise<boolean>, timeoutMs = 3000): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await predicate()) {return;}
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
    assert.fail('condition was not met before timeout');
};

const readPidFile = async (filePath: string): Promise<number | null> => {
    try {
        const pid = Number((await readFile(filePath, 'utf8')).trim());
        return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
        return null;
    }
};

test('launcher instance lock rejects a second live owner', async () => {
    await withTempDir(async (tempDir) => {
        const lockDir = path.join(tempDir, 'dev-cdp.lock');
        const first = await acquireInstanceLock({lockDir});
        await assert.rejects(
            acquireInstanceLock({lockDir}),
            new RegExp(`already running.*pid ${String(process.pid)}`, 'i'),
        );
        first.release();
    });
});

test('launcher instance lock reclaims a stale owner', async () => {
    await withTempDir(async (tempDir) => {
        const lockDir = path.join(tempDir, 'dev-cdp.lock');
        await mkdir(lockDir, {recursive: true});
        await writeFile(path.join(lockDir, 'owner.json'), JSON.stringify({
            pid: 99999999,
            startedAt: '2000-01-01T00:00:00.000Z',
        }));

        const lock = await acquireInstanceLock({lockDir});
        const owner = JSON.parse(await readFile(path.join(lockDir, 'owner.json'), 'utf8')) as {pid: number};
        assert.equal(owner.pid, process.pid);
        lock.release();
    });
});

test('terminating the managed process kills its descendants', {
    skip: process.platform === 'win32',
}, async () => {
    await withTempDir(async (tempDir) => {
        const pidFile = path.join(tempDir, 'grandchild.pid');
        const childSource = [
            "const {spawn} = require('node:child_process');",
            "const {writeFileSync} = require('node:fs');",
            "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: 'ignore'});",
            `writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
            'setInterval(() => {}, 1000);',
        ].join('\n');
        const child = spawnManagedProcess(process.execPath, ['-e', childSource], {stdio: 'ignore'});
        await waitFor(async () => (await readPidFile(pidFile)) !== null);
        const childPid = child.pid;
        const grandchildPid = await readPidFile(pidFile);
        assert.ok(childPid);
        assert.ok(grandchildPid);

        assert.equal(isProcessAlive(childPid), true);
        assert.equal(isProcessAlive(grandchildPid), true);
        await terminateProcessTree(child, {signal: 'SIGINT', killAfterMs: 500});
        await waitFor(() => !isProcessAlive(childPid) && !isProcessAlive(grandchildPid));
    });
});

test('terminating a managed process still kills descendants after the group leader exits', {
    skip: process.platform === 'win32',
}, async () => {
    await withTempDir(async (tempDir) => {
        const pidFile = path.join(tempDir, 'grandchild.pid');
        const childSource = [
            "const {spawn} = require('node:child_process');",
            "const {writeFileSync} = require('node:fs');",
            "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: 'ignore'});",
            'child.unref();',
            `writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
        ].join('\n');
        const child = spawnManagedProcess(process.execPath, ['-e', childSource], {stdio: 'ignore'});
        const childExit = child.exitCode !== null
            ? Promise.resolve()
            : new Promise<void>((resolve) => {child.once('exit', () => {resolve();});});
        await waitFor(async () => (await readPidFile(pidFile)) !== null);
        const grandchildPid = await readPidFile(pidFile);
        assert.ok(grandchildPid);
        await childExit;
        assert.equal(isProcessAlive(grandchildPid), true);
        await terminateProcessTree(child, {signal: 'SIGTERM', killAfterMs: 500});
        await waitFor(() => !isProcessAlive(grandchildPid));
    });
});
