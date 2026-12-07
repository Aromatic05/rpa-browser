/**
 * New Tab is Browser World, not a Welcome/Setup dashboard. It owns only the
 * browser-style address/search input and mounts the exact same Automation IDE
 * used on ordinary pages.
 */
import { MSG } from '../shared/protocol.js';
import { createProductMessageClient } from '../shared/product_transport.js';
import { createProductController } from '../content/product_controller.js';
import { createWorkbenchProgramDocuments } from '../content/workbench_program_documents.js';
import { createWorkbenchDocuments } from '../content/workbench_documents.js';
import { mountProductUI, type ProductUIHandle } from "@rpa/ex-workbench/shell";
import { workbenchPages } from '../workbenchPages.js';
import {getBrowserRpaLanguageService} from '@rpa/ex-workbench/editor';
import {createChromeWorkbenchPresentationStore} from "@rpa/ex-workbench/shell";
import {createChromeWorkbenchKeybindingStore} from "@rpa/ex-workbench/shell";
import {
    createChromeWorkbenchLocaleStore,
    setLocalePreference,
    subscribeLocale,
    t,
} from '@rpa/ex-workbench/i18n';
import {createRuntimeWorkbenchAttachmentStagingStore} from '../shared/workbench_attachment_staging.js';
import {renderWorkbenchDeveloperSurface} from '../content/workbench_developer_surface.js';

type SessionConfig = {workspaceName: string; wsPort: number};
type WorkbenchMountOptions = Readonly<{
    bindRuntimeTab?: boolean;
    initialModelSettingsOpen?: boolean;
    autoOpenModelSettingsWhenUnconfigured?: boolean;
    trustedInteractionSurface?: boolean;
}>;
type RuntimeActionResult<T> = Readonly<{ok: boolean; data?: T; error?: string}>;
type RuntimeTabList = Readonly<{tabs?: readonly Readonly<{tabName?: string; url?: string; active?: boolean}>[]}>;
type RuntimeTabReport = Readonly<{workspaceName?: string; stale?: boolean}>;

const TAB_TOKEN_KEY = '__rpa_tab_token';
const TAB_NAME_KEY = '__rpa_tab_name';
const TAB_NAME_CONFIRMED_KEY = '__rpa_tab_name_confirmed';
const TAB_NAME_WIN_NAME_PREFIX = '__RPA_TAB_NAME__:';

declare global {
    interface Window {
        __rpa_tab_token?: string;
        __TAB_TOKEN__?: string;
        __rpa_tab_name?: string;
        __rpa_start_error?: string;
    }
}

type BoundReply = Readonly<{
    ok?: boolean;
    workspaceName?: string;
    tabName?: string;
    error?: string;
}>;

const boundReplyFrom = (value: unknown): BoundReply | undefined => {
    if (typeof value !== 'object' || value === null) {return undefined;}
    const record = value as Record<string, unknown>;
    return {
        ...(typeof record.ok === 'boolean' ? {ok: record.ok} : {}),
        ...(typeof record.workspaceName === 'string' ? {workspaceName: record.workspaceName} : {}),
        ...(typeof record.tabName === 'string' ? {tabName: record.tabName} : {}),
        ...(typeof record.error === 'string' ? {error: record.error} : {}),
    };
};

const searchInput = document.getElementById('startUrl') as HTMLInputElement | null;
const subtitle = document.getElementById('startSubtitle');
const hint = document.getElementById('startHint');
const worldMain = document.querySelector<HTMLElement>('.newtab-world');
const localeStore = createChromeWorkbenchLocaleStore();

const applyNewTabLocale = (): void => {
    document.title = t('newtab.title');
    if (subtitle) {subtitle.textContent = t('newtab.subtitle');}
    if (worldMain) {worldMain.setAttribute('aria-label', t('newtab.worldAria'));}
    if (searchInput) {
        searchInput.placeholder = t('newtab.searchPlaceholder');
        searchInput.setAttribute('aria-label', t('newtab.searchAria'));
    }
};

setLocalePreference('auto');
applyNewTabLocale();
const unsubscribeNewTabLocale = subscribeLocale(() => {applyNewTabLocale();});
void localeStore.read().then((preference) => {
    setLocalePreference(preference);
    applyNewTabLocale();
}).catch(() => undefined);

const sessionFromUrl = (): SessionConfig | null => {
    const params = new URLSearchParams(location.search);
    const workspaceName = (params.get('rpaWorkspaceName') ?? '').trim();
    const wsPort = Number(params.get('rpaWsPort') ?? '');
    return workspaceName && Number.isInteger(wsPort) && wsPort > 0 ? {workspaceName, wsPort} : null;
};

const readSession = async (): Promise<SessionConfig | null> => {
    const fromUrl = sessionFromUrl();
    if (fromUrl) {
        await chrome.storage.local.set({rpaWorkspaceName: fromUrl.workspaceName, rpaWsPort: fromUrl.wsPort});
        return fromUrl;
    }
    const stored = await chrome.storage.local.get(['rpaWorkspaceName', 'rpaWsPort']);
    const workspaceName = typeof stored.rpaWorkspaceName === 'string' ? stored.rpaWorkspaceName.trim() : '';
    const rawPort: unknown = stored.rpaWsPort;
    const wsPort = typeof rawPort === 'number' ? rawPort : typeof rawPort === 'string' ? Number(rawPort) : NaN;
    return workspaceName && Number.isInteger(wsPort) && wsPort > 0 ? {workspaceName, wsPort} : null;
};

const sendRuntimeAction = async <T>(
    session: SessionConfig,
    type: string,
    payload: Record<string, unknown>,
): Promise<RuntimeActionResult<T>> => await new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    const ws = new WebSocket(`ws://127.0.0.1:${String(session.wsPort)}`);
    let settled = false;
    const done = (result: RuntimeActionResult<T>): void => {
        if (settled) {return;}
        settled = true;
        clearTimeout(timeout);
        ws.close();
        resolve(result);
    };
    const timeout = setTimeout(() => {done({ok: false, error: `${type} timed out`});}, 4000);
    ws.addEventListener('open', () => {
        ws.send(JSON.stringify({
            v: 1,
            id: requestId,
            type,
            workspaceName: session.workspaceName,
            payload,
            at: Date.now(),
        }));
    });
    ws.addEventListener('message', (event) => {
        const raw = typeof event.data === 'string' ? event.data : '{}';
        let message: Record<string, unknown>;
        try {
            const parsed = JSON.parse(raw) as unknown;
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {return;}
            message = parsed as Record<string, unknown>;
        } catch {return;}
        if (message.replyTo !== requestId) {return;}
        const replyType = typeof message.type === 'string' ? message.type : '';
        if (replyType.endsWith('.failed')) {
            const failed = typeof message.payload === 'object' && message.payload !== null
                ? message.payload as Record<string, unknown>
                : {};
            done({ok: false, error: typeof failed.message === 'string' ? failed.message : `${type} failed`});
            return;
        }
        done({ok: true, data: message.payload as T});
    });
    ws.addEventListener('error', () => {done({ok: false, error: `${type} connection failed`});});
});

const publishTabName = (tabName: string): void => {
    sessionStorage.setItem(TAB_TOKEN_KEY, tabName);
    sessionStorage.setItem(TAB_NAME_KEY, tabName);
    sessionStorage.setItem(TAB_NAME_CONFIRMED_KEY, '1');
    window.name = `${TAB_NAME_WIN_NAME_PREFIX}${tabName}`;
    window.__rpa_tab_token = tabName;
    window.__TAB_TOKEN__ = tabName;
    window.__rpa_tab_name = tabName;
    window.__rpa_start_error = undefined;
};

const resolveRuntimeTabName = async (session: SessionConfig): Promise<string> => {
    const deadline = Date.now() + 4500;
    let lastError = 'Workspace tab has not been published';
    while (Date.now() < deadline) {
        const result = await sendRuntimeAction<RuntimeTabList>(session, 'tab.list', {});
        if (result.ok) {
            const tabs = result.data?.tabs ?? [];
            const candidate = tabs.find((tab) => tab.active === true)
                ?? tabs.find((tab) => (tab.url ?? '').includes('/newtab.html'))
                ?? (tabs.length === 1 ? tabs[0] : undefined);
            const name = candidate?.tabName?.trim() ?? '';
            if (name) {return name;}
            lastError = `No active workspace tab (${String(tabs.length)} published)`;
        } else if (result.error) {
            lastError = result.error;
        }
        await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw new Error(lastError);
};

const bindRuntimeTab = async (session: SessionConfig): Promise<string> => {
    const existing = sessionStorage.getItem(TAB_TOKEN_KEY)?.trim() ?? '';
    const candidates = existing ? [existing] : [];
    candidates.push(await resolveRuntimeTabName(session));
    for (const tabName of candidates) {
        const reported = await sendRuntimeAction<RuntimeTabReport>(session, 'tab.report', {
            tabName,
            source: 'extension.newtab',
            url: location.href,
            title: document.title,
            at: Date.now(),
        });
        if (reported.ok && reported.data?.stale !== true) {
            publishTabName(tabName);
            return tabName;
        }
    }
    throw new Error('Published workspace tab is stale');
};

const heartbeat = async (session: SessionConfig, tabName: string): Promise<void> => {
    const result = await sendRuntimeAction(session, 'tab.ping', {
        tabName,
        source: 'extension.newtab',
        url: location.href,
        title: document.title,
        at: Date.now(),
    });
    if (!result.ok) {throw new Error(result.error ?? 'Workspace heartbeat failed');}
};

const ensureBound = async (tabName: string): Promise<void> => {
    const deadline = Date.now() + 5000;
    let lastError = 'Workspace is not ready';
    while (Date.now() < deadline) {
        try {
            const replyValue: unknown = await Promise.race([
                chrome.runtime.sendMessage({
                    type: MSG.ENSURE_BOUND_TOKEN,
                    tabName,
                    url: location.href,
                }),
                new Promise<undefined>((resolve) => {
                    window.setTimeout(() => {resolve(undefined);}, 600);
                }),
            ]);
            const reply = boundReplyFrom(replyValue);
            if (reply?.ok) {return;}
            lastError = reply?.error ?? 'Workspace binding is still settling';
        } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
        }
        await new Promise((resolve) => setTimeout(resolve, 120));
    }
    throw new Error(lastError);
};

const normalizeAddress = (raw: string): string | null => {
    const value = raw.trim();
    if (!value || /\s/u.test(value)) {return null;}
    const explicit = /^[a-z][a-z0-9+.-]*:\/\//iu.test(value);
    const looksLikeHost = /^(localhost|\[[0-9a-f:]+\]|(?:[a-z0-9-]+\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#].*)?$/iu.test(value);
    if (!explicit && !looksLikeHost) {return null;}
    try {
        const url = new URL(explicit ? value : `https://${value}`);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
    } catch {
        return null;
    }
};

const navigate = async (raw: string): Promise<void> => {
    const value = raw.trim();
    if (!value) {return;}
    const address = normalizeAddress(value);
    if (address) {
        const tab = await chrome.tabs.getCurrent();
        if (tab?.id !== undefined) {
            await chrome.tabs.update(tab.id, {url: address});
        } else {
            location.assign(address);
        }
        return;
    }
    await chrome.search.query({text: value, disposition: 'CURRENT_TAB'});
};

const mountWorkbench = async (session: SessionConfig, options: WorkbenchMountOptions = {}): Promise<() => void> => {
    await chrome.storage.local.set({rpaWorkspaceName: session.workspaceName, rpaWsPort: session.wsPort});
    const tabName = options.bindRuntimeTab === false ? null : await bindRuntimeTab(session);
    if (tabName !== null) {await ensureBound(tabName);}

    const client = createProductMessageClient();
    const controller = createProductController({client, workspace: session.workspaceName});
    const workbenchDocuments = controller.workbench ? createWorkbenchDocuments(controller.workbench) : undefined;
    const modelStatus = client.modelStatus?.bind(client);
    const configureModel = client.configureModel?.bind(client);
    const testModel = client.testModel?.bind(client);
    let disposed = false;
    let ui: ProductUIHandle | null = null;
    const refreshWorkbench = (): void => {
        if (disposed || !workbenchDocuments || !ui) {return;}
        const activeUi = ui;
        void workbenchDocuments.snapshot().then((snapshot) => {
            if (!disposed) {activeUi.setWorkbenchSnapshot(snapshot);}
        }).catch(() => undefined);
    };
    const mountedUi = mountProductUI({
        view: controller.getView(),
        commands: controller.commands,
        pages: workbenchPages,
        ...(controller.workbench ? {programDocuments: createWorkbenchProgramDocuments(controller.workbench, {
            onProgramSaved: () => controller.refreshLibrary(),
        })} : {}),
        ...(workbenchDocuments ? {workbenchDocuments} : {}),
        presentation: createChromeWorkbenchPresentationStore(session.workspaceName),
        attachmentStaging: createRuntimeWorkbenchAttachmentStagingStore(session.workspaceName),
        keybindings: createChromeWorkbenchKeybindingStore(),
        locale: localeStore,
        onWorkbenchActivityChange: (active) => {controller.noteWorkbenchActivity(active);},
        languageService: getBrowserRpaLanguageService(),
        renderDeveloperSurface: (root, selection) => {
            renderWorkbenchDeveloperSurface(root, controller, selection);
        },
        initialModelSettingsOpen: options.initialModelSettingsOpen === true,
        autoOpenModelSettingsWhenUnconfigured: options.autoOpenModelSettingsWhenUnconfigured === true,
        trustedInteractionSurface: options.trustedInteractionSurface === true,
        ...(modelStatus && configureModel ? {
            modelSettings: {
                read: async () => await modelStatus(),
                save: async (input) => {
                    const status = await configureModel(input);
                    void controller.refresh().catch(() => undefined);
                    refreshWorkbench();
                    return status;
                },
                ...(testModel ? {test: async (input) => await testModel(input)} : {}),
            },
        } : {}),
    });
    ui = mountedUi;

    const unsubscribe = controller.subscribe((view) => {
        mountedUi.setView(view);
        refreshWorkbench();
    });
    controller.start();
    refreshWorkbench();
    const heartbeatTimer = tabName === null ? null : window.setInterval(() => {
        void heartbeat(session, tabName).catch((error: unknown) => {
            window.__rpa_start_error = error instanceof Error ? error.message : String(error);
        });
    }, 15_000);

    return () => {
        disposed = true;
        if (heartbeatTimer !== null) {window.clearInterval(heartbeatTimer);}
        unsubscribe();
        controller.stop();
        mountedUi.unmount();
    };
};

let disposeWorkbench: (() => void) | null = null;

void (async () => {
    const session = await readSession();
    if (!session) {
        if (hint) {hint.textContent = t('newtab.offline');}
        return;
    }
    try {
        const params = new URLSearchParams(location.search);
        const trustedModelSettings = params.get('rpaModelSettings') === '1';
        const trustedInteractionConfirmation = params.get('rpaInteractionConfirmation') === '1';
        disposeWorkbench = await mountWorkbench(session, {
            ...(trustedModelSettings || trustedInteractionConfirmation ? {bindRuntimeTab: false} : {}),
            ...(trustedModelSettings ? {initialModelSettingsOpen: true} : {}),
            ...(!trustedModelSettings && !trustedInteractionConfirmation ? {autoOpenModelSettingsWhenUnconfigured: true} : {}),
            // New Tab is extension-owned. The query route carries no
            // interaction payload; the controller below re-reads current state.
            trustedInteractionSurface: true,
        });
    } catch (error) {
        if (hint) {
            hint.textContent = error instanceof Error ? error.message : t('newtab.unavailable');
            hint.style.opacity = '1';
        }
    }
})();

searchInput?.addEventListener('keydown', (event) => {
    if (event.isComposing || event.key !== 'Enter') {return;}
    event.preventDefault();
    void navigate(searchInput.value);
});

window.addEventListener('beforeunload', () => {
    unsubscribeNewTabLocale();
    disposeWorkbench?.();
});
