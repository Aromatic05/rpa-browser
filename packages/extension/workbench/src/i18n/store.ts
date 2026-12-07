import type {UiLocale, UiLocalePreference, WorkbenchLocaleStore} from './types.js';

export const UI_LOCALE_STORAGE_KEY = 'rpaUiLocale';

type ChromeStorageChange = Readonly<{newValue?: unknown}>;
type ChromeLocaleHost = Readonly<{
    i18n?: Readonly<{getUILanguage?: () => string}>;
    storage?: Readonly<{
        local?: Readonly<{
            get: (keys: string[]) => Promise<Record<string, unknown>>;
            set: (items: Record<string, unknown>) => Promise<void>;
        }>;
        onChanged?: Readonly<{
            addListener: (listener: (changes: Record<string, ChromeStorageChange>, areaName: string) => void) => void;
            removeListener: (listener: (changes: Record<string, ChromeStorageChange>, areaName: string) => void) => void;
        }>;
    }>;
}>;

const chromeHost = (): ChromeLocaleHost | undefined =>
    (globalThis as unknown as {chrome?: ChromeLocaleHost}).chrome;

export const normalizeLocalePreference = (value: unknown): UiLocalePreference => {
    if (value === 'en' || value === 'zh-CN' || value === 'auto') {return value;}
    return 'auto';
};

export const detectBrowserLocale = (explicitLanguage?: string): UiLocale => {
    const candidate = explicitLanguage
        ?? chromeHost()?.i18n?.getUILanguage?.()
        ?? (typeof globalThis.navigator !== 'undefined' && typeof globalThis.navigator.language === 'string'
            ? globalThis.navigator.language
            : undefined)
        ?? 'en';
    return /^zh(?:\b|[-_])/iu.test(candidate.trim()) ? 'zh-CN' : 'en';
};

export const resolveLocale = (
    preference: UiLocalePreference,
    detected: UiLocale = detectBrowserLocale(),
): UiLocale => (preference === 'auto' ? detected : preference);

export const createMemoryWorkbenchLocaleStore = (
    initial: UiLocalePreference = 'auto',
): WorkbenchLocaleStore => {
    let current = normalizeLocalePreference(initial);
    const listeners = new Set<(preference: UiLocalePreference) => void>();
    return Object.freeze({
        read: () => Promise.resolve(current),
        write: (preference) => {
            current = normalizeLocalePreference(preference);
            for (const listener of listeners) {listener(current);}
            return Promise.resolve();
        },
        subscribe: (listener) => {
            listeners.add(listener);
            return () => {listeners.delete(listener);};
        },
    });
};

export const createChromeWorkbenchLocaleStore = (): WorkbenchLocaleStore => Object.freeze({
    read: async () => {
        const local = chromeHost()?.storage?.local;
        if (!local) {return 'auto';}
        try {
            const stored = await local.get([UI_LOCALE_STORAGE_KEY]);
            return normalizeLocalePreference(stored[UI_LOCALE_STORAGE_KEY]);
        } catch {
            return 'auto';
        }
    },
    write: async (preference) => {
        const local = chromeHost()?.storage?.local;
        if (!local) {return;}
        await local.set({[UI_LOCALE_STORAGE_KEY]: normalizeLocalePreference(preference)});
    },
    subscribe: (listener) => {
        const onChanged = chromeHost()?.storage?.onChanged;
        if (!onChanged) {return () => undefined;}
        const handler = (changes: Record<string, ChromeStorageChange>, areaName: string): void => {
            if (areaName !== 'local' || !(UI_LOCALE_STORAGE_KEY in changes)) {return;}
            listener(normalizeLocalePreference(changes[UI_LOCALE_STORAGE_KEY].newValue));
        };
        onChanged.addListener(handler);
        return () => {onChanged.removeListener(handler);};
    },
});
