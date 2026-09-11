import type { Step, StepResult } from '@rpa/script/steps';
import {requireRunStepsWorkspace} from '../../runtime/workspace';
import type { RunStepsDeps } from '../../runtime/contracts';
import { mapTraceError } from '../helpers/target';
import { ensureWorkspaceActiveTab } from '../../runtime/binding';

const findNewWorkspaceTab = async (
    workspace: ReturnType<RunStepsDeps['workspace']>,
    knownTabNames: Set<string>,
    timeoutMs: number,
): Promise<string | null> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const tabs = workspace.tabs.listTabs();
        const created = tabs.find((tab) => !knownTabNames.has(tab.runtimeTabId));
        if (created?.runtimeTabId) {
            return created.runtimeTabId;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const tabs = workspace.tabs.listTabs();
    const created = tabs.find((tab) => !knownTabNames.has(tab.runtimeTabId));
    return created?.runtimeTabId || null;
};

export const executeBrowserCreateTab = async (
    step: Step<'browser.create_tab'>,
    deps: RunStepsDeps,
    workspaceName: string,
): Promise<StepResult> => {
    const workspace = requireRunStepsWorkspace(deps, workspaceName);
    const knownTabNames = new Set(workspace.tabs.listTabs().map((tab) => tab.runtimeTabId));
    const activeTabName = workspace.tabs.getActiveTab()?.runtimeTabId;
    if (!activeTabName) {
        try {
            const tabName = await ensureWorkspaceActiveTab(deps, workspaceName);
            return { stepId: step.id, ok: true, data: { tabName } };
        } catch (error) {
            return {
                stepId: step.id,
                ok: false,
                error: {
                    code: 'ERR_PAGE_BINDING_TIMEOUT',
                    message: error instanceof Error ? error.message : String(error),
                },
            };
        }
    }

    const boundTimeoutMs = deps.config.waitPolicy.pageReadyTimeoutMs || 3000;
    const activeBinding = await deps.runtime.awaitExecutableTab({
        workspace,
        pageRegistry: workspace.browserSession.pageRegistry,
        tabName: activeTabName,
        timeoutMs: boundTimeoutMs,
    });
    const traceCreate = await activeBinding.traceTools['trace.tabs.create']({ workspaceName, timeout: boundTimeoutMs });
    if (!traceCreate.ok) {
        return { stepId: step.id, ok: false, error: mapTraceError(traceCreate.error) };
    }

    const createdTabName = await findNewWorkspaceTab(workspace, knownTabNames, boundTimeoutMs);
    if (!createdTabName) {
        return {
            stepId: step.id,
            ok: false,
            error: {
                code: 'ERR_PAGE_BINDING_TIMEOUT',
                message: 'browser.create_tab failed to discover runtime tab id',
            },
        };
    }

    // CRITICAL CONTRACT:
    // browser.create_tab returns data.tabName as the runtime-created tab identity.
    // Replay/recording must treat this field as create-result output (binding target), not input args.
    return { stepId: step.id, ok: true, data: { tabName: createdTabName } };
};
