import type { Step, StepResult } from '@rpa/script/steps';
import type {RunStepsDeps, RunStepsExecutionContext} from '../../runtime/contracts';
import { awaitPageBoundBinding } from '../../runtime/binding';
import { mapTraceError } from '../helpers/target';

export const executeBrowserReload = async (
    step: Step<'browser.reload'>,
    deps: RunStepsDeps,
    workspaceName: string,
    context?: RunStepsExecutionContext,
): Promise<StepResult> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName, context?.runtimeTabId);
    const result = await binding.traceTools['trace.page.reload']({ timeout: deps.config.waitPolicy.navigationTimeoutMs });
    if (!result.ok) {
        return { stepId: step.id, ok: false, error: mapTraceError(result.error) };
    }
    return { stepId: step.id, ok: true };
};
