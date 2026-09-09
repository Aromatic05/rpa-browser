import type {ComposerMode} from './composer.js';
import {
    EMPTY_TAB_PREFERENCES,
    normalizeTabPreferences,
    type WorkbenchTabPreferences,
} from './documents.js';
import {chromeLocalStorage} from './chromeStorage.js';
import type {WorkbenchStagedAttachmentReference} from './attachmentStaging.js';

export const WORKBENCH_DEFAULT_WIDTH = 520;
export const WORKBENCH_MIN_WIDTH = 360;
export const WORKBENCH_MAX_WIDTH = 820;

export const clampWorkbenchWidth = (width: number): number =>
    Math.min(WORKBENCH_MAX_WIDTH, Math.max(WORKBENCH_MIN_WIDTH, Math.round(width)));

export type WorkbenchPresentationPreferences = Readonly<{
    tabs: WorkbenchTabPreferences;
    width: number;
    activeDocumentId?: string;
    composerMode: ComposerMode;
    drafts: Readonly<Record<string, string>>;
    attachmentDrafts: Readonly<Record<string, readonly WorkbenchStagedAttachmentReference[]>>;
}>;

export const EMPTY_WORKBENCH_PRESENTATION: WorkbenchPresentationPreferences = Object.freeze({
    tabs: EMPTY_TAB_PREFERENCES,
    width: WORKBENCH_DEFAULT_WIDTH,
    composerMode: 'agent',
    drafts: Object.freeze({}),
    attachmentDrafts: Object.freeze({}),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim().length > 0 ? value : undefined;

const normalizeComposerMode = (value: unknown): ComposerMode =>
    value === 'build' || value === 'run' ? value : 'agent';

const normalizeDrafts = (value: unknown): Readonly<Record<string, string>> => {
    if (!isRecord(value)) {return Object.freeze({});}
    const drafts: Record<string, string> = {};
    for (const [key, draft] of Object.entries(value)) {
        if (key.trim().length === 0 || typeof draft !== 'string' || draft.length === 0) {continue;}
        drafts[key] = draft;
    }
    return Object.freeze(drafts);
};

const normalizeStagedAttachment = (value: unknown): WorkbenchStagedAttachmentReference | null => {
    if (!isRecord(value)) {return null;}
    const stageId = nonEmptyString(value.stageId);
    const attachmentId = nonEmptyString(value.attachmentId);
    const name = nonEmptyString(value.name);
    const mediaType = nonEmptyString(value.mediaType);
    const kind = value.kind;
    const size = value.size;
    if (!stageId || !attachmentId || !name || !mediaType || (kind !== 'text' && kind !== 'image')) {return null;}
    if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {return null;}
    return Object.freeze({stageId, attachmentId, name, mediaType, kind, size});
};

const normalizeAttachmentDrafts = (
    value: unknown,
): Readonly<Record<string, readonly WorkbenchStagedAttachmentReference[]>> => {
    if (!isRecord(value)) {return Object.freeze({});}
    const drafts: Record<string, readonly WorkbenchStagedAttachmentReference[]> = {};
    for (const [key, raw] of Object.entries(value)) {
        if (!key.trim() || !Array.isArray(raw)) {continue;}
        const references = raw
            .slice(0, 8)
            .map(normalizeStagedAttachment)
            .filter((entry): entry is WorkbenchStagedAttachmentReference => entry !== null);
        if (references.length > 0) {drafts[key] = Object.freeze(references);}
    }
    return Object.freeze(drafts);
};

/**
 * Accepts both the current presentation schema and the old flat
 * WorkbenchTabPreferences payload. Runtime Run/Resource existence is never
 * restored from this object; activeDocumentId is only a presentation wish.
 */
export const normalizeWorkbenchPresentation = (value: unknown): WorkbenchPresentationPreferences => {
    if (!isRecord(value)) {return EMPTY_WORKBENCH_PRESENTATION;}
    const tabs = normalizeTabPreferences(isRecord(value.tabs) ? value.tabs : value);
    const width = typeof value.width === 'number' && Number.isFinite(value.width)
        ? clampWorkbenchWidth(value.width)
        : WORKBENCH_DEFAULT_WIDTH;
    return Object.freeze({
        tabs,
        width,
        ...(nonEmptyString(value.activeDocumentId) === undefined
            ? {}
            : {activeDocumentId: nonEmptyString(value.activeDocumentId)}),
        composerMode: normalizeComposerMode(value.composerMode),
        drafts: normalizeDrafts(value.drafts),
        attachmentDrafts: normalizeAttachmentDrafts(value.attachmentDrafts),
    });
};

const MAX_REMEMBERED_TABS = 128;

const boundedPresentation = (preferences: WorkbenchPresentationPreferences): WorkbenchPresentationPreferences => {
    const normalized = normalizeWorkbenchPresentation(preferences);
    const order = normalized.tabs.order.slice(-MAX_REMEMBERED_TABS);
    const keep = new Set(order);
    return normalizeWorkbenchPresentation({
        ...normalized,
        tabs: {
            order,
            pinned: normalized.tabs.pinned.filter((id) => keep.has(id)),
            ...(normalized.tabs.activeChatId === undefined ? {} : {activeChatId: normalized.tabs.activeChatId}),
        },
    });
};

export type WorkbenchPresentationPersistence = Readonly<{
    read: () => Promise<unknown>;
    write: (preferences: WorkbenchPresentationPreferences) => Promise<void>;
}>;

export type WorkbenchPresentationStore = Readonly<{
    read: () => Promise<WorkbenchPresentationPreferences>;
    write: (preferences: WorkbenchPresentationPreferences) => Promise<void>;
}>;

export type WorkbenchPresentationMutation = (
    preferences: WorkbenchPresentationPreferences,
) => WorkbenchPresentationPreferences;

export type WorkbenchPresentationController = Readonly<{
    current(): WorkbenchPresentationPreferences;
    isLoaded(): boolean;
    mutate(mutation: WorkbenchPresentationMutation): WorkbenchPresentationPreferences;
    load(): Promise<Readonly<{
        preferences: WorkbenchPresentationPreferences;
        hydrated: boolean;
    }>>;
}>;

/**
 * Owns presentation hydration and mutations around the durable store. Mutations
 * issued while the initial read is pending are replayed over the stored value;
 * if the read fails, the already-visible local intent wins and is persisted.
 */
export const createWorkbenchPresentationController = (
    store?: WorkbenchPresentationStore,
    initial: WorkbenchPresentationPreferences = EMPTY_WORKBENCH_PRESENTATION,
): WorkbenchPresentationController => {
    let preferences = initial;
    let loaded = store === undefined;
    let pending: WorkbenchPresentationMutation[] = [];
    let loading: Promise<Readonly<{preferences: WorkbenchPresentationPreferences; hydrated: boolean}>> | null = null;

    const persist = (): void => {
        if (!store || !loaded) {return;}
        void store.write(preferences).catch(() => undefined);
    };
    const mutate = (mutation: WorkbenchPresentationMutation): WorkbenchPresentationPreferences => {
        preferences = mutation(preferences);
        if (!loaded) {pending.push(mutation);}
        else {persist();}
        return preferences;
    };
    const load = (): Promise<Readonly<{preferences: WorkbenchPresentationPreferences; hydrated: boolean}>> => {
        if (!store) {return Promise.resolve({preferences, hydrated: false});}
        if (loaded) {return Promise.resolve({preferences, hydrated: true});}
        loading ??= (async () => {
            try {
                let next = await store.read();
                const queued = pending;
                pending = [];
                for (const mutation of queued) {next = mutation(next);}
                preferences = next;
                loaded = true;
                if (queued.length > 0) {persist();}
                return {preferences, hydrated: true};
            } catch {
                pending = [];
                loaded = true;
                persist();
                return {preferences, hydrated: false};
            }
        })().finally(() => {loading = null;});
        return loading;
    };

    return Object.freeze({
        current: () => preferences,
        isLoaded: () => loaded,
        mutate,
        load,
    });
};

/**
 * Serialization/coalescing lives in the store, not in individual UI callers.
 * While one physical write is pending, later presentation intents replace the
 * queued value. Every caller waits for the same drain and therefore cannot let
 * an older completion overwrite a newer state.
 */
export const createWorkbenchPresentationStore = (
    persistence: WorkbenchPresentationPersistence,
): WorkbenchPresentationStore => {
    let queued: WorkbenchPresentationPreferences | null = null;
    let draining: Promise<void> | null = null;

    const drain = async (): Promise<void> => {
        while (queued !== null) {
            const next = queued;
            queued = null;
            await persistence.write(next);
        }
    };

    return Object.freeze({
        read: async () => normalizeWorkbenchPresentation(await persistence.read()),
        write: (preferences) => {
            queued = boundedPresentation(preferences);
            draining ??= drain().finally(() => {draining = null;});
            return draining;
        },
    });
};

const STORAGE_PREFIX = 'rpaWorkbenchPresentation:';
const LEGACY_STORAGE_PREFIX = 'rpaWorkbenchTabs:';

export const createChromeWorkbenchPresentationStore = (workspace: string): WorkbenchPresentationStore => {
    const key = `${STORAGE_PREFIX}${encodeURIComponent(workspace)}`;
    const legacyKey = `${LEGACY_STORAGE_PREFIX}${encodeURIComponent(workspace)}`;
    const storage = chromeLocalStorage();
    return createWorkbenchPresentationStore({
        read: async () => {
            const stored = await storage.get([key, legacyKey]);
            return stored[key] ?? stored[legacyKey] ?? null;
        },
        write: async (preferences) => {
            await storage.set({[key]: preferences});
        },
    });
};

export const withPresentationTabs = (
    preferences: WorkbenchPresentationPreferences,
    tabs: WorkbenchTabPreferences,
): WorkbenchPresentationPreferences => Object.freeze({...preferences, tabs});

export const rememberPresentationWidth = (
    preferences: WorkbenchPresentationPreferences,
    width: number,
): WorkbenchPresentationPreferences => Object.freeze({...preferences, width: clampWorkbenchWidth(width)});

export const rememberPresentationDocument = (
    preferences: WorkbenchPresentationPreferences,
    activeDocumentId: string,
): WorkbenchPresentationPreferences => Object.freeze({...preferences, activeDocumentId});

export const rememberPresentationComposerMode = (
    preferences: WorkbenchPresentationPreferences,
    composerMode: ComposerMode,
): WorkbenchPresentationPreferences => Object.freeze({...preferences, composerMode});

export const rememberPresentationDraft = (
    preferences: WorkbenchPresentationPreferences,
    key: string,
    draft: string,
): WorkbenchPresentationPreferences => {
    const drafts = draft.length === 0
        ? Object.fromEntries(Object.entries(preferences.drafts).filter(([entryKey]) => entryKey !== key))
        : {...preferences.drafts, [key]: draft};
    return Object.freeze({...preferences, drafts: Object.freeze(drafts)});
};

export const rememberPresentationAttachmentDraft = (
    preferences: WorkbenchPresentationPreferences,
    key: string,
    attachments: readonly WorkbenchStagedAttachmentReference[],
): WorkbenchPresentationPreferences => {
    const attachmentDrafts = attachments.length === 0
        ? Object.fromEntries(Object.entries(preferences.attachmentDrafts).filter(([entryKey]) => entryKey !== key))
        : {...preferences.attachmentDrafts, [key]: Object.freeze([...attachments])};
    return Object.freeze({...preferences, attachmentDrafts: Object.freeze(attachmentDrafts)});
};

export const forgetPresentationChatDrafts = (
    preferences: WorkbenchPresentationPreferences,
    chatId: string,
): WorkbenchPresentationPreferences => {
    const prefix = `${chatId}:`;
    const drafts = Object.fromEntries(Object.entries(preferences.drafts).filter(([key]) => !key.startsWith(prefix)));
    const attachmentDrafts = Object.fromEntries(
        Object.entries(preferences.attachmentDrafts).filter(([key]) => !key.startsWith(prefix)),
    );
    return Object.freeze({
        ...preferences,
        drafts: Object.freeze(drafts),
        attachmentDrafts: Object.freeze(attachmentDrafts),
    });
};
