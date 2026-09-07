import {chromeLocalStorage} from './chromeStorage.js';
import {normalizeTabPreferences, type WorkbenchTabPreferences} from './documents.js';

export type WorkbenchTabPreferenceStore = Readonly<{
    read: () => Promise<WorkbenchTabPreferences>;
    write: (preferences: WorkbenchTabPreferences) => Promise<void>;
}>;

const STORAGE_PREFIX = 'rpaWorkbenchTabs:';
const MAX_REMEMBERED_TABS = 128;

const bounded = (preferences: WorkbenchTabPreferences): WorkbenchTabPreferences => {
    const keep = preferences.order.slice(-MAX_REMEMBERED_TABS);
    const keepSet = new Set(keep);
    return normalizeTabPreferences({
        order: keep,
        pinned: preferences.pinned.filter((id) => keepSet.has(id)),
        ...(preferences.activeChatId === undefined ? {} : {activeChatId: preferences.activeChatId}),
    });
};

/** Chrome-backed preference store shared by New Tab and ordinary-page mounts.
 * Runtime document existence is deliberately not persisted here. */
export const createChromeWorkbenchTabPreferenceStore = (workspace: string): WorkbenchTabPreferenceStore => {
    const key = `${STORAGE_PREFIX}${encodeURIComponent(workspace)}`;
    return Object.freeze({
        read: async () => {
            const stored = await chromeLocalStorage().get([key]);
            return normalizeTabPreferences(stored[key]);
        },
        write: async (preferences) => {
            await chromeLocalStorage().set({[key]: bounded(preferences)});
        },
    });
};
