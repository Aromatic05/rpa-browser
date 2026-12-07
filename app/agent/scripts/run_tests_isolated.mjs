import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const args = process.argv.slice(2);
if (args.length === 0) {
    throw new Error('run_tests_isolated requires Node test arguments');
}

const processRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-test-processes-'));
const isolationImport = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'test_process_isolation.mjs',
);
const child = spawn(process.execPath, ['--import', pathToFileURL(isolationImport).href, ...args], {
    cwd: process.cwd(),
    env: {...process.env, RPA_TEST_PROCESS_ROOT: processRoot},
    stdio: 'inherit',
    detached: process.platform !== 'win32',
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const childGroupAlive = () => {
    if (!child.pid || process.platform === 'win32') {return false;}
    try {
        process.kill(-child.pid, 0);
        return true;
    } catch (error) {
        return error?.code === 'EPERM';
    }
};

const signalChildTree = (signal) => {
    if (!child.pid) {return;}
    if (process.platform === 'win32') {
        const taskkillArgs = ['/pid', String(child.pid), '/t'];
        if (signal === 'SIGKILL') {taskkillArgs.push('/f');}
        spawnSync('taskkill', taskkillArgs, {stdio: 'ignore'});
        return;
    }
    try {
        process.kill(-child.pid, signal);
    } catch (error) {
        if (error?.code !== 'ESRCH') {child.kill(signal);}
    }
};

const forwardSignal = (signal) => {
    if (!child.killed) {
        signalChildTree(signal);
    }
};
process.once('SIGINT', () => forwardSignal('SIGINT'));
process.once('SIGTERM', () => forwardSignal('SIGTERM'));

let exitCode = 1;
try {
    exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => {
            if (signal) {
                resolve(1);
                return;
            }
            resolve(code ?? 1);
        });
    });
} finally {
    if (child.exitCode === null && !child.killed) {
        signalChildTree('SIGKILL');
    } else if (child.exitCode === 0 && childGroupAlive()) {
        const deadline = Date.now() + 500;
        while (childGroupAlive() && Date.now() < deadline) {await sleep(25);}
        if (childGroupAlive()) {
            console.error('[rpa-test] test runner exited but left descendant processes running');
            signalChildTree('SIGTERM');
            await sleep(100);
            if (childGroupAlive()) {signalChildTree('SIGKILL');}
            exitCode = 1;
        }
    }
    await fs.rm(processRoot, {recursive: true, force: true});
}

process.exitCode = exitCode;
