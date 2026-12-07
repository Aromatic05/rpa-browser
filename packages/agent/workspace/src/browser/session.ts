import path from 'node:path';
import type { BrowserContext, Page, Worker } from 'playwright';
import {getLogger} from '@rpa/shared/logging';
import { createContextManager } from './context';
import {recoverDisabledMainExtension} from './extension_startup_recovery';
import { createPageRegistry, type PageRegistry } from './registry';
import {startActionServer, type ActionServer, type ActionServerHttpHandler} from '@rpa/shared/server';
import type {ActionTransportTap} from '@rpa/shared/action';
import type { Action } from '@rpa/shared/action';
import type { PortAllocator } from '@rpa/executor/runtime';
import {
    resolveExtensionBuildStampPath,
    startExtensionDevReloader,
    type ExtensionDevReloader,
} from './reload';

export type BrowserSessionStatus = 'stopped' | 'starting' | 'running' | 'stopping';

export type WorkspaceBrowserSession = {
    workspaceName: string;
    userDataDir: string;
    wsPort: number | null;
    cdpPort: number | null;
    status: BrowserSessionStatus;
    pageRegistry: PageRegistry;
    start: () => Promise<void>;
    stop: () => Promise<void>;
    emit: (action: Action) => void;
};

export type CreateWorkspaceBrowserSessionOptions = {
    workspaceName: string;
    tabNameKey: string;
    extensionPaths: string[];
    userDataRoot: string;
    hasRuntimeTab: (tabName: string) => boolean;
    resetRuntimeTabs: () => void;
    projectReply?: (action: Action, reply: Action) => readonly Action[];
    projectBroadcast?: (action: Action) => readonly Action[];
    portAllocator: PortAllocator;
    dispatchAction: (action: Action) => Promise<Action>;
    onPageBound?: (page: Page, bindingName: string) => void;
    onBindingClosed?: (bindingName: string) => void;
    onError?: (error: unknown) => void;
    onListening?: (workspaceName: string, url: string) => void;
    wsTap?: ActionTransportTap;
};

type ExtensionRuntimeReady = {
    buildId: string;
    manifestVersion: string;
    workspaceName: string;
    wsPort: number;
    sessionKey: string;
    acceptsAnnotatorOpen: boolean;
    readyAt: number;
};

type ExtensionRuntimeState = {
    workerUrl: string;
    manifestName: string;
    buildId: string;
    manifestVersion: string;
    ready: ExtensionRuntimeReady | null;
};

const START_PAGE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RPA Browser</title></head>
<body data-rpa-start-page="true"><main><h1>RPA Browser</h1><p>The extension is connecting to the local agent.</p></main></body>
</html>`;

const handleStartPageRequest: ActionServerHttpHandler = (request, response) => {
    const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method !== 'GET' || (requestUrl.pathname !== '/' && requestUrl.pathname !== '/rpa-start')) {
        return false;
    }
    response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
    });
    response.end(START_PAGE_HTML);
    return true;
};

export const buildStartPageUrl = (workspaceName: string, wsPort: number): string => {
    const params = new URLSearchParams({
        rpaWorkspaceName: workspaceName,
        rpaWsPort: String(wsPort),
    });
    return `chrome://newtab/?${params.toString()}`;
};

export const resolveInteractiveStartUrl = (workspaceName: string, wsPort: number): string => {
    const configured = process.env.RPA_START_URL?.trim();
    if (configured) {
        return configured;
    }
    return buildStartPageUrl(workspaceName, wsPort);
};

const RUNTIME_READY_KEY = 'rpa.runtime.ready';

const readExtensionRuntimeState = async (page: Page, workerUrl: string): Promise<ExtensionRuntimeState> => {
    const state = await page.evaluate(async (readyKey: string) => {
        const runtimeGlobal = globalThis as typeof globalThis & {
            chrome: {
                runtime: {getManifest: () => {name: string; version: string; version_name?: string}};
                storage: {local: {get: (key: string) => Promise<Record<string, unknown>>}};
            };
            location: {href: string};
        };
        const manifest = runtimeGlobal.chrome.runtime.getManifest();
        const stored = await runtimeGlobal.chrome.storage.local.get(readyKey);
        return {
            manifestName: manifest.name,
            buildId: manifest.version_name ?? manifest.version,
            manifestVersion: manifest.version,
            ready: (stored[readyKey] ?? null) as ExtensionRuntimeReady | null,
        };
    }, RUNTIME_READY_KEY);
    return {...state, workerUrl};
};

const resolveExtensionServiceWorker = async (context: BrowserContext): Promise<Worker> => {
    const observed: string[] = [];
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
        for (const worker of context.serviceWorkers()) {
            const url = worker.url();
            if (url.startsWith('chrome-extension://') && url.includes('/entry/sw.js')) {return worker;}
            if (!observed.includes(url)) {observed.push(url);}
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`main extension service worker not found: ${JSON.stringify(observed)}`);
};

const resolveExtensionPage = (context: BrowserContext, worker: Worker): Page => {
    const prefix = /^(chrome-extension:\/\/[^/]+)/u.exec(worker.url())?.[1];
    if (!prefix) {
        throw new Error(`invalid main extension worker URL: ${worker.url()}`);
    }
    const page = context.pages().find((candidate) => candidate.url().startsWith(`${prefix}/`));
    if (!page) {
        throw new Error(`main extension page not found for ${prefix}`);
    }
    return page;
};

const configureExtensionSession = async (
    context: BrowserContext,
    workspaceName: string,
    wsPort: number,
    extensionPaths: string[],
): Promise<ExtensionRuntimeReady> => {
    const bootstrapPage = await context.newPage();
    await bootstrapPage.goto(`http://127.0.0.1:${String(wsPort)}/rpa-start?rpaRuntimeBootstrap=1`, {
        waitUntil: 'domcontentloaded',
        timeout: 10_000,
    });
    let worker: Worker;
    try {
        worker = await resolveExtensionServiceWorker(context);
    } catch (error) {
        const recovered = await recoverDisabledMainExtension(context, extensionPaths[0] ?? '');
        if (!recovered) {throw error;}
        getLogger('infra').warn('[RPA:infra]', 'Re-enabled the disabled RPA Browser main extension');
        worker = await resolveExtensionServiceWorker(context);
        // A new tab opened while the extension was disabled keeps Chrome's
        // built-in page even after re-enabling it. Navigate it explicitly.
        if (!context.pages().some((page) => page.url().includes('/newtab.html'))) {
            const startPage = context.pages().find((page) =>
                /^chrome:\/\/(?:newtab|new-tab-page)\//u.test(page.url()));
            if (startPage) {
                const startUrl = new URL('/newtab.html', worker.url());
                startUrl.searchParams.set('rpaWorkspaceName', workspaceName);
                startUrl.searchParams.set('rpaWsPort', String(wsPort));
                await startPage.goto(startUrl.href, {waitUntil: 'domcontentloaded', timeout: 10_000});
            }
        }
    }
    let extensionPage = resolveExtensionPage(context, worker);
    const state = await readExtensionRuntimeState(extensionPage, worker.url());

    // Configure through an extension page rather than DevTools-evaluating the
    // MV3 service worker. Chrome can recycle a persisted profile's worker while
    // its startup reconnect is in flight, leaving Worker.evaluate pending even
    // though the browser and extension page are healthy. Storage is the real
    // session-config authority; changing it wakes/reconfigures the worker, and
    // the readiness record below remains the success handshake.
    await extensionPage.evaluate(async (input: {workspaceName: string; wsPort: number}) => {
        const runtimeGlobal = globalThis as typeof globalThis & {
            chrome: {
                storage: {local: {set: (values: Record<string, unknown>) => Promise<void>}};
            };
        };
        await runtimeGlobal.chrome.storage.local.set({
            rpaWorkspaceName: input.workspaceName,
            rpaWsPort: input.wsPort,
        });
    }, {workspaceName, wsPort});

    const deadline = Date.now() + 12_000;
    let lastState = state;
    while (Date.now() < deadline) {
        try {
            worker = await resolveExtensionServiceWorker(context);
            extensionPage = resolveExtensionPage(context, worker);
            lastState = await readExtensionRuntimeState(extensionPage, worker.url());
            const ready = lastState.ready;
            if (ready?.buildId === lastState.buildId
                && ready.manifestVersion === lastState.manifestVersion
                && ready.workspaceName === workspaceName
                && ready.wsPort === wsPort
                && ready.sessionKey === `${workspaceName}:${String(wsPort)}`
                && ready.acceptsAnnotatorOpen) {
                if (!bootstrapPage.isClosed()) {
                    await bootstrapPage.close();
                }
                return ready;
            }
        } catch {
            // Extension reload can briefly invalidate the previous worker target.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!bootstrapPage.isClosed()) {
        await bootstrapPage.close().catch(() => undefined);
    }
    throw new Error(`main extension runtime readiness timeout: ${JSON.stringify(lastState)}`);
};

const awaitStartPageBinding = async (input: {
    context: BrowserContext;
    pageRegistry: PageRegistry;
    hasRuntimeTab: (tabName: string) => boolean;
    workspaceName: string;
    tabNameKey: string;
}): Promise<string> => {
    const deadline = Date.now() + 10_000;
    let lastState: Record<string, unknown> = {};
    while (Date.now() < deadline) {
        const page = input.context.pages().find((candidate) => candidate.url().includes('/newtab.html'));
        const pageState = page
            ? await page.evaluate((key: string) => {
                const runtimeWindow = window as Window & {
                    __rpa_tab_name?: string;
                    __rpa_start_error?: string;
                };
                return {
                    tabName: sessionStorage.getItem(key) ?? runtimeWindow.__rpa_tab_name ?? '',
                    wsStatus: document.querySelector('#wsStatus')?.textContent.trim() ?? '',
                    tokenText: document.querySelector('#tabToken')?.textContent.trim() ?? '',
                    startError: runtimeWindow.__rpa_start_error ?? '',
                    readyState: document.readyState,
                };
            }, input.tabNameKey).catch(() => ({
                tabName: '',
                wsStatus: 'page-evaluate-failed',
                tokenText: '',
                startError: '',
                readyState: '',
            }))
            : {tabName: '', wsStatus: 'page-missing', tokenText: '', startError: '', readyState: ''};
        const tabName = pageState.tabName;
        const hasRuntimeTab = Boolean(tabName && input.hasRuntimeTab(tabName));
        let boundPage: Page | null = null;
        if (page && tabName) {
            await input.pageRegistry.bindPage(page, tabName);
            boundPage = await input.pageRegistry.awaitPageBinding(tabName, {timeoutMs: 250})
                .catch(() => null);
        }
        lastState = {
            pageUrl: page?.url() ?? null,
            tabName,
            wsStatus: pageState.wsStatus,
            tokenText: pageState.tokenText,
            startError: pageState.startError,
            readyState: pageState.readyState,
            hasRuntimeTab,
            bound: boundPage === page,
        };
        if (page && tabName && hasRuntimeTab && boundPage === page) {
            return tabName;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`start page binding timeout: ${JSON.stringify(lastState)}`);
};

const browserMode = () => (process.env.RPA_BROWSER_MODE || 'extension').trim().toLowerCase();
const extensionAutoReloadEnabled = () =>
    ['1', 'true', 'yes', 'on'].includes((process.env.RPA_EXTENSION_AUTO_RELOAD || '').trim().toLowerCase());

export const createWorkspaceBrowserSession = (options: CreateWorkspaceBrowserSessionOptions): WorkspaceBrowserSession => {
    const actionLog = getLogger('action');
    const userDataDir = path.join(options.userDataRoot, 'workspaces', options.workspaceName);
    const configuredCdpEndpoint = process.env.RPA_CDP_ENDPOINT?.trim() || '';
    const managedCdpProcess = browserMode() === 'cdp' && !configuredCdpEndpoint;
    const chromePath = process.env.RPA_CHROME_PATH?.trim() || process.env.RPA_CDP_CHROME_PATH?.trim() || undefined;

    let wsPort: number | null = null;
    let cdpPort: number | null = null;
    let status: BrowserSessionStatus = 'stopped';
    let actionServer: ActionServer | null = null;
    let startPromise: Promise<void> | null = null;
    let stopPromise: Promise<void> | null = null;
    let sessionRef: WorkspaceBrowserSession | null = null;
    let extensionDevReloader: ExtensionDevReloader | null = null;

    const resetWorkspaceTabs = (): void => {
        options.resetRuntimeTabs();
    };

    const createSessionContextManager = (assignedCdpPort: number | null, startUrl: string) => createContextManager({
        extensionPaths: options.extensionPaths,
        userDataDir,
        startUrl,
        cdpPort: assignedCdpPort ?? undefined,
        cdpEndpoint: configuredCdpEndpoint || undefined,
        chromePath,
        onPage: (page) => {
            void pageRegistry.bindPage(page);
        },
    });

    let contextManager = createSessionContextManager(null, 'chrome://newtab/');

    const pageRegistry = createPageRegistry({
        tabNameKey: options.tabNameKey,
        getContext: async () => {
            if (sessionRef?.status === 'stopping') {
                throw new Error(`workspace browser session is stopping: ${options.workspaceName}`);
            }
            if (sessionRef?.status === 'stopped') {
                await sessionRef.start();
            }
            return await contextManager.getContext();
        },
        onPageBound: options.onPageBound,
        onBindingClosed: options.onBindingClosed,
    });

    const releasePorts = () => {
        options.portAllocator.release(options.workspaceName, 'action-ws');
        if (managedCdpProcess) {
            options.portAllocator.release(options.workspaceName, 'browser-cdp');
        }
        wsPort = null;
        cdpPort = null;
    };

    const session: WorkspaceBrowserSession = {
        workspaceName: options.workspaceName,
        userDataDir,
        get wsPort() {
            return wsPort;
        },
        get cdpPort() {
            return cdpPort;
        },
        get status() {
            return status;
        },
        pageRegistry,
        start: async () => {
            if (status === 'running') {return;}
            if (status === 'stopping') {
                throw new Error(`workspace browser session is stopping: ${options.workspaceName}`);
            }
            if (startPromise) {await startPromise; return;}
            startPromise = (async () => {
                status = 'starting';
                wsPort = await options.portAllocator.allocate(options.workspaceName, 'action-ws');
                if (managedCdpProcess) {
                    cdpPort = await options.portAllocator.allocate(options.workspaceName, 'browser-cdp');
                }

                contextManager = createSessionContextManager(
                    cdpPort,
                    resolveInteractiveStartUrl(options.workspaceName, wsPort),
                );
                actionServer = startActionServer({
                    port: wsPort,
                    host: '127.0.0.1',
                    projectReply: options.projectReply,
                    projectBroadcast: options.projectBroadcast,
                    dispatchAction: options.dispatchAction,
                    onError: options.onError ?? (() => undefined),
                    onListening: (url) => options.onListening?.(options.workspaceName, url),
                    tap: options.wsTap,
                    handleHttp: handleStartPageRequest,
                });

                await actionServer.waitForListening(5000);
                actionLog.info('[RPA:agent]', 'browser startup stage', {
                    workspaceName: options.workspaceName,
                    stage: 'context.start',
                });
                const context = await contextManager.getContext();
                actionLog.info('[RPA:agent]', 'browser startup stage', {
                    workspaceName: options.workspaceName,
                    stage: 'context.ready',
                    pages: context.pages().map((page) => page.url()),
                });
                const extensionRuntime = await configureExtensionSession(
                    context,
                    options.workspaceName,
                    wsPort,
                    options.extensionPaths,
                );
                actionLog.info('[RPA:agent]', 'browser startup stage', {
                    workspaceName: options.workspaceName,
                    stage: 'extension.configured',
                    activeSessionKey: extensionRuntime.sessionKey,
                    buildId: extensionRuntime.buildId,
                    manifestVersion: extensionRuntime.manifestVersion,
                });
                await actionServer.waitForClient(10_000);
                const startTabName = await awaitStartPageBinding({
                    context,
                    pageRegistry,
                    hasRuntimeTab: options.hasRuntimeTab,
                    workspaceName: options.workspaceName,
                    tabNameKey: options.tabNameKey,
                });
                actionLog.info('[RPA:agent]', 'browser startup stage', {
                    workspaceName: options.workspaceName,
                    stage: 'extension.connected',
                    startTabName,
                });
                if (extensionAutoReloadEnabled()) {
                    extensionDevReloader = startExtensionDevReloader({
                        stampPath: resolveExtensionBuildStampPath(options.extensionPaths),
                        extensionPaths: options.extensionPaths,
                        workspaceName: options.workspaceName,
                        getContext: async () => await contextManager.getContext(),
                        configureMainExtension: async (reloadContext) => {
                            if (wsPort === null) {throw new Error('workspace action websocket port is unavailable');}
                            await configureExtensionSession(reloadContext, options.workspaceName, wsPort, options.extensionPaths);
                        },
                        startUrl: () => {
                            if (wsPort === null) {return 'chrome://newtab/';}
                            return resolveInteractiveStartUrl(options.workspaceName, wsPort);
                        },
                        onError: options.onError,
                    });
                }
                status = 'running';
            })();
            try {
                await startPromise;
            } catch (error) {
                status = 'stopped';
                await extensionDevReloader?.close().catch(() => undefined);
                extensionDevReloader = null;
                await actionServer?.close().catch(() => undefined);
                actionServer = null;
                await contextManager.close().catch(() => undefined);
                resetWorkspaceTabs();
                releasePorts();
                throw error;
            } finally {
                startPromise = null;
            }
        },
        stop: async () => {
            if (stopPromise) {await stopPromise; return;}
            stopPromise = (async () => {
                if (startPromise) {
                    await startPromise.catch(() => undefined);
                }
                if (status === 'stopped' && !actionServer && wsPort === null && cdpPort === null) {return;}
                status = 'stopping';
                let closeError: unknown;
                try {
                    await extensionDevReloader?.close();
                } catch (error) {
                    closeError = error;
                }
                extensionDevReloader = null;
                try {
                    await actionServer?.close();
                } catch (error) {
                    closeError = error;
                }
                actionServer = null;
                try {
                    await contextManager.close();
                } catch (error) {
                    closeError = closeError || error;
                } finally {
                    resetWorkspaceTabs();
                    releasePorts();
                    status = 'stopped';
                }
                if (closeError) {throw closeError;}
            })();
            try {
                await stopPromise;
            } finally {
                stopPromise = null;
            }
        },
        emit: (action) => {
            actionServer?.broadcastAction(action);
        },
    };
    sessionRef = session;

    return session;
};
