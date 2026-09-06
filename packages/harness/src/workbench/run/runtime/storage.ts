import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {DslBreakpoint} from '@rpa/executor/debug';

export type FrozenRunLaunchSpec = Readonly<{
    schema: 'rpa.workbench.run-launch';
    version: 1;
    runId: string;
    automationName: string;
    automationRevision: string;
    source: string;
    input: Readonly<Record<string, unknown>>;
    breakpoints: readonly DslBreakpoint[];
}>;

export type RunLaunchStorage = Readonly<{
    list: () => readonly string[];
    load: (runId: string) => FrozenRunLaunchSpec | null;
    save: (spec: FrozenRunLaunchSpec) => void;
    delete: (runId: string) => void;
}>;

export class RunLaunchStorageError extends Error {
    readonly code = 'ERR_RUN_LAUNCH_STORAGE';

    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'RunLaunchStorageError';
    }
}

export type CreateRunLaunchStorageOptions = Readonly<{
    workspace: string;
    dataDir?: string;
}>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

const isBreakpoint = (value: unknown): value is DslBreakpoint => {
    if (!isRecord(value) || typeof value.line !== 'number') {return false;}
    return value.condition === undefined || typeof value.condition === 'object';
};

const parseSpec = (runId: string, value: unknown): FrozenRunLaunchSpec => {
    if (!isRecord(value)
        || value.schema !== 'rpa.workbench.run-launch'
        || value.version !== 1
        || value.runId !== runId
        || typeof value.automationName !== 'string'
        || typeof value.automationRevision !== 'string'
        || typeof value.source !== 'string'
        || !isRecord(value.input)
        || !Array.isArray(value.breakpoints)
        || !value.breakpoints.every(isBreakpoint)) {
        throw new RunLaunchStorageError(`invalid frozen Run launch spec: ${runId}`);
    }
    return structuredClone(value) as FrozenRunLaunchSpec;
};

const createInMemoryRunLaunchStorage = (): RunLaunchStorage => {
    const specs = new Map<string, FrozenRunLaunchSpec>();
    return {
        list: () => Object.freeze([...specs.keys()].sort()),
        load: (runId) => specs.has(runId) ? structuredClone(specs.get(runId)!) : null,
        save: (spec) => {specs.set(spec.runId, structuredClone(spec));},
        delete: (runId) => {specs.delete(runId);},
    };
};

const readJson = (filePath: string): unknown | null => {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {return null;}
        throw new RunLaunchStorageError(`failed to read frozen Run launch spec: ${filePath}`, {cause: error});
    }
};

const atomicWriteJson = (filePath: string, value: unknown): void => {
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, {recursive: true});
    const temporary = path.join(directory, `.tmp-${crypto.randomUUID()}.json`);
    try {
        fs.writeFileSync(temporary, JSON.stringify(value), 'utf8');
        fs.renameSync(temporary, filePath);
    } catch (error) {
        try {fs.rmSync(temporary, {force: true});} catch { /* best-effort cleanup */ }
        throw new RunLaunchStorageError(`failed to persist frozen Run launch spec: ${filePath}`, {cause: error});
    }
};

const createFileSystemRunLaunchStorage = (root: string): RunLaunchStorage => {
    const directory = path.resolve(root);
    fs.mkdirSync(directory, {recursive: true});
    const filePath = (runId: string): string => path.join(directory, `${encodeURIComponent(runId)}.json`);
    return {
        list: () => fs.readdirSync(directory)
            .filter((file) => file.endsWith('.json') && !file.startsWith('.tmp-'))
            .map((file) => decodeURIComponent(file.slice(0, -'.json'.length)))
            .sort(),
        load: (runId) => {
            const raw = readJson(filePath(runId));
            return raw === null ? null : parseSpec(runId, raw);
        },
        save: (spec) => {atomicWriteJson(filePath(spec.runId), spec);},
        delete: (runId) => {
            try {fs.rmSync(filePath(runId), {force: true});} catch (error) {
                throw new RunLaunchStorageError(`failed to delete frozen Run launch spec: ${filePath(runId)}`, {cause: error});
            }
        },
    };
};

export const createRunLaunchStorage = (
    options: CreateRunLaunchStorageOptions,
): RunLaunchStorage => options.dataDir
    ? createFileSystemRunLaunchStorage(path.join(
        options.dataDir,
        'workspaces',
        encodeURIComponent(options.workspace),
        'runs',
        'launch',
    ))
    : createInMemoryRunLaunchStorage();
