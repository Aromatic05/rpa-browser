import type { CanvasDraft, PageIdentity } from '../types.js';
import { MSG } from '../../shared/protocol.js';

export type SessionDraftKey = string;

export type StoredSessionDraft = Readonly<{
    draft: CanvasDraft;
    /** Artifact revision the draft was created from. A restored draft must use
     * this revision as its CAS base; it may never inherit a newer revision from
     * a later open. */
    baseArtifactRevision: string | null;
}>;

export type SessionStorageLike = {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<void>;
    remove: (key: string) => Promise<void>;
};

export type ChromeSessionStorageArea = {
    get: (key: string) => Promise<Record<string, unknown>>;
    set: (items: Record<string, unknown>) => Promise<void>;
    remove: (key: string) => Promise<void>;
};

export type RuntimeSessionStorageReply = {
    ok: boolean;
    value?: unknown;
    error?: string;
};

export type RuntimeSessionStorageSender = (
    message: Record<string, unknown>,
) => Promise<RuntimeSessionStorageReply>;

export type SessionStore = {
    saveDraft: (
        key: SessionDraftKey,
        draft: CanvasDraft,
        pageIdentity: PageIdentity,
        baseArtifactRevision: string | null,
    ) => Promise<void>;
    loadDraft: (key: SessionDraftKey, expectedPage: PageIdentity) => Promise<StoredSessionDraft | null>;
    clearDraft: (key: SessionDraftKey) => Promise<void>;
};

const KEY_PREFIX = 'rpa.entity_rules.annotator.draft:';

type StoredEntry = {
    version: 2;
    pageIdentity: PageIdentity;
    draft: CanvasDraft;
    baseArtifactRevision: string | null;
    savedAt: number;
};

const isPageIdentity = (value: unknown): value is PageIdentity => {
    if (!value || typeof value !== 'object') {return false;}
    const record = value as Record<string, unknown>;
    return (
        typeof record.workspaceName === 'string' &&
        typeof record.tabName === 'string' &&
        typeof record.url === 'string'
    );
};

const isStoredEntry = (value: unknown): value is StoredEntry => {
    if (!value || typeof value !== 'object') {return false;}
    const record = value as Record<string, unknown>;
    return record.version === 2
        && isPageIdentity(record.pageIdentity)
        && !!record.draft
        && (record.baseArtifactRevision === null || typeof record.baseArtifactRevision === 'string')
        && typeof record.savedAt === 'number';
};

const samePage = (a: PageIdentity, b: PageIdentity): boolean =>
    a.workspaceName === b.workspaceName &&
    a.tabName === b.tabName &&
    a.url === b.url;

export const composeKey = (parts: {
    workspaceName: string;
    tabName: string;
    pageIdentity: PageIdentity;
    profileName: string | null;
}): SessionDraftKey => {
    const profile = parts.profileName || '__none__';
    return [
        KEY_PREFIX,
        parts.workspaceName,
        parts.tabName,
        parts.pageIdentity.url,
        profile,
    ].join('|');
};

export const createSessionStore = (storage: SessionStorageLike): SessionStore => {
    const mutations = new Map<string, Promise<void>>();
    const mutate = async (key: string, operation: () => Promise<void>): Promise<void> => {
        const previous = mutations.get(key) ?? Promise.resolve();
        const next = previous.then(operation, operation);
        mutations.set(key, next);
        try {
            await next;
        } finally {
            if (mutations.get(key) === next) {mutations.delete(key);}
        }
    };
    const waitForMutations = async (key: string): Promise<void> => {
        await mutations.get(key);
    };

    return {
    saveDraft: async (key, draft, pageIdentity, baseArtifactRevision) => {
        const entry: StoredEntry = {
            version: 2,
            pageIdentity,
            draft: JSON.parse(JSON.stringify(draft)) as CanvasDraft,
            baseArtifactRevision,
            savedAt: Date.now(),
        };
        await mutate(key, async () => {await storage.set(key, entry);});
    },
    loadDraft: async (key, expectedPage) => {
        await waitForMutations(key);
        const raw = await storage.get(key);
        if (!isStoredEntry(raw)) {return null;}
        if (!samePage(raw.pageIdentity, expectedPage)) {return null;}
        return {
            draft: JSON.parse(JSON.stringify(raw.draft)) as CanvasDraft,
            baseArtifactRevision: raw.baseArtifactRevision,
        };
    },
    clearDraft: async (key) => {
        await mutate(key, async () => {await storage.remove(key);});
    },
    };
};

export const createChromeSessionStorage = (
    area: ChromeSessionStorageArea,
): SessionStorageLike => ({
    get: async (key) => (await area.get(key))[key] ?? null,
    set: async (key, value) => {
        await area.set({[key]: value});
    },
    remove: async (key) => {
        await area.remove(key);
    },
});

export const createRuntimeSessionStorage = (
    sendMessage: RuntimeSessionStorageSender,
): SessionStorageLike => {
    const request = async (
        operation: 'get' | 'set' | 'remove',
        key: string,
        value?: unknown,
    ): Promise<RuntimeSessionStorageReply> => {
        const reply = await sendMessage({
            type: MSG.ANNOTATOR_SESSION_STORAGE,
            operation,
            key,
            ...(operation === 'set' ? {value} : {}),
        });
        if (!reply?.ok) {
            throw new Error(reply?.error || 'annotator session storage request failed');
        }
        return reply;
    };
    return {
        get: async (key) => (await request('get', key)).value ?? null,
        set: async (key, value) => {
            await request('set', key, value);
        },
        remove: async (key) => {
            await request('remove', key);
        },
    };
};
