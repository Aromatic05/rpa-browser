import crypto from 'node:crypto';
import type { Page } from 'playwright';
import type { Action } from '@rpa/shared/action';
import { ACTION_TYPES } from '@rpa/shared/action';
import type {ExecutionBindings} from '@rpa/executor/execution';
import type {WorkspaceRegistry} from '@rpa/control/workspace';
import type {RecordingState} from '@rpa/executor/recording';
import type {Workflow} from '@rpa/workspace/workflow';

export type RuntimeLifecycleDeps = {
    workspaceRegistry: WorkspaceRegistry;
    runtimeRegistry: ExecutionBindings;
    recordingState: RecordingState;
    navDedupeWindowMs: number;
    pingTimeoutMs: number;
    pingWatchdogIntervalMs: number;
    emit: (action: Action) => void;
    ensureWorkflow: (workspaceName: string) => Workflow;
    ensureRecorder: (state: RecordingState, workspaceName: string, page: Page, tabName: string, navDedupeWindowMs: number) => Promise<void>;
    setRecorderRuntimeEnabled: (page: Page, enabled: boolean) => Promise<void>;
    isWorkspaceRecordingEnabled: (state: RecordingState, workspaceName: string) => boolean;
    attachTabToRecordingManifest: (
        state: RecordingState,
        workspaceName: string,
        tabName: string,
        input?: { tabRef?: string; url?: string },
    ) => void;
    cleanupRecording: (state: RecordingState, tabName: string) => void;
};

export type RuntimeLifecycle = {
    onPageBound: (page: Page, bindingName: string) => void;
    onBindingClosed: (bindingName: string) => void;
    startWatchdog: () => void;
    stopWatchdog: () => void;
    findWorkspaceNameByTabName: (tabName: string) => string | null;
};

export const createRuntimeLifecycle = (deps: RuntimeLifecycleDeps): RuntimeLifecycle => {
    const staleNotifiedTabs = new Set<string>();
    let watchdogTimer: NodeJS.Timeout | null = null;

    const findWorkspaceNameByTabName = (tabName: string): string | null => {
        for (const workspace of deps.workspaceRegistry.listWorkspaces()) {
            if (workspace.tabs.hasTab(tabName)) {
                return workspace.name;
            }
        }
        return null;
    };


    const emitWorkspaceSync = (reason: string, payload: Record<string, unknown>) => {
        deps.emit({
            v: 1,
            id: crypto.randomUUID(),
            type: ACTION_TYPES.WORKSPACE_SYNC,
            payload: { reason, ...payload },
            at: Date.now(),
        });
    };

    const onPageBound = (page: Page, bindingName: string) => {
        const workspaceName = findWorkspaceNameByTabName(bindingName);
        if (!workspaceName) {
            emitWorkspaceSync('unmatched-page-binding', {
                bindingName,
                pageUrl: page.url(),
                knownWorkspaces: deps.workspaceRegistry.listWorkspaces().map((workspace) => workspace.name),
                knownTabs: deps.workspaceRegistry.listWorkspaces().flatMap((workspace) =>
                    workspace.tabs.listTabs().map((tab) => `${workspace.name}/${tab.name}`),
                ),
            });
            return;
        }
        const workspace = deps.workspaceRegistry.getWorkspace(workspaceName)
            || deps.workspaceRegistry.createWorkspace(workspaceName, deps.ensureWorkflow(workspaceName));
        // Tab identity is committed by TabsControl tab.bound handler.
        // onPageBound only binds the Playwright page to an existing tab.
        if (workspace.tabs.hasTab(bindingName)) {
            workspace.tabs.bindPage(bindingName, page);
        }
        deps.runtimeRegistry.bindPage({ workspaceName, tabName: bindingName, page, pageRegistry: workspace.executor.browser.pageRegistry });

        if (deps.isWorkspaceRecordingEnabled(deps.recordingState, workspaceName)) {
            deps.attachTabToRecordingManifest(deps.recordingState, workspaceName, bindingName, {
                tabRef: bindingName,
                url: page.url(),
            });
            void deps.ensureRecorder(deps.recordingState, workspaceName, page, bindingName, deps.navDedupeWindowMs);
            void deps.setRecorderRuntimeEnabled(page, true);
        }

        deps.emit({
            v: 1,
            id: crypto.randomUUID(),
            type: ACTION_TYPES.TAB_BOUND,
            payload: { workspaceName, tabName: bindingName, url: page.url() },
            workspaceName,
            at: Date.now(),
        });
    };

    const onBindingClosed = (bindingName: string) => {
        staleNotifiedTabs.delete(bindingName);
        deps.cleanupRecording(deps.recordingState, bindingName);
    };

    const startWatchdog = () => {
        if (watchdogTimer) {return;}
        watchdogTimer = setInterval(() => {
            for (const workspace of deps.workspaceRegistry.listWorkspaces()) {
                const pageRegistry = workspace.executor.browser.pageRegistry;
                const staleTabs = pageRegistry.listStaleBindings(deps.pingTimeoutMs, Date.now());
                for (const stale of staleTabs) {
                    if (staleNotifiedTabs.has(stale.bindingName)) {continue;}
                    staleNotifiedTabs.add(stale.bindingName);
                    emitWorkspaceSync('ping-timeout', {
                        workspaceName: workspace.name,
                        tabName: stale.bindingName,
                        lastSeenAt: stale.lastSeenAt,
                    });
                    void pageRegistry.closePage(stale.bindingName);
                }
            }
        }, deps.pingWatchdogIntervalMs);
    };

    const stopWatchdog = () => {
        if (!watchdogTimer) {return;}
        clearInterval(watchdogTimer);
        watchdogTimer = null;
    };

    return {
        onPageBound,
        onBindingClosed,
        startWatchdog,
        stopWatchdog,
        findWorkspaceNameByTabName,
    };
};

export type McpPageLifecycleDeps = Readonly<{
    workspaceRegistry: WorkspaceRegistry;
    runtimeRegistry: ExecutionBindings;
    recordingState: RecordingState;
    navDedupeWindowMs: number;
    log: (...args: unknown[]) => void;
    ensureRecorder: RuntimeLifecycleDeps['ensureRecorder'];
    isWorkspaceRecordingEnabled: RuntimeLifecycleDeps['isWorkspaceRecordingEnabled'];
    cleanupRecording: RuntimeLifecycleDeps['cleanupRecording'];
}>;

export type McpPageLifecycle = Readonly<{
    onPageBound(page: Page, tabName: string): void;
    onBindingClosed(tabName: string): void;
}>;

export const createMcpPageLifecycle = (deps: McpPageLifecycleDeps): McpPageLifecycle => ({
    onPageBound: (page: Page, tabName: string) => {
        const workspace = deps.workspaceRegistry.listWorkspaces().find((item) => item.tabs.hasTab(tabName)) ?? null;
        if (!workspace) {
            deps.log('unmatched-page-binding', {
                bindingName: tabName,
                pageUrl: page.url(),
                knownWorkspaces: deps.workspaceRegistry.listWorkspaces().map((item) => item.name),
                knownTabs: deps.workspaceRegistry.listWorkspaces().flatMap((item) =>
                    item.tabs.listTabs().map((tab) => `${item.name}/${tab.name}`),
                ),
            });
            return;
        }
        if (deps.isWorkspaceRecordingEnabled(deps.recordingState, workspace.name)) {
            void deps.ensureRecorder(
                deps.recordingState,
                workspace.name,
                page,
                tabName,
                deps.navDedupeWindowMs,
            );
        }
        if (!workspace.tabs.hasTab(tabName)) {
            workspace.tabs.createTab({tabName});
        } else {
            workspace.tabs.bindPage(tabName, page);
        }
        workspace.tabs.setActiveTab(tabName);
        deps.runtimeRegistry.bindPage({
            workspaceName: workspace.name,
            tabName,
            page,
            pageRegistry: workspace.executor.browser.pageRegistry,
        });
    },
    onBindingClosed: (tabName: string) => {
        deps.cleanupRecording(deps.recordingState, tabName);
    },
});
