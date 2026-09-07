import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {RunEvent} from './contracts';

export type RunEventStorage = Readonly<{
    list: () => readonly string[];
    load: (runId: string) => readonly RunEvent[];
    append: (event: RunEvent) => void;
}>;

export class RunEventStorageError extends Error {
    readonly code = 'ERR_RUN_HISTORY_STORAGE';

    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'RunEventStorageError';
    }
}

export type CreateRunEventStorageOptions = Readonly<{
    workspace: string;
    dataDir?: string;
}>;

const cloneEvents = (events: readonly RunEvent[]): readonly RunEvent[] =>
    Object.freeze(structuredClone(events));

const appendChecked = (current: readonly RunEvent[], event: RunEvent): RunEvent[] => {
    const expected = current.length === 0 ? 1 : current[current.length - 1].sequence + 1;
    if (event.sequence !== expected) {
        throw new RunEventStorageError(
            `run event persistence sequence mismatch for ${event.runId}: expected ${expected}, got ${event.sequence}`,
        );
    }
    return [...current, structuredClone(event)];
};

const createInMemoryRunEventStorage = (): RunEventStorage => {
    const logs = new Map<string, RunEvent[]>();
    return {
        list: () => Object.freeze([...logs.keys()].sort()),
        load: (runId) => cloneEvents(logs.get(runId) ?? []),
        append: (event) => {logs.set(event.runId, appendChecked(logs.get(event.runId) ?? [], event));},
    };
};

const readJson = (filePath: string): unknown | null => {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {return null;}
        throw new RunEventStorageError(`failed to read Run history: ${filePath}`, {cause: error});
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
        throw new RunEventStorageError(`failed to persist Run history: ${filePath}`, {cause: error});
    }
};

const createFileSystemRunEventStorage = (root: string): RunEventStorage => {
    const directory = path.resolve(root);
    fs.mkdirSync(directory, {recursive: true});
    const runDirectory = (runId: string): string => path.join(directory, encodeURIComponent(runId));
    const sequenceName = (sequence: number): string => `${String(sequence).padStart(12, '0')}.json`;
    const eventFiles = (runId: string): string[] => {
        const target = runDirectory(runId);
        try {
            return fs.readdirSync(target)
                .filter((file) => /^\d{12}\.json$/u.test(file))
                .sort();
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {return [];}
            throw new RunEventStorageError(`failed to list Run history: ${target}`, {cause: error});
        }
    };
    const load = (runId: string): readonly RunEvent[] => {
        const target = runDirectory(runId);
        const events: RunEvent[] = [];
        for (const [index, file] of eventFiles(runId).entries()) {
            const raw = readJson(path.join(target, file));
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)
                || (raw as Record<string, unknown>).runId !== runId
                || typeof (raw as Record<string, unknown>).sequence !== 'number'
                || typeof (raw as Record<string, unknown>).occurredAt !== 'number'
                || typeof (raw as Record<string, unknown>).kind !== 'string') {
                throw new RunEventStorageError(`invalid Run event: ${path.join(target, file)}`);
            }
            const event = structuredClone(raw) as RunEvent;
            const expected = index + 1;
            if (event.sequence !== expected || file !== sequenceName(expected)) {
                throw new RunEventStorageError(
                    `run event persistence sequence mismatch for ${runId}: expected ${expected}, got ${event.sequence}`,
                );
            }
            events.push(event);
        }
        return cloneEvents(events);
    };
    return {
        list: () => fs.readdirSync(directory, {withFileTypes: true})
            .filter((entry) => entry.isDirectory())
            .map((entry) => decodeURIComponent(entry.name))
            .sort(),
        load,
        append: (event) => {
            const target = runDirectory(event.runId);
            const existing = eventFiles(event.runId);
            const expected = existing.length + 1;
            if (event.sequence !== expected) {
                throw new RunEventStorageError(
                    `run event persistence sequence mismatch for ${event.runId}: expected ${expected}, got ${event.sequence}`,
                );
            }
            const filePath = path.join(target, sequenceName(event.sequence));
            if (fs.existsSync(filePath)) {
                throw new RunEventStorageError(`run event already exists: ${filePath}`);
            }
            atomicWriteJson(filePath, event);
        },
    };
};

export const createRunEventStorage = (
    options: CreateRunEventStorageOptions,
): RunEventStorage => options.dataDir
    ? createFileSystemRunEventStorage(path.join(
        options.dataDir,
        'workspaces',
        encodeURIComponent(options.workspace),
        'runs',
        'events',
    ))
    : createInMemoryRunEventStorage();
