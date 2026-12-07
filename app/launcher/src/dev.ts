import type {ChildProcess} from 'node:child_process';
import console from 'node:console';
import {existsSync, mkdirSync, watch, type FSWatcher} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {clearTimeout, setTimeout} from 'node:timers';
import {fileURLToPath} from 'node:url';

import {resolveDevDataRoot} from './data_root';

import {
    acquireInstanceLock,
    spawnManagedProcess,
    terminateProcessTree,
    terminateProcessTreeSync,
    type InstanceLock,
} from './process';

type DevelopmentMode = 'extension' | 'cdp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const requestedMode = process.argv.find((arg) => arg.startsWith('--mode='))?.slice('--mode='.length) ?? 'extension';
if (requestedMode !== 'extension' && requestedMode !== 'cdp') {
    throw new Error(`unsupported development runtime mode: ${requestedMode}`);
}
const mode: DevelopmentMode = requestedMode;

const configuredLockDir = [
    process.env.RPA_DEV_RUNTIME_LOCK_DIR,
    process.env.RPA_DEV_CDP_LOCK_DIR,
].find((value) => typeof value === 'string' && value.length > 0);
const lockDir = path.resolve(configuredLockDir ?? path.join(root, '.dev', 'dev-runtime.lock'));
const dataRoot = resolveDevDataRoot(root);
const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const agentRoot = path.join(root, 'app', 'agent');
const agentTsxLoader = path.join(agentRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs');
const esbuildCommand = path.join(root, 'app', 'agent', 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
const runnerWatchArgs = [
    '../../packages/agent/runner/src/hotreload/entry.ts',
    '--bundle',
    '--format=esm',
    '--platform=node',
    '--packages=external',
    '--outfile=.runner-dist/plugin.mjs',
    '--sourcemap',
    '--watch',
];
const watchedPaths = [
    'app/extension/src',
    'app/extension/manifest.json',
    'app/extension/build.mjs',
    'app/extension/newtab.html',
].map((entry) => path.join(root, entry)).filter(existsSync);

let instanceLock: InstanceLock | null = null;
let activeBuild: ChildProcess | null = null;
let runnerWatch: ChildProcess | null = null;
let agent: ChildProcess | null = null;
let timer: NodeJS.Timeout | null = null;
let building = false;
let rebuildQueued = false;
let stopping = false;
let shutdownPromise: Promise<void> | null = null;
const watchers: FSWatcher[] = [];

const closeWatchers = (): void => {
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
    for (const watcher of watchers.splice(0)) {watcher.close();}
};

const shutdown = (signal: NodeJS.Signals = 'SIGTERM', exitCode = 0): Promise<void> => {
    if (shutdownPromise) {return shutdownPromise;}
    stopping = true;
    rebuildQueued = false;
    closeWatchers();
    shutdownPromise = (async () => {
        const children = [activeBuild, runnerWatch, agent]
            .filter((child): child is ChildProcess => child !== null);
        await Promise.all(children.map(async (child) => {
            await terminateProcessTree(child, {signal, killAfterMs: 3000});
        }));
        activeBuild = null;
        runnerWatch = null;
        agent = null;
        instanceLock?.release();
        instanceLock = null;
        process.exitCode = exitCode;
    })();
    return shutdownPromise;
};

const runCommand = async (args: string[]): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
        const child = spawnManagedProcess(pnpmCommand, args, {
            cwd: root,
            stdio: 'inherit',
            shell: process.platform === 'win32',
        });
        activeBuild = child;
        child.once('error', (error) => {
            if (activeBuild === child) {activeBuild = null;}
            reject(error);
        });
        child.once('exit', (code, signal) => {
            if (activeBuild === child) {activeBuild = null;}
            if (code === 0) {
                resolve();
                return;
            }
            reject(new Error(`command failed: pnpm ${args.join(' ')} code=${String(code)} signal=${String(signal)}`));
        });
    });
};

const shouldRebuildAgain = (): boolean => rebuildQueued && !stopping;

const rebuild = async (): Promise<void> => {
    if (building) {
        rebuildQueued = true;
        return;
    }
    building = true;
    try {
        do {
            rebuildQueued = false;
            await runCommand(['build:extension']);
            if (agent && !stopping) {
                console.info('[rpa-dev] extension build changed; restarting agent');
                await restartAgent();
            }
        } while (shouldRebuildAgain());
    } catch (error) {
        if (!stopping) {console.error('[rpa-dev] extension rebuild failed', error);}
    } finally {
        building = false;
    }
};

const scheduleRebuild = (): void => {
    if (stopping) {return;}
    if (timer) {clearTimeout(timer);}
    timer = setTimeout(() => {
        timer = null;
        void rebuild();
    }, 180);
};

const monitorChild = (
    child: ChildProcess,
    label: string,
    isCurrent: () => boolean = () => true,
): void => {
    child.once('error', (error) => {
        if (stopping || !isCurrent()) {return;}
        console.error(`[rpa-dev] ${label} failed to start`, error);
        void shutdown('SIGTERM', 1);
    });
    child.once('exit', (code, signal) => {
        if (stopping || !isCurrent()) {return;}
        console.error(`[rpa-dev] ${label} exited`, {code, signal});
        void shutdown('SIGTERM', signal ? 1 : (code ?? 1));
    });
};

const startAgent = (): void => {
    const {RPA_BROWSER_MODE: _ignoredBrowserMode, ...baseEnv} = process.env;
    const child = spawnManagedProcess(process.execPath, ['--import', agentTsxLoader, 'src/entrypoints/agent.ts'], {
        cwd: agentRoot,
        env: {
            ...baseEnv,
            RPA_DATA_ROOT: dataRoot,
            RPA_EXTENSION_AUTO_RELOAD: 'false',
            ...(mode === 'cdp' ? {RPA_BROWSER_MODE: 'cdp'} : {}),
        },
        stdio: 'inherit',
    });
    agent = child;
    monitorChild(child, 'agent', () => agent === child);
};

const restartAgent = async (): Promise<void> => {
    const previous = agent;
    agent = null;
    if (previous) {
        await terminateProcessTree(previous, {signal: 'SIGTERM', killAfterMs: 3000});
    }
    if (!stopping) {startAgent();}
};

const main = async (): Promise<void> => {
    try {
        mkdirSync(dataRoot, {recursive: true});
        instanceLock = await acquireInstanceLock({lockDir});
        await runCommand(['build:extension']);
        await runCommand(['--filter', './app/agent', 'test:runner:bundle']);

        runnerWatch = spawnManagedProcess(esbuildCommand, runnerWatchArgs, {
            cwd: path.join(root, 'app', 'agent'),
            stdio: 'inherit',
            shell: process.platform === 'win32',
        });
        monitorChild(runnerWatch, 'runner bundle watcher');

        startAgent();

        for (const target of watchedPaths) {
            watchers.push(watch(target, {recursive: true}, scheduleRebuild));
        }
        console.info(`[rpa-dev] ${mode} runtime starting (dataRoot=${dataRoot}); waiting for agent readiness`);
    } catch (error) {
        console.error('[rpa-dev] startup failed:', error instanceof Error ? error.message : String(error));
        await shutdown('SIGTERM', 1);
    }
};

const beginSignalShutdown = (signal: NodeJS.Signals): void => {
    if (stopping) {return;}
    console.info(`[rpa-dev] shutdown requested: ${signal}`);
    void shutdown('SIGTERM', 0)
        .then(() => {console.info('[rpa-dev] stopped');})
        .catch((error: unknown) => {
            console.error('[rpa-dev] shutdown failed:', error instanceof Error ? error.message : String(error));
            process.exitCode = 1;
        });
};

process.once('exit', () => {
    terminateProcessTreeSync(activeBuild);
    terminateProcessTreeSync(runnerWatch);
    terminateProcessTreeSync(agent);
    instanceLock?.release();
});
process.on('SIGINT', () => {beginSignalShutdown('SIGINT');});
process.on('SIGTERM', () => {beginSignalShutdown('SIGTERM');});

await main();
