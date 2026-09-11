import type {z} from 'zod';
import {runStepList} from '@rpa/runner/runtime';
import type {StepUnion} from '@rpa/script/steps';
import type {WorkspaceMcpToolDeps} from './contracts';

export const parseInput = <T>(schema: z.ZodType<T>, input: unknown) => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
        return {
            ok: false as const,
            error: { code: 'ERR_BAD_ARGS', message: 'invalid tool arguments', details: parsed.error.issues },
        };
    }
    return { ok: true as const, data: parsed.data };
};

export const buildParseErrorResult = (error: unknown) => ({
    ok: false,
    results: [{ stepId: 'invalid', ok: false, error }],
    error,
});

export const resolveTabNameOrActiveWs = (deps: WorkspaceMcpToolDeps, tabName?: string): string => {
    if (typeof tabName === 'string' && tabName.trim().length > 0) {
        return tabName;
    }
    const activeTab = deps.workspace.tabs.getActiveTab();
    if (activeTab?.runtimeTabId) {
        return activeTab.runtimeTabId;
    }
    throw new Error('active tab not found');
};

const resolveScopeWs = (
    deps: WorkspaceMcpToolDeps,
    tabName: string | undefined,
): { tabName: string } | null => {
    const explicitTabName = typeof tabName === 'string' ? tabName.trim() : '';
    if (explicitTabName) {
        if (!deps.workspace.tabs.hasTab(explicitTabName)) {
            throw new Error('tab not found');
        }
        deps.workspace.tabs.setActiveTab(explicitTabName);
        return { tabName: explicitTabName };
    }
    const activeTab = deps.workspace.tabs.getActiveTab();
    if (!activeTab?.runtimeTabId) {return null;}
    deps.workspace.tabs.setActiveTab(activeTab.runtimeTabId);
    return { tabName: activeTab.runtimeTabId };
};

export const runSingleStepWs = async (
    deps: WorkspaceMcpToolDeps,
    tabName: string | undefined,
    step: StepUnion,
) => {
    const isWorkspaceListStep = step.name === 'browser.list_tabs';
    const scope = isWorkspaceListStep ? null : resolveScopeWs(deps, tabName);
    if (scope) {
        deps.workspace.tabs.setActiveTab(scope.tabName);
    }
    const isReadOnlyStep = step.name === 'browser.get_page_info' || isWorkspaceListStep;
    if (scope && !isReadOnlyStep && deps.awaitTabPage) {
        await deps.awaitTabPage(scope.tabName, deps.config?.waitPolicy.pageReadyTimeoutMs || 1500);
    }
    const { pipe, checkpoint } = await runStepList(deps.workspace.name, [step], deps.runStepsDeps, {
        stopOnError: true,
    });
    const items = pipe.items as Array<{ stepId: string; ok: boolean; data?: unknown; error?: unknown }>;
    const results = items.map((item) => ({ stepId: item.stepId, ok: item.ok, data: item.data, error: item.error }));
    if (checkpoint.status === 'failed') {
        return {
            ok: false,
            results,
            error: results.find((item) => !item.ok)?.error,
        };
    }
    return { ok: results.every((item) => item.ok), results };
};
