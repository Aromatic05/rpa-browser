import crypto from 'node:crypto';
import {requireRunStepsWorkspace} from '../runtime/workspace';
import type { StepResult as ExecStepResult, StepUnion } from '@rpa/script/steps';
import { resolveStepArgsRefs } from './step_refs';
import {runCheckpoint} from '../recovery';
import type {Checkpoint as RunnerCheckpoint, CheckpointProvider} from '@rpa/script/checkpoint';
import { getFailedCtx } from '../recovery/failed_ctx';
import { getLogger } from '@rpa/shared/logging';
import {shouldMarkPageSessionDirtyByStep} from '../session';
import type {
    Checkpoint,
    ExecuteStepRuntimeOptions,
    ResultPipe,
    RunLocalStepResults,
    RunSignal,
    RunStatus,
    RunStepsDeps,
    RunStepsRequest,
    SignalChannel,
    StepEvent,
    StepResult,
    StepSink,
    StepsQueue,
} from '../runtime/contracts';
import type { StepResolve } from '@rpa/script/steps';
import {injectStepResolve} from '@rpa/script/steps';
import type { DslEntityRulesResolver, DslResolveResolver } from '@rpa/executor/language';
import { resolveStepEntityRulesExecution, type WorkspaceEntityRulesProvider } from '@rpa/executor/rules';
import { summarizeStepArgs } from './step_event_summary';
import {
    closeResultPipe,
    closeStepsQueue,
    createResultPipe,
    createSignalChannel,
    createStepsQueue,
    pushResultPipe,
    waitForRunInput,
} from '../runtime/channels';
import {resolveRunExecutionClosure, type RunExecutionClosure} from './run_closure';

export type {
    Checkpoint,
    ExecuteStepRuntimeOptions,
    ResultPipe,
    RunLocalStepResults,
    RunSignal,
    RunStatus,
    RunStepsDeps,
    RunStepsExecutionContext,
    RunStepsRequest,
    SignalChannel,
    StepEvent,
    StepResult,
    StepSink,
    StepsQueue,
} from '../runtime/contracts';

const stepLogger = getLogger('step');

export class MemoryStepSink implements StepSink {
    events: StepEvent[] = [];
    write(event: StepEvent): void {
        this.events.push(event);
    }
}

export const createConsoleStepSink = (prefix = '[step]'): StepSink => ({
    write: (event) => {
        const iso = new Date(event.ts).toISOString();
        if (event.type === 'step.start') {
            stepLogger(
                `${prefix} start ts=${event.ts} iso=${iso} workspace=${event.workspaceName} step=${event.stepId} name=${event.name}`,
            );
            return;
        }
        stepLogger(
            `${prefix} end ts=${event.ts} iso=${iso} workspace=${event.workspaceName} step=${event.stepId} name=${event.name} ok=${event.ok} ms=${event.durationMs}`,
        );
    },
});

const writeStepEvent = async (sinks: StepSink[] | undefined, event: StepEvent) => {
    if (!sinks || sinks.length === 0) {return;}
    const results = await Promise.allSettled(
        sinks.map(async (sink) => {await sink.write(event);}),
    );
    for (const result of results) {
        if (result.status !== 'rejected') {continue;}
        try {
            stepLogger('[runner] step sink write failed', {
                eventType: event.type,
                stepId: event.stepId,
                error: result.reason instanceof Error ? result.reason.message : String(result.reason),
            });
        } catch {
            // Observability failures must never alter execution.
        }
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
            error: { code: 'ERR_NOT_FOUND', message: `executor not found for step: ${step.name}` },
        };
    }
    const resolvedStep = resolveStepArgsRefs(step, {
        getResult: (stepId) => {
            if (!Object.prototype.hasOwnProperty.call(runLocalStepResults, stepId)) {
                return undefined;
            }
            return runLocalStepResults[stepId];
        },
    });
    if (!resolvedStep.ok) {
        return {
            stepId: step.id,
            ok: false,
            error: resolvedStep.error,
        };
    }

    const runtimeStep = injectStepResolve(resolvedStep.step, options.stepResolves);
    if (!runtimeStep.ok) {
        return {
            stepId: step.id,
            ok: false,
            error: runtimeStep.error,
        };
    }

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
                details: { stepId: step.id, reason: entityRules.reason },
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
    const mayMutatePage = shouldMarkPageSessionDirtyByStep(runtimeStep.step.name, runtimeStep.step.args);
    try {
        return await fn(runtimeStep.step, deps, workspaceName, {
            checkpointProvider: options.checkpointProvider,
            entityRulesProvider: options.entityRulesProvider,
            entityRulesResolver: options.entityRulesResolver,
            resolveResolver: options.resolveResolver,
        });
    } finally {
        if (mayMutatePage) {
            await markPageSessionDirtyAfterStep(deps, workspaceName, runtimeStep.step);
        }
    }
};

const executeOne = async (
    step: StepUnion,
    workspaceName: string,
    runLocalStepResults: RunLocalStepResults,
    deps: RunStepsDeps,
    stepResolves?: Record<string, StepResolve>,
    checkpointProvider?: CheckpointProvider,
    entityRulesProvider?: WorkspaceEntityRulesProvider,
    entityRulesResolver?: DslEntityRulesResolver,
    resolveResolver?: DslResolveResolver,
): Promise<ExecStepResult> => await executeStepWithRuntimeContracts(step, workspaceName, deps, {
    runLocalStepResults,
    stepResolves,
    checkpointProvider,
    entityRulesProvider,
    entityRulesResolver,
    resolveResolver,
});

const markPageSessionDirtyAfterStep = async (
    deps: RunStepsDeps,
    workspaceName: string,
    step: StepUnion,
): Promise<void> => {
    try {
        const workspace = requireRunStepsWorkspace(deps, workspaceName);
        const tabName = workspace.tabs.getActiveTab()?.name;
        if (!tabName) {
            throw new Error(`active tab not found: ${workspaceName}`);
        }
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


const writeRunnerStepResultCache = async (
    deps: RunStepsDeps,
    workspaceName: string,
    runId: string,
    result: ExecStepResult,
) => {
    try {
        const workspace = requireRunStepsWorkspace(deps, workspaceName);
        const tabName = workspace.tabs.getActiveTab()?.name;
        if (!tabName) {return;}
        const binding = await deps.runtime.awaitExecutableTab({
            workspace,
            pageRegistry: workspace.browserSession.pageRegistry,
            tabName,
            timeoutMs: deps.config.waitPolicy.pageReadyTimeoutMs,
        });
        const cache = binding.traceCtx.cache as {
            runnerStepResults?: Record<string, unknown>;
            runnerStepResultsRunId?: string;
        };
        if (cache.runnerStepResultsRunId !== runId) {
            cache.runnerStepResultsRunId = runId;
            cache.runnerStepResults = {};
        }
        cache.runnerStepResults = cache.runnerStepResults || {};
        cache.runnerStepResults[result.stepId] = {
            ok: result.ok,
            data: result.data,
            error: result.error,
        };
    } catch {
        // best effort only
    }
};

const checkpointOf = (runId: string, workspaceName: string, status: RunStatus, cursor: number): Checkpoint => ({
    runId,
    workspaceName,
    status,
    cursor,
    updatedAt: Date.now(),
});

const requireCheckpointMaxAttempts = (value: number | undefined): number => {
    if (value === undefined) {return Number.MAX_SAFE_INTEGER;}
    const resolved = value;
    if (!Number.isSafeInteger(resolved) || resolved < 0) {
        throw new Error('checkpointMaxAttempts must be a non-negative finite integer');
    }
    return resolved;
};

export const runSteps = async (req: RunStepsRequest, deps: RunStepsDeps): Promise<Checkpoint> => {
    const resolvedDeps = deps;
    const stopOnError = req.stopOnError ?? true;
    const checkpointEnabled = req.checkpointEnabled ?? true;
    const runLocalStepResults: RunLocalStepResults = {};
    let status: RunStatus = 'running';
    let activeStep: StepUnion | undefined;
    let activeCursor = req.stepsQueue.cursor;
    let activeResultPublished = false;
    let checkpointRuntime: RunExecutionClosure | undefined;

    const finish = async (finalStatus: RunStatus): Promise<Checkpoint> => {
        const checkpoint = checkpointOf(req.runId, req.workspaceName, finalStatus, req.stepsQueue.cursor);
        await req.onCheckpoint?.(checkpoint);
        closeStepsQueue(req.stepsQueue);
        closeResultPipe(req.resultPipe);
        return checkpoint;
    };

    const fail = async (error: unknown): Promise<Checkpoint> => {
        const message = error instanceof Error ? error.message : String(error);
        if (activeStep && !activeResultPublished) {
            pushResultPipe(req.resultPipe, {
                runId: req.runId,
                cursor: activeCursor,
                stepId: activeStep.id,
                ok: false,
                error: { code: 'ERR_RUNNER_UNEXPECTED', message },
                ts: Date.now(),
            });
        }
        const checkpoint = checkpointOf(req.runId, req.workspaceName, 'failed', req.stepsQueue.cursor);
        try {
            await req.onCheckpoint?.(checkpoint);
        } catch {
            // The terminal state must still be observable through the return value and closed pipes.
        } finally {
            closeStepsQueue(req.stepsQueue);
            closeResultPipe(req.resultPipe);
        }
        return checkpoint;
    };

    try {
        const checkpointMaxAttempts = requireCheckpointMaxAttempts(req.checkpointMaxAttempts);
        checkpointRuntime = resolveRunExecutionClosure(req, resolvedDeps);
        while (true) {
        while (req.signalChannel.cursor < req.signalChannel.items.length) {
            const event = req.signalChannel.items[req.signalChannel.cursor++];
            if (event.signal === 'halt') {
                status = 'halted';
                return await finish(status);
            }
            if (event.signal === 'flush') {
                req.stepsQueue.items.length = req.stepsQueue.cursor;
                continue;
            }
            if (event.signal === 'suspend') {
                status = 'suspended';
                await req.onCheckpoint?.(checkpointOf(
                    req.runId,
                    req.workspaceName,
                    status,
                    req.stepsQueue.cursor,
                ));
                continue;
            }
            if (event.signal === 'continue' && status === 'suspended') {
                status = 'running';
                await req.onCheckpoint?.(checkpointOf(
                    req.runId,
                    req.workspaceName,
                    status,
                    req.stepsQueue.cursor,
                ));
                continue;
            }
        }

        if (status === 'suspended') {
            await waitForRunInput(req.stepsQueue, req.signalChannel);
            continue;
        }

        if (req.stepsQueue.cursor < req.stepsQueue.items.length) {
            const stepIndex = req.stepsQueue.cursor;
            const step = req.stepsQueue.items[stepIndex];
            req.stepsQueue.cursor += 1;
            activeStep = step;
            activeCursor = stepIndex;
            activeResultPublished = false;

            const startedAt = Date.now();
            await writeStepEvent(resolvedDeps.stepSinks, {
                type: 'step.start',
                ts: startedAt,
                workspaceName: req.workspaceName,
                stepId: step.id,
                name: step.name,
                argsSummary: summarizeStepArgs(step),
            });

            const result = await executeOne(
                step,
                req.workspaceName,
                runLocalStepResults,
                resolvedDeps,
                req.stepResolves,
                checkpointRuntime.provider,
                checkpointRuntime.entityRulesProvider,
                checkpointRuntime.entityRulesResolver,
                checkpointRuntime.resolveResolver,
            );

            await writeStepEvent(resolvedDeps.stepSinks, {
                type: 'step.end',
                ts: Date.now(),
                workspaceName: req.workspaceName,
                stepId: step.id,
                name: step.name,
                ok: result.ok,
                durationMs: Date.now() - startedAt,
                error: result.ok ? undefined : result.error,
            });

            let finalResult = result;
            let nextStatus: RunStatus | undefined;
            if (!result.ok) {
                const checkpointAttempts = new Map<string, number>();
                let failedResult = result;
                while (!failedResult.ok) {
                    const failedCtx = await getFailedCtx({
                        runId: req.runId,
                        workspaceName: req.workspaceName,
                        stepIndex,
                        step,
                        rawResult: failedResult,
                        stopOnError,
                        checkpointEnabled,
                        checkpointAttempt: 0,
                        checkpointAttempts: Object.fromEntries(checkpointAttempts),
                        checkpointMaxAttempts,
                        inCheckpointFlow: false,
                        deps: resolvedDeps,
                        executeStep: (nestedStep, stepResolves) => executeOne(
                            nestedStep,
                            req.workspaceName,
                            runLocalStepResults,
                            resolvedDeps,
                            stepResolves ?? req.stepResolves,
                            checkpointRuntime!.provider,
                            checkpointRuntime!.entityRulesProvider,
                            checkpointRuntime!.entityRulesResolver,
                            checkpointRuntime!.resolveResolver,
                        ),
                        checkpoints: checkpointRuntime.checkpoints,
                        checkpointStepResolves: checkpointRuntime.checkpointStepResolves,
                        checkpointBodies: checkpointRuntime.checkpointBodies,
                        checkpointRuntime,
                    });
                    const checkpointOutput = await runCheckpoint(failedCtx);
                    finalResult = checkpointOutput.finalResult;
                    nextStatus = checkpointOutput.nextStatus;
                    const checkpointId = typeof checkpointOutput.meta?.checkpointId === 'string'
                        ? checkpointOutput.meta.checkpointId
                        : undefined;
                    if (checkpointId) {
                        checkpointAttempts.set(checkpointId, (checkpointAttempts.get(checkpointId) ?? 0) + 1);
                    }
                    if (
                        nextStatus
                        || finalResult.ok
                        || checkpointOutput.meta?.stopReason !== 'checkpoint_retry_failed'
                        || !checkpointId
                    ) {
                        break;
                    }
                    failedResult = finalResult;
                }
            }

            const output: StepResult = {
                runId: req.runId,
                cursor: stepIndex,
                stepId: finalResult.stepId,
                ok: finalResult.ok,
                data: finalResult.data,
                error: finalResult.error,
                ts: Date.now(),
            };
            runLocalStepResults[finalResult.stepId] = {
                ok: finalResult.ok,
                data: finalResult.data,
                error: finalResult.error,
            };
            await writeRunnerStepResultCache(resolvedDeps, req.workspaceName, req.runId, finalResult);
            pushResultPipe(req.resultPipe, output);
            activeResultPublished = true;
            activeStep = undefined;

            if (nextStatus === 'suspended') {
                status = 'suspended';
            } else if (!finalResult.ok && stopOnError) {
                status = 'failed';
            }

            if (status === 'failed') {
                return await finish(status);
            }
            const checkpoint = checkpointOf(req.runId, req.workspaceName, status, req.stepsQueue.cursor);
            await req.onCheckpoint?.(checkpoint);
            continue;
        }

        if (req.stepsQueue.closed) {
            status = 'completed';
            return await finish(status);
        }

        await waitForRunInput(req.stepsQueue, req.signalChannel);
        }
    } catch (error) {
        return await fail(error);
    }
};

export const runStepList = async (
    workspaceName: string,
    steps: StepUnion[],
    deps: RunStepsDeps,
    opts?: {
        stopOnError?: boolean;
        runId?: string;
        stepResolves?: Record<string, StepResolve>;
        checkpoints?: RunnerCheckpoint[];
        checkpointEnabled?: boolean;
        checkpointMaxAttempts?: number;
    },
): Promise<{ checkpoint: Checkpoint; pipe: ResultPipe }> => {
    const queue = createStepsQueue(steps, { closed: true });
    const pipe = createResultPipe();
    const signals = createSignalChannel();
    const checkpoint = await runSteps(
        {
            runId: opts?.runId || crypto.randomUUID(),
            workspaceName,
            stepsQueue: queue,
            resultPipe: pipe,
            signalChannel: signals,
            stepResolves: opts?.stepResolves,
            checkpoints: opts?.checkpoints,
            checkpointEnabled: opts?.checkpointEnabled,
            checkpointMaxAttempts: opts?.checkpointMaxAttempts,
            stopOnError: opts?.stopOnError,
        },
        deps,
    );
    return { checkpoint, pipe };
};
