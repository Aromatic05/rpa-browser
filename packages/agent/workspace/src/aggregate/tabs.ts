import type {Page} from 'playwright';
import {asRuntimeTabId, type RuntimeTabId} from '@rpa/shared/tab';

export type TabBindingState = 'unbound' | 'bound' | 'stale';

export type RuntimeTab = {
    runtimeTabId: RuntimeTabId;
    page: Page | null;
    binding: TabBindingState;
    url: string;
    title: string;
    createdAt: number;
    updatedAt: number;
};

export type WorkspaceTabs = {
    createTab: (input: { tabName: string; at?: number }) => RuntimeTab;
    awaitTabPage: (tabName: string, timeoutMs: number) => Promise<Page>;
    createTabPage: (tabName: string, input?: { startUrl?: string; newWindow?: boolean }) => Promise<Page>;
    bindPage: (tabName: string, page: Page) => RuntimeTab | null;
    closeTab: (tabName: string) => Promise<RuntimeTab | null>;
    listTabs: () => RuntimeTab[];
    setActiveTab: (tabName: string) => void;
    getActiveTab: () => RuntimeTab | null;
    hasTab: (tabName: string) => boolean;
    getTab: (tabName: string) => RuntimeTab | null;
    resolveTab: (tabName?: string) => RuntimeTab;
    updateTab: (tabName: string, patch: Partial<Pick<RuntimeTab, 'url' | 'title' | 'updatedAt'>>) => RuntimeTab | null;
    reportTab: (tabName: string, input: { url?: string; title?: string; at?: number }) => RuntimeTab | null;
    pingTab: (tabName: string, input: { url?: string; title?: string; at?: number }) => RuntimeTab | null;
    reassignTab: (tabName: string, input: { at?: number }) => RuntimeTab;
    /** Drop all runtime-only tab identities after their owning BrowserContext is destroyed. */
    reset: () => void;
};

export type WorkspaceTabsDeps = {
    awaitPageBinding: (tabName: string, timeoutMs: number) => Promise<Page>;
    createPageBinding: (tabName: string, input?: { startUrl?: string; newWindow?: boolean }) => Promise<Page>;
    touchBinding?: (bindingName: string) => void;
};

const now = () => Date.now();

export const createWorkspaceTabs = (deps: WorkspaceTabsDeps): WorkspaceTabs => {
    const tabs = new Map<string, RuntimeTab>();
    let activeTabName: string | null = null;

    const markStale = (tab: RuntimeTab) => {
        tab.page = null;
        tab.binding = 'stale';
        tab.updatedAt = now();
    };

    const attachPage = (tab: RuntimeTab, page: Page) => {
        tab.page = page;
        tab.url = page.url();
        tab.updatedAt = now();
        if (page.isClosed()) {
            markStale(tab);
            return;
        }
        tab.binding = 'bound';
        if (typeof page.on === 'function') {
            page.on('close', () => {
                if (tab.page !== page) {return;}
                markStale(tab);
            });
        }
    };

    const createTab: WorkspaceTabs['createTab'] = (input) => {
        if (tabs.has(input.tabName)) {
            throw new Error(`tab already exists: ${input.tabName}`);
        }
        const at = input.at ?? now();
        const tab: RuntimeTab = {
            runtimeTabId: asRuntimeTabId(input.tabName),
            page: null,
            binding: 'unbound',
            url: '',
            title: '',
            createdAt: at,
            updatedAt: at,
        };
        tabs.set(input.tabName, tab);
        if (!activeTabName) {
            activeTabName = input.tabName;
        }
        return tab;
    };

    const awaitTabPage: WorkspaceTabs['awaitTabPage'] = async (tabName, timeoutMs) => {
        const existing = tabs.get(tabName);
        if (existing?.page && !existing.page.isClosed()) {
            return existing.page;
        }
        if (existing?.page?.isClosed()) {
            markStale(existing);
        }
        const page = await deps.awaitPageBinding(tabName, timeoutMs);
        if (existing) {
            attachPage(existing, page);
        }
        return page;
    };

    const createTabPage: WorkspaceTabs['createTabPage'] = async (tabName, input) => {
        const existing = tabs.get(tabName);
        if (existing?.page && !existing.page.isClosed()) {
            return existing.page;
        }
        if (existing?.page?.isClosed()) {
            markStale(existing);
        }
        const page = await deps.createPageBinding(tabName, input);
        if (existing) {
            attachPage(existing, page);
        }
        return page;
    };

    const bindPage: WorkspaceTabs['bindPage'] = (tabName, page) => {
        const tab = tabs.get(tabName) || null;
        if (!tab) { return null; }
        attachPage(tab, page);
        return tab;
    };

    const closeTab: WorkspaceTabs['closeTab'] = async (tabName) => {
        const tab = tabs.get(tabName) || null;
        if (!tab) { return null; }
        if (tab.page && !tab.page.isClosed()) {
            try {
                await tab.page.close({ runBeforeUnload: true });
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                throw new Error(`failed to close tab page: ${tabName}: ${message}`, { cause: error });
            }
        }
        tab.page = null;
        tab.binding = 'unbound';
        tabs.delete(tabName);
        if (activeTabName === tabName) {
            activeTabName = tabs.keys().next().value ?? null;
        }
        return tab;
    };

    const reportTab: WorkspaceTabs['reportTab'] = (tabName, input) => {
        const tab = tabs.get(tabName) || null;
        if (!tab) { return null; }
        if (typeof input.url === 'string') { tab.url = input.url; }
        if (typeof input.title === 'string') { tab.title = input.title; }
        tab.updatedAt = input.at ?? now();
        return tab;
    };

    const pingTab: WorkspaceTabs['pingTab'] = (tabName, input) => {
        const tab = tabs.get(tabName) || null;
        if (!tab) { return null; }
        if (typeof input.url === 'string') { tab.url = input.url; }
        if (typeof input.title === 'string') { tab.title = input.title; }
        tab.updatedAt = input.at ?? now();
        deps.touchBinding?.(tabName);
        return tab;
    };

    const reassignTab: WorkspaceTabs['reassignTab'] = (tabName, _input) => {
        if (!tabs.has(tabName)) {
            throw new Error(`tab not found: ${tabName}`);
        }
        activeTabName = tabName;
        return tabs.get(tabName)!;
    };

    return {
        createTab,
        awaitTabPage,
        createTabPage,
        bindPage,
        closeTab,
        listTabs: () => Array.from(tabs.values()),
        setActiveTab: (tabName) => {
            if (!tabs.has(tabName)) {
                throw new Error(`tab not found: ${tabName}`);
            }
            activeTabName = tabName;
        },
        getActiveTab: () => (activeTabName ? tabs.get(activeTabName) || null : null),
        hasTab: (tabName) => tabs.has(tabName),
        getTab: (tabName) => tabs.get(tabName) || null,
        resolveTab: (tabName) => {
            if (tabName) {
                const tab = tabs.get(tabName);
                if (!tab) { throw new Error(`tab not found: ${tabName}`); }
                return tab;
            }
            const active = activeTabName ? tabs.get(activeTabName) || null : null;
            if (!active) { throw new Error('active tab not found'); }
            return active;
        },
        updateTab: (tabName: string, patch: Partial<Pick<RuntimeTab, 'url' | 'title' | 'updatedAt'>>) => {
            const tab = tabs.get(tabName) || null;
            if (!tab) { return null; }
            if (typeof patch.url === 'string') { tab.url = patch.url; }
            if (typeof patch.title === 'string') { tab.title = patch.title; }
            tab.updatedAt = patch.updatedAt ?? now();
            return tab;
        },
        reportTab,
        pingTab,
        reassignTab,
        reset: () => {
            tabs.clear();
            activeTabName = null;
        },
    };
};

