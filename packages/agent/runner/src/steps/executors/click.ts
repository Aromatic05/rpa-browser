import type { Step, StepResult } from '@rpa/script/steps';
import type {RunStepsDeps, RunStepsExecutionContext} from '../../runtime/contracts';
import { awaitPageBoundBinding } from '../../runtime/binding';
import { pickDelayMs, waitForHumanDelay } from '../helpers/delay';
import {executeAtomicClick} from '@rpa/snapshot/control';

export const executeBrowserClick = async (
    step: Step<'browser.click'>,
    deps: RunStepsDeps,
    workspaceName: string,
    context?: RunStepsExecutionContext,
): Promise<StepResult> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName, context?.runtimeTabId);
    const target = targetFromStep(step);
    if (!target.nodeId && !target.selector) {
        return failed(step.id, 'ERR_BAD_ARGS', 'browser.click requires an exact nodeId or selector', undefined, 'not_started');
    }

    try {
        await binding.page.waitForLoadState('domcontentloaded', {
            timeout: deps.config.waitPolicy.pageReadyTimeoutMs,
        });
    } catch (error) {
        return failed(step.id, 'ERR_PAGE_NOT_READY', 'page readiness wait failed: domcontentloaded', {
            reason: error instanceof Error ? error.message : String(error),
        }, 'not_started');
    }

    const result = await executeAtomicClick(binding.page, target, {
        timeoutMs: deps.config.waitPolicy.candidateClickTimeoutMs,
        button: step.args.options?.button,
        double: step.args.options?.double,
    });
    if (!result.ok) {return failed(step.id, result.code, result.message, result.details, result.effectExecution);}

    if (deps.config.humanPolicy.enabled) {
        const delayMs = pickDelayMs(
            deps.config.humanPolicy.clickDelayMsRange.min,
            deps.config.humanPolicy.clickDelayMsRange.max,
        );
        if (delayMs > 0) {await waitForHumanDelay(binding.page, delayMs);}
    }
    return success(step.id, result);
};

const targetFromStep = (step: Step<'browser.click'>) => ({
    nodeId: step.args.nodeId ?? step.resolve?.hint?.target?.nodeId,
    selector: step.args.selector ?? step.resolve?.hint?.locator?.direct?.query,
});

const success = (stepId: string, result: { nodeId: string; controlRef?: string; captureRevision: number }): StepResult => ({
    stepId,
    ok: true,
    data: {
        nodeId: result.nodeId,
        controlRef: result.controlRef,
        captureRevision: result.captureRevision,
        resolver: 'snapshot-v2-canonical-locator',
    },
});

const failed = (
    stepId: string,
    code: string,
    message: string,
    details?: unknown,
    effectExecution?: 'not_started' | 'unknown',
): StepResult => ({
    stepId,
    ok: false,
    error: {code, message, details, ...(effectExecution === undefined ? {} : {effectExecution})},
});
