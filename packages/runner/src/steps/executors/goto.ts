import type { Step, StepResult } from '@rpa/script/steps';
import type { RunStepsDeps } from '../../run_steps_types';
import { awaitPageBoundBinding } from '../helpers/runtime_binding';
import { mapTraceError } from '../helpers/target';

export const executeBrowserGoto = async (
    step: Step<'browser.goto'>,
    deps: RunStepsDeps,
    workspaceName: string,
): Promise<StepResult> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName);
    const timeout = deps.config.waitPolicy.navigationTimeoutMs;
    const currentUrl = binding.page.url();
    if (currentUrl === step.args.url) {
        return { stepId: step.id, ok: true };
    }
    const result = await binding.traceTools['trace.page.goto']({ url: step.args.url, timeout });
    if (!result.ok) {
        return { stepId: step.id, ok: false, error: mapTraceError(result.error) };
    }
    return { stepId: step.id, ok: true };
};
