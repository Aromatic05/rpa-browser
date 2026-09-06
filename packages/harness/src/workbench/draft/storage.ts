import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type WorkbenchDraftStorage = Readonly<{
    load: (key: string) => unknown | null;
    save: (key: string, value: unknown) => void;
    delete: (key: string) => void;
}>;

export class WorkbenchDraftStorageError extends Error {
    readonly code = 'ERR_WORKBENCH_DRAFT_STORAGE';

    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'WorkbenchDraftStorageError';
    }
}

export type CreateWorkbenchDraftStorageOptions = Readonly<{
    workspace: string;
    dataDir?: string;
}>;

const createInMemoryDraftStorage = (): WorkbenchDraftStorage => {
    const records = new Map<string, unknown>();
    return {
        load: (key) => records.has(key) ? structuredClone(records.get(key)) : null,
        save: (key, value) => {records.set(key, structuredClone(value));},
        delete: (key) => {records.delete(key);},
    };
};

const parseStoredJson = (filePath: string): unknown | null => {
    let source: string;
    try {
        source = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {return null;}
        throw new WorkbenchDraftStorageError(`failed to read Workbench draft: ${filePath}`, {cause: error});
    }
    try {
        return JSON.parse(source) as unknown;
    } catch (error) {
        throw new WorkbenchDraftStorageError(`corrupt Workbench draft: ${filePath}`, {cause: error});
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
        try {fs.rmSync(temporary, {force: true});} catch { /* best-effort temp cleanup */ }
        throw new WorkbenchDraftStorageError(`failed to persist Workbench draft: ${filePath}`, {cause: error});
    }
};

const createFileSystemDraftStorage = (directory: string): WorkbenchDraftStorage => {
    const root = path.resolve(directory);
    fs.mkdirSync(root, {recursive: true});
    const filePath = (key: string): string => path.join(root, `${encodeURIComponent(key)}.json`);
    return {
        load: (key) => parseStoredJson(filePath(key)),
        save: (key, value) => {atomicWriteJson(filePath(key), value);},
        delete: (key) => {
            try {fs.rmSync(filePath(key), {force: true});} catch (error) {
                throw new WorkbenchDraftStorageError(`failed to delete Workbench draft: ${filePath(key)}`, {cause: error});
            }
        },
    };
};

export const createWorkbenchDraftStorage = (
    options: CreateWorkbenchDraftStorageOptions,
): WorkbenchDraftStorage => {
    if (!options.dataDir) {return createInMemoryDraftStorage();}
    return createFileSystemDraftStorage(path.join(
        options.dataDir,
        'workspaces',
        encodeURIComponent(options.workspace),
        'drafts',
    ));
};
