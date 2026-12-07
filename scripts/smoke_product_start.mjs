import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const smokeRoot = await mkdtemp(path.join(os.tmpdir(), 'rpa-product-start-'));
const endpoint = process.platform === 'win32'
    ? `\\\\.\\pipe\\${path.basename(smokeRoot)}`
    : path.join(smokeRoot, 'agent.sock');

const stopTree = async (child) => {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) {return;}
    if (process.platform === 'win32') {
        await promisify(execFile)('taskkill', ['/pid', String(child.pid), '/t', '/f'], {windowsHide: true}).catch(() => undefined);
        return;
    }
    try {
        process.kill(-child.pid, 'SIGKILL');
    } catch {
        try {child.kill('SIGKILL');} catch { /* already exited */ }
    }
};

let child;
try {
    const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    child = spawn(pnpmCommand, ['start'], {
        cwd: root,
        env: {
            ...process.env,
            RPA_HEADLESS: 'true',
            RPA_CONTROL_EVAL: '0',
            RPA_CONTROL_ENDPOINT: endpoint,
            RPA_DATA_ROOT: smokeRoot,
            RPA_RUNTIME_PORT_BASE: process.env.RPA_SMOKE_PORT_BASE || '34600',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        shell: process.platform === 'win32',
        windowsHide: true,
    });
    const signal = AbortSignal.timeout(45_000);
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (chunk) => {stderr = (stderr + chunk.toString()).slice(-12_000);});
    try {
        await Promise.race([
            (async () => {
                for await (const chunk of child.stdout) {
                    stdout = (stdout + chunk.toString()).slice(-12_000);
                    if (stdout.includes(`[rpa-agent] ready: control=${endpoint}`)) {return;}
                }
                throw new Error('Agent output closed before readiness');
            })(),
            once(child, 'exit', {signal}).then(([code, exitSignal]) => {
                throw new Error(`pnpm start exited before readiness (${code ?? exitSignal})`);
            }),
        ]);
    } catch (error) {
        throw new Error(`Product startup smoke failed\n${stdout}\n${stderr}`, {cause: error});
    }
    assert.equal(child.exitCode, null);
    assert.equal(existsSync(path.join(smokeRoot, 'runtime.lock')), true, 'product runtime lock must live inside RPA_DATA_ROOT');
    assert.equal(existsSync(path.join(smokeRoot, 'logs')), true, 'product logs must live inside RPA_DATA_ROOT');
    assert.equal(existsSync(path.join(smokeRoot, 'workflows')), true, 'product workflows must live inside RPA_DATA_ROOT');
    console.log('Product runtime reached Agent readiness with headless Chromium.');
} finally {
    await stopTree(child);
    await rm(smokeRoot, {recursive: true, force: true, maxRetries: 8});
}
