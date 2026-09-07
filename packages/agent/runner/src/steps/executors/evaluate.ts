import type { Step, StepResult } from '@rpa/script/steps';
import type { RunStepsDeps } from '../../run_steps_types';
import { awaitPageBoundBinding } from '../helpers/runtime_binding';
import { mapTraceError } from '../helpers/target';

export const executeBrowserEvaluate = async (
    step: Step<'browser.evaluate'>,
    deps: RunStepsDeps,
    workspaceName: string,
): Promise<StepResult> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName);
    const result = await binding.traceTools['trace.page.evaluate']({
        expression: step.args.expression,
        arg: step.args.arg,
    });
    if (!result.ok) {
        return { stepId: step.id, ok: false, error: mapTraceError(result.error) };
    }
    return {
        stepId: step.id,
        ok: true,
        data: result.data,
    };
};
