import type { Page } from 'playwright';
import crypto from 'node:crypto';
import type { Action } from '@rpa/shared/action';
import { ACTION_TYPES, ActionError, ERROR_CODES } from '@rpa/shared/action';
import { createTraceTools, type BrowserAutomationTools } from '../trace';
import { installPageMutationObserver } from './page_mutation';
import type { TraceContext, TraceHooks, TraceSink } from '../trace/types';
import type {ExecutorPageRegistryPort, ExecutorWorkspaceContext} from '../context';

export type ExecutionBinding = {
    workspaceName: string;
    tabName: string;
    pageRegistry: ExecutorPageRegistryPort;
    page: Page;
    traceTools: BrowserAutomationTools;
    traceCtx: TraceContext;
};

export type ExecutionBindings = {
    bindPage: (input: { workspaceName: string; tabName: string; page: Page; pageRegistry?: ExecutorPageRegistryPort }) => ExecutionBinding;
    awaitExecutableTab: (input: {
        workspace: ExecutorWorkspaceContext;
        pageRegistry: ExecutorPageRegistryPort;
        tabName: string;
        timeoutMs: number;
    }) => Promise<ExecutionBinding>;
    createExecutableTab: (input: {
        workspace: ExecutorWorkspaceContext;
        pageRegistry: ExecutorPageRegistryPort;
        tabName: string;
        startUrl?: string;
        timeoutMs?: number;
    }) => Promise<ExecutionBinding>;
    resolveBinding: (workspaceName: string, tabName?: string) => Promise<ExecutionBinding>;
    getBinding: (workspaceName: string, tabName: string) => ExecutionBinding | null;
};

type CreateTraceToolsFn = typeof createTraceTools;

type ExecutionBindingsPluginPort = {
    getTraceToolsFactory: () => CreateTraceToolsFn | null;
    onReload: (handler: (plugin: {createTraceTools: CreateTraceToolsFn}) => void) => () => void;
};

type ExecutionBindingsOptions = {
    pageRegistry?: ExecutorPageRegistryPort;
    traceHooks?: TraceHooks;
    traceSinks?: TraceSink[];
    pluginHost?: ExecutionBindingsPluginPort;
    dispatchAction?: (action: Action) => Promise<Action>;
    /** Page lifecycle hook fired whenever a bound page's DOM mutates on its own. */
    onPageMutation?: (page: Page) => void;
};

const isBindableUrl = (url: string): boolean => {
    if (!url) {return false;}
    return /^(https?:|file:|about:blank)/.test(url);
};

export const createExecutionBindings = (options: ExecutionBindingsOptions): ExecutionBindings => {
    const bindings = new Map<string, ExecutionBinding>();
    const workspaceTabs = new Map<string, Set<string>>();
    const activeTabs = new Map<string, string>();
    const keyOf = (workspaceName: string, tabName: string) => `${workspaceName}::${tabName}`;
    const resolveCreateTraceTools = (): CreateTraceToolsFn => options.pluginHost?.getTraceToolsFactory() || createTraceTools;

    if (options.pluginHost) {
        options.pluginHost.onReload((plugin) => {
            for (const binding of bindings.values()) {
                const { tools, ctx } = plugin.createTraceTools({
                    page: binding.page,
                    context: binding.page.context(),
                    pageRegistry: binding.pageRegistry,
                    workspaceName: binding.workspaceName,
                    dispatchAction: options.dispatchAction,
                    sinks: options.traceSinks,
                    hooks: options.traceHooks,
                    tags: { workspaceName: binding.workspaceName, tabName: binding.tabName },
                });
                binding.traceTools = tools;
                binding.traceCtx = ctx;
            }
        });
    }

    const createBinding = (workspaceName: string, tabName: string, page: Page, pageRegistry: ExecutorPageRegistryPort): ExecutionBinding => {
        const { tools, ctx } = resolveCreateTraceTools()({
            page,
            context: page.context(),
            pageRegistry,
            workspaceName,
            dispatchAction: options.dispatchAction,
            sinks: options.traceSinks,
            hooks: options.traceHooks,
            tags: { workspaceName, tabName },
        });
        const binding: ExecutionBinding = { workspaceName, tabName, pageRegistry, page, traceTools: tools, traceCtx: ctx };
        if (options.onPageMutation) {
            void installPageMutationObserver(page, () => options.onPageMutation?.(page)).catch(() => undefined);
        }
        const key = keyOf(workspaceName, tabName);
        bindings.set(key, binding);
        const tabs = workspaceTabs.get(workspaceName) || new Set<string>();
        tabs.add(tabName);
        workspaceTabs.set(workspaceName, tabs);
        activeTabs.set(workspaceName, tabName);
        page.on('close', () => {
            bindings.delete(key);
            const tabsForWorkspace = workspaceTabs.get(workspaceName);
            tabsForWorkspace?.delete(tabName);
            if (tabsForWorkspace?.size === 0) {
                workspaceTabs.delete(workspaceName);
            }
            if (activeTabs.get(workspaceName) === tabName) {
                activeTabs.delete(workspaceName);
            }
        });
        return binding;
    };

    const bindPage = (input: { workspaceName: string; tabName: string; page: Page; pageRegistry?: ExecutorPageRegistryPort }): ExecutionBinding => {
        const existing = bindings.get(keyOf(input.workspaceName, input.tabName));
        if (existing?.page === input.page) {
            activeTabs.set(input.workspaceName, input.tabName);
            return existing;
        }
        const pageRegistry = input.pageRegistry ?? options.pageRegistry;
        if (!pageRegistry) {
            throw new Error(`pageRegistry is required to bind page: ${input.workspaceName}/${input.tabName}`);
        }
        return createBinding(input.workspaceName, input.tabName, input.page, pageRegistry);
    };

    const buildTimeoutError = async (input: {
        workspace: ExecutorWorkspaceContext;
        pageRegistry: ExecutorPageRegistryPort;
        tabName: string;
        timeoutMs: number;
    }) => {
        const runtimeTab = input.workspace.tabs.getTab(input.tabName);
        const debug = await input.pageRegistry.debugPageBindings(input.tabName);
        return new ActionError(
            ERROR_CODES.ERR_PAGE_BINDING_TIMEOUT,
            `page binding timeout: ${input.workspace.name}/${input.tabName}`,
            {
                workspaceName: input.workspace.name,
                tabName: input.tabName,
                tabExists: Boolean(runtimeTab),
                tabUrl: runtimeTab?.url || '',
                tabTitle: runtimeTab?.title || '',
                hasRuntimeTabPage: Boolean(runtimeTab?.page && !runtimeTab.page.isClosed()),
                hasExecutionBinding: Boolean(bindings.get(keyOf(input.workspace.name, input.tabName))),
                isBindableUrl: isBindableUrl(runtimeTab?.url || ''),
                knownTabs: input.workspace.tabs.listTabs().map((tab) => ({
                    tabName: tab.runtimeTabId,
                    url: tab.url,
                    title: tab.title,
                    hasPage: Boolean(tab.page && !tab.page.isClosed()),
                })),
                knownBindings: debug.knownBindings,
                knownPagesSummary: debug.knownPagesSummary,
                timeoutMs: input.timeoutMs,
            },
        );
    };

    const awaitExecutableTab: ExecutionBindings['awaitExecutableTab'] = async (input) => {
        try {
            const page = await input.pageRegistry.awaitPageBinding(input.tabName, { timeoutMs: input.timeoutMs });
            if (input.workspace.tabs.hasTab(input.tabName)) {
                input.workspace.tabs.bindPage(input.tabName, page);
                input.workspace.tabs.updateTab(input.tabName, { url: page.url() });
            }
            return bindPage({
                workspaceName: input.workspace.name,
                tabName: input.tabName,
                page,
                pageRegistry: input.pageRegistry,
            });
        } catch {
            throw await buildTimeoutError(input);
        }
    };

    const createExecutableTab: ExecutionBindings['createExecutableTab'] = async (input) => {
        let page: Page;
        if (options.dispatchAction) {
            const opened = await options.dispatchAction({
                v: 1,
                id: crypto.randomUUID(),
                type: ACTION_TYPES.TAB_OPEN,
                workspaceName: input.workspace.name,
                payload: {
                    source: 'execution.createExecutableTab',
                    createId: input.tabName,
                    ...(input.startUrl ? {startUrl: input.startUrl} : {}),
                },
                at: Date.now(),
            });
            if (opened.type.endsWith('.failed')) {
                const payload = typeof opened.payload === 'object' && opened.payload !== null
                    ? opened.payload as Record<string, unknown>
                    : {};
                const message = typeof payload.message === 'string' && payload.message
                    ? payload.message
                    : `tab.open failed: ${input.workspace.name}/${input.tabName}`;
                throw new Error(message);
            }
            page = await input.pageRegistry.awaitPageBinding(input.tabName, {
                timeoutMs: input.timeoutMs ?? 3000,
            });
            if (!input.workspace.tabs.hasTab(input.tabName)) {
                throw new Error(`runtime tab missing after explicit lifecycle bind: ${input.workspace.name}/${input.tabName}`);
            }
        } else {
            // Isolated/browserless compositions have no extension lifecycle.
            // They may materialize a Page directly, but production must never
            // bypass tab.open because that would create a second tab identity owner.
            page = await input.pageRegistry.createPageBinding(input.tabName, { startUrl: input.startUrl });
            if (!input.workspace.tabs.hasTab(input.tabName)) {
                input.workspace.tabs.createTab({ tabName: input.tabName });
            }
        }
        input.workspace.tabs.bindPage(input.tabName, page);
        input.workspace.tabs.updateTab(input.tabName, { url: page.url() });
        input.workspace.tabs.setActiveTab(input.tabName);
        return bindPage({
            workspaceName: input.workspace.name,
            tabName: input.tabName,
            page,
            pageRegistry: input.pageRegistry,
        });
    };

    const resolveBinding = async (workspaceName: string, tabName?: string): Promise<ExecutionBinding> => {
        if (tabName) {
            const bound = bindings.get(keyOf(workspaceName, tabName));
            if (!bound) {throw new Error(`page not bound: ${workspaceName}/${tabName}`);}
            activeTabs.set(workspaceName, tabName);
            return bound;
        }
        const activeTab = activeTabs.get(workspaceName);
        if (activeTab) {
            const bound = bindings.get(keyOf(workspaceName, activeTab));
            if (bound) {return bound;}
        }
        throw new Error(`no active binding: ${workspaceName}`);
    };

    return {
        bindPage,
        awaitExecutableTab,
        createExecutableTab,
        resolveBinding,
        getBinding: (workspaceName, tabName) => bindings.get(keyOf(workspaceName, tabName)) || null,
    };
};
