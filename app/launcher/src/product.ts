import type {ChildProcess} from 'node:child_process';
import console from 'node:console';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';

import {resolveProductDataRoot} from './data_root';
import {
    acquireInstanceLock,
    spawnManagedProcess,
    terminateProcessTree,
    terminateProcessTreeSync,
    type InstanceLock,
} from './process';

type ExtensionBuildStamp = Readonly<{
    mainExtensionPath: string;
}>;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const agentRoot = path.join(root, 'app', 'agent');
const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const dataRoot = resolveProductDataRoot();
const configuredLockDir = [process.env.RPA_RUNTIME_LOCK_DIR]
    .find((value) => typeof value === 'string' && value.length > 0);
const lockDir = path.resolve(configuredLockDir ?? path.join(dataRoot, 'runtime.lock'));
const stampPath = path.join(root, '.dev', 'extension-build.json');
const runnerBundlePath = path.join(agentRoot, '.runner-dist', 'plugin.mjs');
const agentBundlePath = path.join(agentRoot, '.dist', 'agent.mjs');
const recorderPayloadBundlePath = path.join(agentRoot, '.dist', 'resources', 'recording', 'payload.bundle.js');

let instanceLock: InstanceLock | null = null;
let buildProcess: ChildProcess | null = null;
let agentProcess: ChildProcess | null = null;
let stopping = false;
let shutdownPromise: Promise<void> | null = null;

const parseExtensionBuildStamp = (value: unknown): ExtensionBuildStamp | null => {
    if (typeof value !== 'object' || value === null) {return null;}
    const mainExtensionPath = (value as {mainExtensionPath?: unknown}).mainExtensionPath;
    return typeof mainExtensionPath === 'string' && mainExtensionPath.length > 0
        ? {mainExtensionPath}
        : null;
};

const extensionBuildReady = (): boolean => {
    try {
        const stamp = parseExtensionBuildStamp(JSON.parse(readFileSync(stampPath, 'utf8')) as unknown);
        return stamp !== null && existsSync(path.resolve(stamp.mainExtensionPath));
    } catch {
        return false;
    }
};

const productBuildReady = (): boolean =>
    extensionBuildReady()
    && existsSync(runnerBundlePath)
    && existsSync(agentBundlePath)
    && existsSync(recorderPayloadBundlePath);

const runPnpm = async (args: string[]): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
        const child = spawnManagedProcess(pnpmCommand, args, {
            cwd: root,
            stdio: 'inherit',
            detached: false,
            shell: process.platform === 'win32',
        });
        buildProcess = child;
        child.once('error', (error) => {
            if (buildProcess === child) {buildProcess = null;}
            reject(error);
        });
        child.once('exit', (code, signal) => {
            if (buildProcess === child) {buildProcess = null;}
            if (code === 0) {
                resolve();
                return;
            }
            reject(new Error(`product build failed: pnpm ${args.join(' ')} code=${String(code)} signal=${String(signal)}`));
        });
    });
};

const ensureProductBuild = async (): Promise<void> => {
    if (productBuildReady()) {return;}
    console.warn('[rpa] product artifacts are missing; building them once');
    await runPnpm(['build:product']);
    if (!productBuildReady()) {
        throw new Error('product build completed without the extension or runner artifact');
    }
};

const shutdown = (signal: NodeJS.Signals = 'SIGTERM', exitCode = 0): Promise<void> => {
    if (shutdownPromise) {return shutdownPromise;}
    stopping = true;
    shutdownPromise = (async () => {
        await Promise.all([
            terminateProcessTree(buildProcess, {signal, killAfterMs: 3000}),
            terminateProcessTree(agentProcess, {signal, killAfterMs: 3000}),
        ]);
        buildProcess = null;
        agentProcess = null;
        instanceLock?.release();
        instanceLock = null;
        process.exitCode = exitCode;
    })();
    return shutdownPromise;
};

const startAgent = (): void => {
    const child = spawnManagedProcess(
        process.execPath,
        [agentBundlePath],
        {
            cwd: agentRoot,
            env: {
                ...process.env,
                NODE_ENV: 'production',
                RPA_DATA_ROOT: dataRoot,
                RPA_EXTENSION_AUTO_RELOAD: 'false',
                RPA_REPOSITORY_ROOT: root,
                RPA_RECORDER_PAYLOAD_BUNDLE: recorderPayloadBundlePath,
            },
            stdio: 'inherit',
            detached: false,
        },
    );
    agentProcess = child;
    child.once('error', (error) => {
        if (stopping || agentProcess !== child) {return;}
        console.error('[rpa] Agent failed to start:', error);
        void shutdown('SIGTERM', 1);
    });
    child.once('exit', (code, signal) => {
        if (stopping || agentProcess !== child) {return;}
        console.error('[rpa] Agent exited', {code, signal});
        agentProcess = null;
        void shutdown('SIGTERM', signal ? 1 : (code === 0 ? 1 : (code ?? 1)));
    });
};

const beginSignalShutdown = (signal: NodeJS.Signals, exitCode: number): void => {
    if (stopping) {return;}
    stopping = true;
    terminateProcessTreeSync(buildProcess, 'SIGTERM');
    terminateProcessTreeSync(agentProcess, 'SIGTERM');
    instanceLock?.release();
    instanceLock = null;
    void shutdown('SIGTERM', exitCode);
};

const main = async (): Promise<void> => {
    try {
        mkdirSync(dataRoot, {recursive: true});
        instanceLock = await acquireInstanceLock({lockDir, runtimeName: 'RPA Browser'});
        await ensureProductBuild();
        startAgent();
        console.warn(`[rpa] product runtime starting (dataRoot=${dataRoot})`);
    } catch (error) {
        console.error('[rpa] startup failed:', error instanceof Error ? error.message : String(error));
        await shutdown('SIGTERM', 1);
    }
};

process.once('exit', () => {
    terminateProcessTreeSync(buildProcess);
    terminateProcessTreeSync(agentProcess);
    instanceLock?.release();
});
process.once('SIGINT', () => {beginSignalShutdown('SIGINT', 130);});
process.once('SIGTERM', () => {beginSignalShutdown('SIGTERM', 143);});

await main();
