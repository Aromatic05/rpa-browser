import type { Step, StepResult } from '@rpa/script/steps';
import type {RunStepsDeps, RunStepsExecutionContext} from '../../runtime/contracts';
import { awaitPageBoundBinding } from '../../runtime/binding';
import {executeAtomicType} from '@rpa/snapshot/control';

const pickDelayMs = (min: number, max: number) => {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {return 0;}
    if (max <= min) {return Math.max(0, min);}
    return Math.floor(min + Math.random() * (max - min + 1));
};

export const executeBrowserType = async (
    step: Step<'browser.type'>,
    deps: RunStepsDeps,
    workspaceName: string,
    context?: RunStepsExecutionContext,
): Promise<StepResult> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName, context?.runtimeTabId);
    const result = await executeAtomicType(binding.page, {
        nodeId: step.args.nodeId ?? step.resolve?.hint?.target?.nodeId,
        selector: step.args.selector ?? step.resolve?.hint?.locator?.direct?.query,
    }, step.args.text, {
        timeoutMs: deps.config.waitPolicy.visibleTimeoutMs,
        delayMs: deps.config.humanPolicy.enabled
            ? pickDelayMs(
                deps.config.humanPolicy.typeDelayMsRange.min,
                deps.config.humanPolicy.typeDelayMsRange.max,
            )
            : undefined,
    });
    if (!result.ok) {
        return { stepId: step.id, ok: false, error: {
            code: result.code,
            message: result.message,
            details: result.details,
            ...(result.effectExecution === undefined ? {} : {effectExecution: result.effectExecution}),
        } };
    }
    return {
        stepId: step.id,
        ok: true,
        data: {
            nodeId: result.nodeId,
            controlRef: result.controlRef,
            captureRevision: result.captureRevision,
            resolver: 'snapshot-v2-canonical-locator',
        },
    };
};
