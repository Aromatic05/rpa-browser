type ChromeLocalStorage = Readonly<{
    get: (keys: string[]) => Promise<Record<string, unknown>>;
    set: (items: Record<string, unknown>) => Promise<void>;
}>;

type ChromeExtensionHost = Readonly<{
    storage: Readonly<{
        local: ChromeLocalStorage;
    }>;
}>;

export const chromeLocalStorage = (): ChromeLocalStorage =>
    (globalThis as unknown as {chrome: ChromeExtensionHost}).chrome.storage.local;
