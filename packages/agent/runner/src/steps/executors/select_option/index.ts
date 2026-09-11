import { awaitPageBoundBinding } from '../../../runtime/binding';
import type { Step, StepResult } from '@rpa/script/steps';
import type {RunStepsDeps, RunStepsExecutionContext} from '../../../runtime/contracts';
import {executeSelectOptionOnPage} from '@rpa/snapshot/control';

export const executeBrowserSelectOption = async (
    step: Step<'browser.select_option'>,
    deps: RunStepsDeps,
    workspaceName: string,
    context?: RunStepsExecutionContext,
): Promise<StepResult> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName, context?.runtimeTabId);
    const result = await executeSelectOptionOnPage(binding.page, {
        kind: step.args.kind,
        values: step.args.values,
        nodeId: step.args.nodeId ?? step.resolve?.hint?.target?.nodeId,
        selector: step.args.selector,
    }, {
        timeoutMs: deps.config.waitPolicy.visibleTimeoutMs,
    });

    if (!result.ok) {
        return {
            stepId: step.id,
            ok: false,
            error: {
                code: result.code,
                message: result.message,
                details: result.details,
            },
        };
    }

    return {
        stepId: step.id,
        ok: true,
        data: {
            controlRef: result.controlRef,
            selectedValues: result.selectedValues,
            selectedLabels: result.selectedLabels,
            captureRevision: result.captureRevision,
        },
    };
};
