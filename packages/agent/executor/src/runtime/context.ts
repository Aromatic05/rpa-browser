import type {Page} from 'playwright';
import type {Action} from '@rpa/shared/action';
import type {CheckpointProvider} from '@rpa/script/checkpoint';
import type {WorkspaceEntityRulesProvider} from '../rules/contracts';
import type {
    WorkspaceServiceStartResult,
    WorkspaceServiceStatusResult,
    WorkspaceServiceStopResult,
} from './service/types';
import type {Workflow} from '@rpa/workflow/storage';
import type {RuntimeTabId} from '@rpa/shared/tab';

/** Low-level execution/replay state. Recording ownership is represented only
 * by WorkspaceActivity; it must never be duplicated here. */
export type WorkspaceState = 'idle' | 'playing' | 'executing';
export type WorkspaceExecutionOwnerKind = 'agent' | 'mcp' | 'dsl' | 'runner' | 'recording' | 'control';
export type WorkspaceExecutionIntent = 'active' | 'paused';
export type WorkspaceExecutionLease = Readonly<{
    token: symbol;
    kind: WorkspaceExecutionOwnerKind;
    id: string;
    startedAt: number;
    intent: WorkspaceExecutionIntent;
}>;

export type WorkspaceTabBindingState = 'unbound' | 'bound' | 'stale';
export type WorkspaceTab = {
    runtimeTabId: RuntimeTabId;
    page: Page | null;
    binding: WorkspaceTabBindingState;
    url: string;
    title: string;
    createdAt: number;
    updatedAt: number;
};

export type WorkspaceTabsPort = {
    createTab(input: {tabName: string; at?: number}): WorkspaceTab;
    awaitTabPage(tabName: string, timeoutMs: number): Promise<Page>;
    createTabPage(tabName: string, input?: {startUrl?: string; newWindow?: boolean}): Promise<Page>;
    bindPage(tabName: string, page: Page): WorkspaceTab | null;
    closeTab(tabName: string): Promise<WorkspaceTab | null>;
    listTabs(): WorkspaceTab[];
    setActiveTab(tabName: string): void;
    getActiveTab(): WorkspaceTab | null;
    hasTab(tabName: string): boolean;
    getTab(tabName: string): WorkspaceTab | null;
    resolveTab(tabName?: string): WorkspaceTab;
    updateTab(tabName: string, patch: Partial<Pick<WorkspaceTab, 'url' | 'title' | 'updatedAt'>>): WorkspaceTab | null;
    reportTab(tabName: string, input: {url?: string; title?: string; at?: number}): WorkspaceTab | null;
    pingTab(tabName: string, input: {url?: string; title?: string; at?: number}): WorkspaceTab | null;
    reassignTab(tabName: string, input: {at?: number}): WorkspaceTab;
    reset(): void;
};

export type ExecutorPageRegistryPort = {
    bindPage(page: Page, hintedBindingName?: string): Promise<string | null>;
    awaitPageBinding(bindingName: string, options: {timeoutMs: number}): Promise<Page>;
    createPageBinding(bindingName: string, input?: {startUrl?: string; newWindow?: boolean}): Promise<Page>;
    closePage(bindingName: string): Promise<void>;
    debugPageBindings(bindingName: string): Promise<{
        knownBindings: string[];
        knownPagesSummary: string[];
    }>;
};

export type WorkspaceBrowserPort = {
    readonly workspaceName: string;
    readonly userDataDir: string;
    readonly wsPort: number | null;
    readonly cdpPort: number | null;
    readonly status: 'stopped' | 'starting' | 'running' | 'stopping';
    readonly pageRegistry: ExecutorPageRegistryPort;
    start(): Promise<void>;
    stop(): Promise<void>;
    emit(action: Action): void;
};

export type WorkspaceCheckpointPort = {
    getProvider(workflow: Workflow): CheckpointProvider;
};

export type WorkspaceEntityRulesPort = {
    getProvider(workflow: Workflow): WorkspaceEntityRulesProvider;
};

export type WorkspaceMcpPort = {
    start(): Promise<WorkspaceServiceStartResult>;
    stop(): Promise<WorkspaceServiceStopResult>;
    status(): WorkspaceServiceStatusResult;
};

/**
 * Executor-facing view of one Workspace.
 * The executor owns no Workspace lifecycle and never sees the global registry.
 */
export type ExecutorWorkspaceContext = {
    name: string;
    workflow: Workflow;
    tabs: WorkspaceTabsPort;
    browserSession: WorkspaceBrowserPort;
    checkpoint: WorkspaceCheckpointPort;
    entityRules: WorkspaceEntityRulesPort;
    mcp: WorkspaceMcpPort;
    state: WorkspaceState;
    executionOwner: symbol | null;
    executionLease: WorkspaceExecutionLease | null;
    createdAt: number;
    updatedAt: number;
};

export type ExecutorActionInput = {
    action: Action;
    workspace: ExecutorWorkspaceContext;
};

export type ExecutorActionResult = {
    reply: Action;
    events: Action[];
};
