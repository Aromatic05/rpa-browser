import type { Step, StepResult } from '@rpa/script/steps';
import {requireRunStepsWorkspace} from '../../workspace';
import type { RunStepsDeps } from '../../run_steps_types';

export const executeBrowserListTabs = async (
    step: Step<'browser.list_tabs'>,
    deps: RunStepsDeps,
    workspaceName: string,
): Promise<StepResult> => {
    const workspace = requireRunStepsWorkspace(deps, workspaceName);
    const activeTabName = workspace.tabs.getActiveTab()?.name;
    return {
        stepId: step.id,
        ok: true,
        data: {
            tab_id: activeTabName,
            tabs: workspace.tabs.listTabs().filter((tab) => tab.page && !tab.page.isClosed()).map((tab) => ({
                tabName: tab.name,
                url: tab.url,
                title: tab.title,
                active: tab.name === activeTabName,
            })),
        },
    };
};
