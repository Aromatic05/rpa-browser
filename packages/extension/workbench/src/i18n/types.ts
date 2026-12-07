export type UiLocale = 'zh-CN' | 'en';
export type UiLocalePreference = 'auto' | UiLocale;

export type MessageParams = Readonly<Record<string, string | number>>;

export type WorkbenchLocaleStore = Readonly<{
    read: () => Promise<UiLocalePreference>;
    write: (preference: UiLocalePreference) => Promise<void>;
    subscribe?: (listener: (preference: UiLocalePreference) => void) => () => void;
}>;
