import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundleName = `rpa-browser-${process.platform}-${process.arch}`;
const bundleDir = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(root, 'dist', 'release', bundleName);

const nodeBin = path.join(bundleDir, 'bin', process.platform === 'win32' ? 'node.exe' : 'node');
const launcher = path.join(bundleDir, 'app', 'launcher.mjs');
const smokeRoot = await mkdtemp(path.join(os.tmpdir(), 'rpa-offline-smoke-'));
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
    child = spawn(nodeBin, [launcher], {
        cwd: bundleDir,
        env: {
            ...process.env,
            RPA_HEADLESS: 'true',
            RPA_CONTROL_EVAL: '0',
            RPA_CONTROL_ENDPOINT: endpoint,
            RPA_DATA_ROOT: path.join(smokeRoot, 'data'),
            RPA_RUNTIME_PORT_BASE: process.env.RPA_SMOKE_PORT_BASE || '35600',
            PLAYWRIGHT_BROWSERS_PATH: path.join(bundleDir, 'browsers'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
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
                throw new Error('Offline bundle agent closed before readiness');
            })(),
            once(child, 'exit', {signal}).then(([code, exitSignal]) => {
                throw new Error(`Offline bundle exited before readiness (${code ?? exitSignal})`);
            }),
        ]);
    } catch (error) {
        throw new Error(`Offline bundle smoke failed\n${stdout}\n${stderr}`, {cause: error});
    }
    assert.equal(child.exitCode, null);
    const smokeDataRoot = path.join(smokeRoot, 'data');
    assert.equal(existsSync(path.join(smokeDataRoot, 'logs')), true, 'logs must be written inside RPA_DATA_ROOT');
    assert.equal(existsSync(path.join(smokeDataRoot, 'workflows')), true, 'workflows must be stored inside RPA_DATA_ROOT');
    assert.equal(existsSync(path.join(bundleDir, 'app', 'agent', '.artifacts')), false, 'offline bundle must not write .artifacts inside install directory');
    assert.equal(existsSync(path.join(bundleDir, 'app', 'agent', '.rpa')), false, 'offline bundle must not write .rpa inside install directory');
    console.log(`Offline bundle (${bundleName}) reached Agent readiness with embedded Node + Chromium.`);
} finally {
    await stopTree(child);
    await rm(smokeRoot, {recursive: true, force: true, maxRetries: 8});
}
