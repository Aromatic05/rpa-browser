import {spawn, spawnSync, type ChildProcess, type SpawnOptions} from 'node:child_process';
import fs from 'node:fs';
import {mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {setTimeout} from 'node:timers';

type LockOwner = Readonly<{
    pid: number;
    startedAt?: string;
}>;

export type InstanceLock = Readonly<{
    lockDir: string;
    pid: number;
    release: () => void;
}>;

type AcquireInstanceLockOptions = Readonly<{
    lockDir: string;
    pid?: number;
    runtimeName?: string;
}>;

type TerminateProcessTreeOptions = Readonly<{
    signal?: NodeJS.Signals;
    killAfterMs?: number;
}>;

const sleep = async (ms: number): Promise<void> => {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
};

const errorCode = (error: unknown): string | undefined => {
    if (typeof error !== 'object' || error === null || !('code' in error)) {return undefined;}
    const code = (error as {code?: unknown}).code;
    return typeof code === 'string' ? code : undefined;
};

const parseLockOwner = (value: unknown): LockOwner | null => {
    if (typeof value !== 'object' || value === null) {return null;}
    const pid = (value as {pid?: unknown}).pid;
    const startedAt = (value as {startedAt?: unknown}).startedAt;
    if (!Number.isInteger(pid) || (pid as number) <= 0) {return null;}
    return {
        pid: pid as number,
        ...(typeof startedAt === 'string' ? {startedAt} : {}),
    };
};

export const isProcessAlive = (pid: number | null | undefined): boolean => {
    if (!Number.isInteger(pid) || !pid || pid <= 0) {return false;}
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return errorCode(error) === 'EPERM';
    }
};

const readLockOwner = async (lockDir: string): Promise<LockOwner | null> => {
    try {
        const raw = await readFile(path.join(lockDir, 'owner.json'), 'utf8');
        return parseLockOwner(JSON.parse(raw) as unknown);
    } catch {
        return null;
    }
};

const lockIsInitializing = async (lockDir: string): Promise<boolean> => {
    try {
        const info = await stat(lockDir);
        return Date.now() - info.mtimeMs < 5000;
    } catch {
        return false;
    }
};

export const acquireInstanceLock = async ({
    lockDir,
    pid = process.pid,
    runtimeName = 'RPA development runtime',
}: AcquireInstanceLockOptions): Promise<InstanceLock> => {
    if (!lockDir) {throw new Error('development runtime lock directory is required');}
    await mkdir(path.dirname(lockDir), {recursive: true});

    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            await mkdir(lockDir);
        } catch (error) {
            if (errorCode(error) !== 'EEXIST') {throw error;}
            const owner = await readLockOwner(lockDir);
            if (owner && isProcessAlive(owner.pid)) {
                const started = owner.startedAt ? `, started ${owner.startedAt}` : '';
                throw new Error(`${runtimeName} is already running (pid ${String(owner.pid)}${started})`, {cause: error});
            }
            if (!owner && await lockIsInitializing(lockDir)) {
                throw new Error(`${runtimeName} is already starting; lock owner is not available yet`, {cause: error});
            }
            await rm(lockDir, {recursive: true, force: true});
            continue;
        }

        const owner: LockOwner = {
            pid,
            startedAt: new Date().toISOString(),
        };
        try {
            await writeFile(path.join(lockDir, 'owner.json'), `${JSON.stringify(owner, null, 2)}\n`, 'utf8');
        } catch (error) {
            await rm(lockDir, {recursive: true, force: true});
            throw error;
        }

        let released = false;
        const release = (): void => {
            if (released) {return;}
            released = true;
            try {
                const raw = fs.readFileSync(path.join(lockDir, 'owner.json'), 'utf8');
                const current = parseLockOwner(JSON.parse(raw) as unknown);
                if (current?.pid !== pid) {return;}
            } catch {
                return;
            }
            fs.rmSync(lockDir, {recursive: true, force: true});
        };
        return {lockDir, pid, release};
    }

    throw new Error(`failed to acquire ${runtimeName} instance lock: ${lockDir}`);
};

const managedProcessDetached = new WeakMap<ChildProcess, boolean>();

export const spawnManagedProcess = (
    command: string,
    args: string[],
    options: SpawnOptions = {},
): ChildProcess => {
    const detached = options.detached ?? process.platform !== 'win32';
    const child = spawn(command, args, {...options, detached});
    managedProcessDetached.set(child, detached);
    return child;
};

const descendantProcessIds = (rootPid: number): number[] => {
    if (process.platform === 'win32') {return [];}
    const result = spawnSync('ps', ['-eo', 'pid=,ppid='], {encoding: 'utf8'});
    if (result.status !== 0) {return [];}
    const childrenByParent = new Map<number, number[]>();
    for (const line of result.stdout.split(/\r?\n/)) {
        const match = line.trim().match(/^(\d+)\s+(\d+)$/);
        if (!match) {continue;}
        const pid = Number(match[1]);
        const parentPid = Number(match[2]);
        const children = childrenByParent.get(parentPid) ?? [];
        children.push(pid);
        childrenByParent.set(parentPid, children);
    }
    const descendants: number[] = [];
    const visit = (pid: number): void => {
        for (const childPid of childrenByParent.get(pid) ?? []) {
            visit(childPid);
            descendants.push(childPid);
        }
    };
    visit(rootPid);
    return descendants;
};

const signalPid = (pid: number, signal: NodeJS.Signals): void => {
    try {
        process.kill(pid, signal);
    } catch (error) {
        if (errorCode(error) !== 'ESRCH') {throw error;}
    }
};

const signalProcessTree = (child: ChildProcess | null | undefined, signal: NodeJS.Signals): void => {
    const pid = child?.pid;
    if (!pid) {return;}
    if (process.platform === 'win32') {
        if (child.exitCode !== null) {return;}
        const args = ['/pid', String(pid), '/t'];
        if (signal === 'SIGKILL') {args.push('/f');}
        spawnSync('taskkill', args, {stdio: 'ignore'});
        return;
    }
    if (managedProcessDetached.get(child) === false) {
        for (const descendantPid of descendantProcessIds(pid)) {signalPid(descendantPid, signal);}
        signalPid(pid, signal);
        return;
    }
    try {
        process.kill(-pid, signal);
    } catch (error) {
        if (errorCode(error) !== 'ESRCH' && child.exitCode === null) {
            try {child.kill(signal);} catch { /* process already exited */ }
        }
    }
};

const isProcessGroupAlive = (pid: number): boolean => {
    if (process.platform === 'win32') {return false;}
    try {
        process.kill(-pid, 0);
        return true;
    } catch (error) {
        return errorCode(error) === 'EPERM';
    }
};

export const terminateProcessTreeSync = (
    child: ChildProcess | null | undefined,
    signal: NodeJS.Signals = 'SIGKILL',
): void => {
    signalProcessTree(child, signal);
};

export const terminateProcessTree = async (
    child: ChildProcess | null | undefined,
    {signal = 'SIGTERM', killAfterMs = 3000}: TerminateProcessTreeOptions = {},
): Promise<void> => {
    const pid = child?.pid;
    if (!pid) {return;}
    if (process.platform === 'win32') {
        if (child.exitCode !== null) {return;}
        let exited = false;
        child.once('exit', () => {exited = true;});
        const hasExited = (): boolean => exited;
        signalProcessTree(child, signal);
        const deadline = Date.now() + killAfterMs;
        while (!hasExited() && Date.now() < deadline) {await sleep(25);}
        if (!hasExited()) {signalProcessTree(child, 'SIGKILL');}
        return;
    }

    if (managedProcessDetached.get(child) === false) {
        const targets = [...descendantProcessIds(pid), pid];
        if (!targets.some(isProcessAlive)) {return;}
        signalProcessTree(child, signal);
        const deadline = Date.now() + killAfterMs;
        while (targets.some(isProcessAlive) && Date.now() < deadline) {await sleep(25);}
        if (targets.some(isProcessAlive)) {
            for (const targetPid of targets) {signalPid(targetPid, 'SIGKILL');}
        }
        return;
    }

    if (!isProcessGroupAlive(pid)) {return;}
    signalProcessTree(child, signal);
    const deadline = Date.now() + killAfterMs;
    while (isProcessGroupAlive(pid) && Date.now() < deadline) {await sleep(25);}
    if (isProcessGroupAlive(pid)) {
        signalProcessTree(child, 'SIGKILL');
        const killDeadline = Date.now() + Math.min(killAfterMs, 1000);
        while (isProcessGroupAlive(pid) && Date.now() < killDeadline) {await sleep(25);}
    }
};
