import {createDslDebugController, type DslDebugPort, type DslStatementLocation, type PausedDslExecution} from '@rpa/executor/debug';
import {
    enterRecovery,
    runCheckpointRecovery,
    selectRecovery,
    type RunCheckpointRecoveryOutcome,
} from '@rpa/executor/checkpoint';
import {createRecoveryBodyExecutor, type StepExecutionPort} from '@rpa/executor/language';
import {isAutomaticRecoveryCheckpoint, type Checkpoint} from '@rpa/script/checkpoint';
import {classifyBrowserOperation} from '@rpa/script/effects';
import {injectStepResolve, type StepResolve, type StepResult, type StepUnion} from '@rpa/script/steps';
import type {WorldView, WorldViewSource} from '../../../world/contracts';
import {describeWorldView} from '../../../world/descriptor';
import type {DebugEffectJournal} from '../effects/contracts';
import type {DebugSavepoint} from '../transaction/contracts';
import type {
    DslDebugAdvanceResult,
    DslDebugRecoveryRunOptions,
    DslDebugRecoveryRunResult,
    PausedDslDebugExecution,
} from '../contracts/execution';
import {
    buildRecoveryFailureContext,
    canRetryOriginalSafely,
    createRecoveryWorldProbe,
    describeRecoveryEffect,
    driveCheckpointRecovery,
    recoveryFailureCode,
} from './retained_policy';

type FailurePauseContext = Readonly<{
    pause: Extract<PausedDslExecution, {reason: 'failure'}>;
    view: WorldView;
    automaticSavepointId?: string;
    rollbackSavepointId?: string;
}>;

type PendingRecoveryRun = {
    checkpoint: Checkpoint;
    retryOriginal: boolean;
    safeToRetryOriginal: boolean;
    failureLocation: DslStatementLocation;
    failureContinuationId: string;
    controller: ReturnType<typeof createDslDebugController>;
    completion: Promise<RunCheckpointRecoveryOutcome>;
    barrierContinuationId: string;
};

export type RetainedRecoveryOrchestrator = Readonly<{
    run: (
        continuationId: string,
        recovery: DslDebugRecoveryRunOptions,
    ) => Promise<DslDebugRecoveryRunResult>;
    resumeAfterApproval: (continuationId: string) => Promise<DslDebugAdvanceResult>;
    pendingBarrier: (continuationId: string) => boolean;
    abortPending: () => DslStatementLocation | null;
    hasPending: () => boolean;
    exportAttempts: () => Readonly<Record<string, Readonly<Record<string, number>>>>;
}>;

export const createRetainedRecoveryOrchestrator = (options: Readonly<{
    workspaceName: string;
    worldViewSource: WorldViewSource;
    stepExecutionPort: StepExecutionPort;
    journal: DebugEffectJournal;
    seedAttempts?: Readonly<Record<string, Readonly<Record<string, number>>>>;
    requireFailurePause: (continuationId: string) => FailurePauseContext | null;
    readSavepoint: (savepointId: string) => DebugSavepoint | null;
    latestRollbackAnchor: () => DebugSavepoint | undefined;
    ensureEffectRollbackAnchor: (location: DslStatementLocation, view: WorldView) => DebugSavepoint;
    replayAfterRecovery: (
        continuationId: string,
        mode: 'retry' | 'skip',
    ) => Promise<DslDebugAdvanceResult | null>;
    currentPause: () => PausedDslDebugExecution | null;
}>): RetainedRecoveryOrchestrator => {
    const attemptsByPoint = new Map<string, Record<string, number>>(
        Object.entries(options.seedAttempts ?? {}).map(([failurePoint, attempts]) => [
            failurePoint,
            structuredClone(attempts),
        ]),
    );
    let pending: PendingRecoveryRun | null = null;

    const exposeRecoveryBarrier = async (
        pause: Extract<PausedDslExecution, {reason: 'barrier'}>,
    ): Promise<Extract<PausedDslDebugExecution, {reason: 'barrier'}>> => {
        const world = describeWorldView(await options.worldViewSource.pin());
        const rollbackAnchor = options.latestRollbackAnchor();
        return Object.freeze({
            continuationId: pause.continuationId,
            reason: 'barrier' as const,
            location: pause.location,
            scope: pause.scope,
            effect: pause.effect,
            world,
            ...(rollbackAnchor ? {rollbackAnchor} : {}),
        });
    };

    const finalizeOutcome = async (
        outcome: RunCheckpointRecoveryOutcome,
        context: Readonly<{
            checkpoint: Checkpoint;
            retryOriginal: boolean;
            safeToRetryOriginal: boolean;
            failureContinuationId: string;
        }>,
    ): Promise<DslDebugRecoveryRunResult> => {
        if (!outcome.active || !outcome.runResult?.ok) {
            return Object.freeze({status: 'failed' as const, checkpointId: context.checkpoint.id});
        }
        if (context.retryOriginal) {
            if (context.safeToRetryOriginal) {
                const advance = await options.replayAfterRecovery(context.failureContinuationId, 'retry');
                if (advance) {
                    return Object.freeze({
                        status: 'recovered' as const,
                        checkpointId: context.checkpoint.id,
                        ...(context.checkpoint.name ? {checkpointName: context.checkpoint.name} : {}),
                        retried: true,
                        advance,
                    });
                }
            }
        } else {
            const advance = await options.replayAfterRecovery(context.failureContinuationId, 'skip');
            if (advance) {
                return Object.freeze({
                    status: 'recovered' as const,
                    checkpointId: context.checkpoint.id,
                    ...(context.checkpoint.name ? {checkpointName: context.checkpoint.name} : {}),
                    retried: false,
                    advance,
                });
            }
        }
        return Object.freeze({
            status: 'recovered' as const,
            checkpointId: context.checkpoint.id,
            ...(context.checkpoint.name ? {checkpointName: context.checkpoint.name} : {}),
            retried: false,
        });
    };

    const advanceResultFromRecovery = (outcome: DslDebugRecoveryRunResult): DslDebugAdvanceResult => {
        if (outcome.status === 'recovered' && outcome.advance) {return outcome.advance;}
        if (outcome.status === 'recovered') {
            const pause = options.currentPause();
            if (pause) {return Object.freeze({status: 'paused' as const, pause});}
        }
        return Object.freeze({
            status: 'failed' as const,
            failure: Object.freeze({code: 'ERR_RECOVERY_FAILED', message: 'retained recovery failed after approval'}),
        });
    };

    const resumeAfterApproval = async (continuationId: string): Promise<DslDebugAdvanceResult> => {
        const recovery = pending;
        if (recovery?.barrierContinuationId !== continuationId) {
            throw new Error(`DSL recovery continuation is not paused at a recovery barrier: ${continuationId}`);
        }
        recovery.controller.crossBarrier(continuationId);
        const driven = await driveCheckpointRecovery(recovery.completion, recovery.controller);
        if (driven.kind === 'barrier') {
            recovery.barrierContinuationId = driven.pause.continuationId;
            return Object.freeze({
                status: 'paused' as const,
                pause: await exposeRecoveryBarrier(driven.pause),
            });
        }
        pending = null;
        const outcome = await finalizeOutcome(driven.outcome, recovery);
        return advanceResultFromRecovery(outcome);
    };

    const run = async (
        continuationId: string,
        recovery: DslDebugRecoveryRunOptions,
    ): Promise<DslDebugRecoveryRunResult> => {
        const current = options.requireFailurePause(continuationId);
        if (!current) {return Object.freeze({status: 'failed' as const});}
        const pause = current.pause;
        const failureContext = buildRecoveryFailureContext({
            pause,
            workspaceName: options.workspaceName,
            currentUrl: current.view.pageUrl,
        });

        if (!enterRecovery({
            checkpointEnabled: true,
            inCheckpointFlow: pause.location.programId !== 'main',
            errorCode: pause.failure.code,
        }).entered) {
            return Object.freeze({status: 'no_recovery' as const});
        }

        const checkpoints = recovery.runtime.provider.listCheckpoints
            ? recovery.runtime.provider.listCheckpoints().filter(isAutomaticRecoveryCheckpoint)
            : [];
        const failureKey = `${pause.location.programId}@${pause.location.path}#${recoveryFailureCode(pause.failure)}`;
        const attempts = attemptsByPoint.get(failureKey) ?? {};
        const selection = await selectRecovery({
            checkpoints,
            failure: failureContext,
            checkpointEnabled: true,
            checkpointAttempt: 0,
            checkpointAttempts: attempts,
            checkpointMaxAttempts: recovery.checkpointMaxAttempts ?? Number.MAX_SAFE_INTEGER,
            world: createRecoveryWorldProbe(current.view),
        });
        if (selection.status === 'no_match') {
            return Object.freeze({status: 'no_recovery' as const});
        }
        attempts[selection.checkpoint.id] = (attempts[selection.checkpoint.id] ?? 0) + 1;
        attemptsByPoint.set(failureKey, attempts);

        const anchorId = current.rollbackSavepointId ?? current.automaticSavepointId;
        const anchorEffectSequence = anchorId ? options.readSavepoint(anchorId)?.effectSequence : undefined;
        const safeToRetryOriginal = canRetryOriginalSafely(
            pause.failure,
            options.journal.list(),
            anchorEffectSequence,
        );
        const retryOriginal = selection.checkpoint.policy?.retryOriginal !== false;

        const executeStep = async (
            step: StepUnion,
            stepResolves?: Record<string, StepResolve>,
        ): Promise<StepResult> => {
            const injected = stepResolves ? injectStepResolve(step, stepResolves) : {ok: true as const, step};
            if (!injected.ok) {
                return {stepId: step.id, ok: false, error: injected.error};
            }
            const runtimeStep = injected.step;
            let effect = undefined as ReturnType<typeof describeRecoveryEffect> | undefined;
            if (classifyBrowserOperation(runtimeStep.name, runtimeStep.args) === 'effect') {
                effect = describeRecoveryEffect(runtimeStep);
                const worldBefore = await options.worldViewSource.pin();
                options.ensureEffectRollbackAnchor(pause.location, worldBefore);
                options.journal.begin(Object.freeze({location: pause.location, scope: pause.scope, effect}), worldBefore);
            }
            const result = await options.stepExecutionPort.execute(runtimeStep, undefined);
            if (effect) {
                const worldAfter = await options.worldViewSource.pin();
                options.journal.finish(Object.freeze({
                    location: pause.location,
                    effect,
                    outcome: result.ok
                        ? Object.freeze({status: 'succeeded' as const})
                        : Object.freeze({
                            status: 'failed' as const,
                            error: Object.freeze({
                                code: result.error?.code || 'ERR_DSL_STEP_FAILED',
                                message: result.error?.message || `DSL step failed: ${effect.stepName}`,
                                ...(result.error?.details === undefined
                                    ? {}
                                    : {details: structuredClone(result.error.details)}),
                            }),
                        }),
                }), worldAfter);
            }
            return result;
        };

        const recoveryController = createDslDebugController({
            initialMode: 'continue',
            barrierOn: ['unknown', 'compensatable', 'irreversible'],
            barrierResumeMode: 'continue',
        });
        const recoveryDebugPort: DslDebugPort = {
            beforeStatement: () => undefined,
            beforeEffect: (event) => recoveryController.port.beforeEffect?.(event),
        };
        const completion: Promise<RunCheckpointRecoveryOutcome> = (async () => {
            try {
                return await runCheckpointRecovery({
                    checkpoint: selection.checkpoint,
                    runtime: recovery.runtime,
                    failure: failureContext,
                    executeStep,
                    executeBody: createRecoveryBodyExecutor({
                        runtime: recovery.runtime,
                        debugPort: recoveryDebugPort,
                    }),
                    attempt: selection.attempt,
                    checkpointMaxAttempts: recovery.checkpointMaxAttempts ?? Number.MAX_SAFE_INTEGER,
                });
            } catch (error) {
                return Object.freeze({
                    active: false as const,
                    stopReason: 'checkpoint_step_failed' as const,
                    runResult: {
                        stepId: failureContext.stepId,
                        ok: false,
                        error: {
                            code: error instanceof Error && 'code' in error
                                ? String((error as {code: unknown}).code)
                                : 'ERR_RECOVERY_FAILED',
                            message: error instanceof Error ? error.message : String(error),
                        },
                    },
                    meta: {checkpointBodyFailure: true, bodyError: error},
                });
            }
        })();

        const driven = await driveCheckpointRecovery(completion, recoveryController);
        if (driven.kind === 'barrier') {
            pending = {
                checkpoint: selection.checkpoint,
                retryOriginal,
                safeToRetryOriginal,
                failureLocation: pause.location,
                failureContinuationId: continuationId,
                controller: recoveryController,
                completion,
                barrierContinuationId: driven.pause.continuationId,
            };
            return Object.freeze({
                status: 'needs_approval' as const,
                checkpointId: selection.checkpoint.id,
                barrier: await exposeRecoveryBarrier(driven.pause),
            });
        }

        return await finalizeOutcome(driven.outcome, {
            checkpoint: selection.checkpoint,
            retryOriginal,
            safeToRetryOriginal,
            failureContinuationId: continuationId,
        });
    };

    return Object.freeze({
        run,
        resumeAfterApproval,
        pendingBarrier: (continuationId) => pending?.barrierContinuationId === continuationId,
        abortPending: () => {
            const recovery = pending;
            if (!recovery) {return null;}
            try {recovery.controller.abort(recovery.barrierContinuationId);} catch { /* ignore */ }
            pending = null;
            return recovery.failureLocation;
        },
        hasPending: () => pending !== null,
        exportAttempts: () => Object.freeze(Object.fromEntries(
            [...attemptsByPoint.entries()].map(([failurePoint, attempts]) => [
                failurePoint,
                Object.freeze(structuredClone(attempts)),
            ]),
        )),
    });
};
