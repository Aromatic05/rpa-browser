import type { Step, StepResult } from '@rpa/script/steps';
import type {RunStepsDeps, RunStepsExecutionContext} from '../../runtime/contracts';
import { awaitPageBoundBinding } from '../../runtime/binding';
import { mapTraceError } from '../helpers/target';

export const executeBrowserReadNetwork = async (
    step: Step<'browser.read_network'>,
    deps: RunStepsDeps,
    workspaceName: string,
    context?: RunStepsExecutionContext,
): Promise<StepResult> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName, context?.runtimeTabId);
    const result = await binding.traceTools['trace.page.readNetwork']({
        limit: step.args.limit,
    });
    if (!result.ok) {
        return { stepId: step.id, ok: false, error: mapTraceError(result.error) };
    }
    return {
        stepId: step.id,
        ok: true,
        data: result.data || [],
    };
};
