import type {WorkbenchDraftStorage} from '../draft';
import {createWorkbenchDraftStorage} from '../draft';

export type UntitledProgramDraft = Readonly<{
    source: string;
    updatedAt: number;
}>;

export type UntitledProgramDraftService = Readonly<{
    read: () => UntitledProgramDraft;
    update: (source: string) => UntitledProgramDraft;
    discard: () => UntitledProgramDraft;
}>;

export type CreateUntitledProgramDraftServiceOptions = Readonly<{
    workspace: string;
    dataDir?: string;
    draftStorage?: WorkbenchDraftStorage;
    now?: () => number;
}>;

type PersistedUntitledProgramDraft = Readonly<{
    schema: 'rpa.workbench.untitled-program-draft';
    version: 1;
    workspaceName: string;
    source: string;
    updatedAt: number;
}>;

const DRAFT_KEY = 'script:untitled';

const parseDraft = (
    workspace: string,
    value: unknown,
): PersistedUntitledProgramDraft | null => {
    if (value === null) {return null;}
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('invalid persisted Untitled Script draft');
    }
    const record = value as Record<string, unknown>;
    if (record.schema !== 'rpa.workbench.untitled-program-draft'
        || record.version !== 1
        || record.workspaceName !== workspace
        || typeof record.source !== 'string'
        || typeof record.updatedAt !== 'number'
        || !Number.isFinite(record.updatedAt)) {
        throw new Error('invalid persisted Untitled Script draft');
    }
    return structuredClone(record) as PersistedUntitledProgramDraft;
};

export const createUntitledProgramDraftService = (
    options: CreateUntitledProgramDraftServiceOptions,
): UntitledProgramDraftService => {
    const now = options.now ?? Date.now;
    const storage = options.draftStorage ?? createWorkbenchDraftStorage({
        workspace: options.workspace,
        dataDir: options.dataDir,
    });
    const empty = (): UntitledProgramDraft => Object.freeze({source: '', updatedAt: 0});
    const read = (): UntitledProgramDraft => {
        const record = parseDraft(options.workspace, storage.load(DRAFT_KEY));
        return record
            ? Object.freeze({source: record.source, updatedAt: record.updatedAt})
            : empty();
    };
    const update = (source: string): UntitledProgramDraft => {
        if (source.length === 0) {
            storage.delete(DRAFT_KEY);
            return empty();
        }
        const record: PersistedUntitledProgramDraft = {
            schema: 'rpa.workbench.untitled-program-draft',
            version: 1,
            workspaceName: options.workspace,
            source,
            updatedAt: now(),
        };
        storage.save(DRAFT_KEY, record);
        return Object.freeze({source, updatedAt: record.updatedAt});
    };
    const discard = (): UntitledProgramDraft => {
        storage.delete(DRAFT_KEY);
        return empty();
    };
    return {read, update, discard};
};
