import type {RunStepsDeps} from '@rpa/runner/runtime';
import {
    revealPageSessionBusinessEntity,
    type PageSessionEntityRevealResult,
} from '@rpa/runner/session';
import type {WorkspaceTabs} from './tabs';

export type WorkspaceEntityRevealMode = 'hover' | 'reveal';

export type WorkspaceEntityRevealInput = Readonly<{
    profileName: string;
    businessTag: string;
    tabName?: string;
    mode: WorkspaceEntityRevealMode;
    highlightMs?: number;
}>;

export type WorkspaceEntityReveal = (
    input: WorkspaceEntityRevealInput,
) => Promise<PageSessionEntityRevealResult>;

export const createWorkspaceEntityReveal = (options: Readonly<{
    workspaceName: string;
    tabs: WorkspaceTabs;
    runStepsDeps: RunStepsDeps;
}>): WorkspaceEntityReveal => async (input) => {
    const activeTabName = options.tabs.getActiveTab()?.runtimeTabId ?? null;
    const requested = input.tabName ?? activeTabName;
    if (!requested || !options.tabs.hasTab(requested)) {
        return {status: 'stale', message: 'entity page is not currently available'};
    }
    if (input.mode === 'hover' && activeTabName !== requested) {
        return {status: 'stale', message: 'entity page is not currently available'};
    }
    if (input.mode === 'reveal') {options.tabs.setActiveTab(requested);}
    const page = await options.tabs.awaitTabPage(
        requested,
        options.runStepsDeps.config.waitPolicy.pageReadyTimeoutMs || 1500,
    );
    if (page.isClosed()) {
        return {status: 'stale', message: 'entity page is not currently available'};
    }
    return await revealPageSessionBusinessEntity(
        options.runStepsDeps,
        options.workspaceName,
        page,
        {
            profileName: input.profileName,
            businessTag: input.businessTag,
            scrollIntoView: input.mode === 'reveal',
            ...(input.highlightMs === undefined ? {} : {highlightMs: input.highlightMs}),
        },
    );
};
