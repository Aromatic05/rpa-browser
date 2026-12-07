import {spawn, spawnSync} from 'node:child_process';
import process from 'node:process';
import {pathToFileURL} from 'node:url';

export const TEST_GATE_MAX_MS = 300_000;
export const TEST_GATE_STAGES = Object.freeze([
    ['repo-contract', ['test:repo-contract']],
    ['typecheck', ['typecheck']],
    ['lint', ['lint']],
    ['agent-ci', ['--filter', './app/agent', 'test:ci']],
    ['extension', ['test:extension']],
    ['product-gui', ['test:product:gui']],
    ['dev-cdp', ['test:dev-cdp']],
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const processGroupAlive = (pid) => {
    if (!pid || process.platform === 'win32') {return false;}
    try {
        process.kill(-pid, 0);
        return true;
    } catch (error) {
        return error?.code === 'EPERM';
    }
};

const signalTree = (child, signal) => {
    if (!child?.pid) {return;}
    if (process.platform === 'win32') {
        const args = ['/pid', String(child.pid), '/t'];
        if (signal === 'SIGKILL') {args.push('/f');}
        spawnSync('taskkill', args, {stdio: 'ignore'});
        return;
    }
    try {
        process.kill(-child.pid, signal);
    } catch (error) {
        if (error?.code !== 'ESRCH' && child.exitCode === null) {
            try {child.kill(signal);} catch { /* already exited */ }
        }
    }
};

const reapLingeringGroup = async (child) => {
    if (!child?.pid || process.platform === 'win32') {return false;}
    const deadline = Date.now() + 1000;
    while (processGroupAlive(child.pid) && Date.now() < deadline) {
        await sleep(25);
    }
    if (!processGroupAlive(child.pid)) {return false;}
    signalTree(child, 'SIGTERM');
    await sleep(250);
    if (processGroupAlive(child.pid)) {signalTree(child, 'SIGKILL');}
    return true;
};

const runStage = async (name, args, deadline) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
        throw new Error(`test gate exceeded ${String(TEST_GATE_MAX_MS)}ms before ${name}`);
    }

    const started = Date.now();
    console.log(`[test-gate] ${name}`);
    const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    const child = spawn(pnpmCommand, args, {
        cwd: process.cwd(),
        env: process.env,
        stdio: 'inherit',
        detached: process.platform !== 'win32',
        shell: process.platform === 'win32',
    });

    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        signalTree(child, 'SIGTERM');
        setTimeout(() => signalTree(child, 'SIGKILL'), 3000).unref();
    }, remaining);
    timer.unref();

    const result = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => resolve({code, signal}));
    });
    clearTimeout(timer);

    if (timedOut) {
        throw new Error(`test gate exceeded ${String(TEST_GATE_MAX_MS)}ms during ${name}`);
    }
    if (result.signal || result.code !== 0) {
        throw new Error(`${name} failed (${result.signal ?? `exit ${String(result.code)}`})`);
    }
    if (await reapLingeringGroup(child)) {
        throw new Error(`${name} exited but left descendant test processes running`);
    }
    console.log(`[test-gate] ${name} passed in ${String(Date.now() - started)}ms`);
};

export const runTestGate = async () => {
    const deadline = Date.now() + TEST_GATE_MAX_MS;
    for (const [name, args] of TEST_GATE_STAGES) {
        await runStage(name, args, deadline);
    }
};

const mainUrl = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === mainUrl) {
    try {
        await runTestGate();
    } catch (error) {
        console.error(`[test-gate] ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
        await sleep(10);
    }
}
