import crypto from 'node:crypto';
import {requireRunStepsWorkspace} from './workspace';
import type { RunStepsDeps } from './contracts';
import type { ExecutionBinding } from '@rpa/executor/execution';
import type {ExecutorWorkspaceContext} from '@rpa/executor/context';
import {asRuntimeTabId, type RuntimeTabId} from '@rpa/shared/tab';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const findLiveTab = (workspace: ExecutorWorkspaceContext) => {
    const active = workspace.tabs.getActiveTab();
    if (active?.page && !active.page.isClosed()) {return active;}
    return workspace.tabs.listTabs().find((tab) => tab.page && !tab.page.isClosed()) || null;
};

const waitForLiveTab = async (workspace: ExecutorWorkspaceContext, timeoutMs: number) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const tab = findLiveTab(workspace);
        if (tab) {return tab;}
        await sleep(50);
    }
    return findLiveTab(workspace);
};

export const ensureWorkspaceActiveTab = async (
    deps: RunStepsDeps,
    workspaceName: string,
): Promise<RuntimeTabId> => {
    const workspace = requireRunStepsWorkspace(deps, workspaceName);
    const existing = findLiveTab(workspace);
    if (existing) {
        if (workspace.tabs.getActiveTab()?.runtimeTabId !== existing.runtimeTabId) {
            workspace.tabs.setActiveTab(existing.runtimeTabId);
        }
        return existing.runtimeTabId;
    }

    await workspace.browserSession.start();
    const bootstrapTimeoutMs = Math.max(deps.config.waitPolicy.pageReadyTimeoutMs, 3000);
    const startupTab = await waitForLiveTab(workspace, bootstrapTimeoutMs);
    if (startupTab) {
        if (workspace.tabs.getActiveTab()?.runtimeTabId !== startupTab.runtimeTabId) {
            workspace.tabs.setActiveTab(startupTab.runtimeTabId);
        }
        return startupTab.runtimeTabId;
    }

    const tabName = asRuntimeTabId(crypto.randomUUID());
    await deps.runtime.createExecutableTab({
        workspace,
        pageRegistry: workspace.browserSession.pageRegistry,
        tabName,
        startUrl: 'about:blank',
        timeoutMs: bootstrapTimeoutMs,
    });
    return tabName;
};

export const awaitPageBoundBinding = async (
    deps: RunStepsDeps,
    workspaceName: string,
    tabName?: string,
): Promise<ExecutionBinding> => {
    const workspace = requireRunStepsWorkspace(deps, workspaceName);
    const resolvedTabName = tabName || await ensureWorkspaceActiveTab(deps, workspaceName);
    await deps.runtime.awaitExecutableTab({
        workspace,
        pageRegistry: workspace.browserSession.pageRegistry,
        tabName: resolvedTabName,
        timeoutMs: deps.config.waitPolicy.pageReadyTimeoutMs,
    });
    const binding = await deps.runtime.resolveBinding(workspaceName, resolvedTabName);
    return binding;
};
