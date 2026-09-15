import type {Step, StepResult} from '@rpa/script/steps';
import type {RunStepsDeps, RunStepsExecutionContext} from '../../runtime/contracts';
import {awaitPageBoundBinding} from '../../runtime/binding';
import {executeAtomicSetChecked} from '@rpa/snapshot/control';

export const executeBrowserSetChecked = async (
    step: Step<'browser.set_checked'>,
    deps: RunStepsDeps,
    workspaceName: string,
    context?: RunStepsExecutionContext,
): Promise<StepResult> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName, context?.runtimeTabId);
    const result = await executeAtomicSetChecked(binding.page, {
        nodeId: step.args.nodeId ?? step.resolve?.hint?.target?.nodeId,
        selector: step.args.selector ?? step.resolve?.hint?.locator?.direct?.query,
    }, step.args.checked, {
        timeoutMs: deps.config.waitPolicy.visibleTimeoutMs,
    });
    if (!result.ok) {
        return {stepId: step.id, ok: false, error: {
            code: result.code,
            message: result.message,
            details: result.details,
            ...(result.effectExecution === undefined ? {} : {effectExecution: result.effectExecution}),
        }};
    }
    return {
        stepId: step.id,
        ok: true,
        data: {
            nodeId: result.nodeId,
            controlRef: result.controlRef,
            captureRevision: result.captureRevision,
            resolver: 'snapshot-v2-canonical-locator',
            checked: step.args.checked,
        },
    };
};
