import {requireRunStepsWorkspace} from '../runtime/workspace';
import type {StepResult as ExecStepResult, StepUnion} from '@rpa/script/steps';
import {injectStepResolve} from '@rpa/script/steps';
import {getLogger} from '@rpa/shared/logging';
import {shouldMarkPageSessionDirtyByStep} from '../session';
import type {ExecuteStepRuntimeOptions, RunStepsDeps} from '../runtime/contracts';
import type {RuntimeTabId} from '@rpa/shared/tab';
import {resolveStepEntityRulesExecution} from '@rpa/executor/rules';
import {recordedFrameFailure} from '@rpa/snapshot/control';
import {resolveStepArgsRefs} from './step_refs';

const stepLogger = getLogger('step');
const FRAME_ACTIONS = new Set(['browser.click', 'browser.fill', 'browser.type', 'browser.select_option', 'browser.press_key']);

const markPageSessionDirtyAfterStep = async (
    deps: RunStepsDeps,
    workspaceName: string,
    step: StepUnion,
    runtimeTabId?: RuntimeTabId,
): Promise<void> => {
    try {
        const workspace = requireRunStepsWorkspace(deps, workspaceName);
        const tabName = runtimeTabId ?? workspace.tabs.getActiveTab()?.runtimeTabId;
        if (!tabName) {throw new Error(`active tab not found: ${workspaceName}`);}
        const binding = await deps.runtime.awaitExecutableTab({
            workspace,
            pageRegistry: workspace.browserSession.pageRegistry,
            tabName,
            timeoutMs: deps.config.waitPolicy.pageReadyTimeoutMs,
        });
        deps.pageSession.markDirty(binding.page, 'interaction');
    } catch (error) {
        stepLogger('[runner] snapshot dirty mark failed', {
            step: step.name,
            error: error instanceof Error ? error.message : String(error),
        });
    }
};

export const executeStepWithRuntimeContracts = async (
    step: StepUnion,
    workspaceName: string,
    deps: RunStepsDeps,
    options: ExecuteStepRuntimeOptions = {},
): Promise<ExecStepResult> => {
    const runLocalStepResults = options.runLocalStepResults ?? {};
    const executors = deps.pluginHost.getExecutors();
    if (!Object.prototype.hasOwnProperty.call(executors, step.name)) {
        stepLogger('[runner] missing executor', step.name);
        return {
            stepId: step.id,
            ok: false,
            error: {code: 'ERR_NOT_FOUND', message: `executor not found for step: ${step.name}`},
        };
    }
    const resolvedStep = resolveStepArgsRefs(step, {
        getResult: (stepId) => Object.prototype.hasOwnProperty.call(runLocalStepResults, stepId)
            ? runLocalStepResults[stepId]
            : undefined,
    });
    if (!resolvedStep.ok) {return {stepId: step.id, ok: false, error: resolvedStep.error};}

    const runtimeStep = injectStepResolve(resolvedStep.step, options.stepResolves);
    if (!runtimeStep.ok) {return {stepId: step.id, ok: false, error: runtimeStep.error};}

    const entityRules = resolveStepEntityRulesExecution(
        runtimeStep.step.entityRules,
        deps.config.entityRules,
        options.entityRulesProvider ?? deps.entityRulesProvider?.(),
    );
    if (entityRules.status === 'invalid') {
        return {
            stepId: step.id,
            ok: false,
            error: {
                code: 'ERR_BAD_ARGS',
                message: `step ${step.id} has invalid entityRules control`,
                details: {stepId: step.id, reason: entityRules.reason},
            },
        };
    }
    if (entityRules.status === 'unavailable') {
        return {
            stepId: step.id,
            ok: false,
            error: {
                code: 'ERR_NOT_FOUND',
                message: `entity_rules provider is unavailable for step ${step.id}`,
                details: {
                    stepId: step.id,
                    stepName: step.name,
                    selection: entityRules.selection,
                    profiles: entityRules.profiles,
                    strict: entityRules.strict,
                    reason: entityRules.reason,
                },
            },
        };
    }

    const fn = executors[step.name];
    const hint = runtimeStep.step.resolve?.hint;
    if ((hint?.raw?.framePath !== undefined || (options.recordingReplay && hint?.locator?.scope?.kind === 'iframe'))
        && !FRAME_ACTIONS.has(step.name)) {
        return {stepId: step.id, ok: false, error: recordedFrameFailure('unsupported')};
    }
    const mayMutatePage = shouldMarkPageSessionDirtyByStep(runtimeStep.step.name, runtimeStep.step.args);
    try {
        return await fn(runtimeStep.step, deps, workspaceName, {
            runtimeTabId: options.runtimeTabId,
            recordingReplay: options.recordingReplay,
            checkpointProvider: options.checkpointProvider,
            entityRulesProvider: options.entityRulesProvider,
            entityRulesResolver: options.entityRulesResolver,
            resolveResolver: options.resolveResolver,
        });
    } finally {
        if (mayMutatePage) {
            await markPageSessionDirtyAfterStep(deps, workspaceName, runtimeStep.step, options.runtimeTabId);
        }
    }
};
