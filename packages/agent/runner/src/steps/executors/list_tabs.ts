import type { Step, StepResult } from '@rpa/script/steps';
import {requireRunStepsWorkspace} from '../../runtime/workspace';
import type { RunStepsDeps } from '../../runtime/contracts';

export const executeBrowserListTabs = async (
    step: Step<'browser.list_tabs'>,
    deps: RunStepsDeps,
    workspaceName: string,
): Promise<StepResult> => {
    const workspace = requireRunStepsWorkspace(deps, workspaceName);
    const activeTabName = workspace.tabs.getActiveTab()?.runtimeTabId;
    return {
        stepId: step.id,
        ok: true,
        data: {
            tab_id: activeTabName,
            tabs: workspace.tabs.listTabs().filter((tab) => tab.page && !tab.page.isClosed()).map((tab) => ({
                tabName: tab.runtimeTabId,
                url: tab.url,
                title: tab.title,
                active: tab.runtimeTabId === activeTabName,
            })),
        },
    };
};
