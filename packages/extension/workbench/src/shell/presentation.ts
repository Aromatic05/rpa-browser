import type {ComposerMode} from './composer.js';
import {
    CHAT_DOCUMENT_ID,
    EMPTY_TAB_PREFERENCES,
    normalizeTabPreferences,
    type WorkbenchTabPreferences,
} from './documents.js';
import {chromeLocalStorage} from './chromeStorage.js';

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
}>;

export const EMPTY_WORKBENCH_PRESENTATION: WorkbenchPresentationPreferences = Object.freeze({
    tabs: EMPTY_TAB_PREFERENCES,
    width: WORKBENCH_DEFAULT_WIDTH,
    composerMode: 'agent',
    drafts: Object.freeze({}),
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
            if (draining === null) {
                draining = drain().finally(() => {draining = null;});
            }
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
    const drafts = {...preferences.drafts};
    if (draft.length === 0) {delete drafts[key];}
    else {drafts[key] = draft;}
    return Object.freeze({...preferences, drafts: Object.freeze(drafts)});
};
