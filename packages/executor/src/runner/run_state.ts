import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {Checkpoint as RunnerCheckpoint} from '@rpa/script/checkpoint';
import type {StepResolve} from '@rpa/script/steps';
import type {WorkspaceExecutionRelease} from '../runtime/execution/workspace';
import type {
    Checkpoint,
    ResultPipe,
    RunStatus,
    SignalChannel,
    StepsQueue,
} from './run_steps_types';

export type TaskRunState = {
    runId: string;
    workspaceName: string;
    status: RunStatus;
    queue: StepsQueue;
    pipe: ResultPipe;
    signals: SignalChannel;
    checkpoint: Checkpoint;
    stepResolves: Record<string, StepResolve>;
    checkpoints: RunnerCheckpoint[];
    checkpointStepResolves: Record<string, Record<string, StepResolve>>;
    checkpointBodies: Record<string, string>;
    completion: Promise<void>;
    executionSettled: () => boolean;
    settleExecution: () => void;
    transition: Promise<void>;
};

export type CreateTaskRunStateOptions = Readonly<{
    runId: string;
    workspaceName: string;
    status: RunStatus;
    queue: StepsQueue;
    pipe: ResultPipe;
    signals: SignalChannel;
    checkpoint: Checkpoint;
    stepResolves: Record<string, StepResolve>;
    checkpoints: RunnerCheckpoint[];
    checkpointStepResolves: Record<string, Record<string, StepResolve>>;
    checkpointBodies: Record<string, string>;
    releaseExecution: WorkspaceExecutionRelease;
}>;

export const createTaskRunState = (options: CreateTaskRunStateOptions): TaskRunState => {
    let resolveCompletion!: () => void;
    let settled = false;
    const completion = new Promise<void>((resolve) => {resolveCompletion = resolve;});
    return {
        runId: options.runId,
        workspaceName: options.workspaceName,
        status: options.status,
        queue: options.queue,
        pipe: options.pipe,
        signals: options.signals,
        checkpoint: options.checkpoint,
        stepResolves: options.stepResolves,
        checkpoints: options.checkpoints,
        checkpointStepResolves: options.checkpointStepResolves,
        checkpointBodies: options.checkpointBodies,
        completion,
        executionSettled: () => settled,
        settleExecution: () => {
            if (settled) {return;}
            settled = true;
            options.releaseExecution();
            resolveCompletion();
        },
        transition: Promise.resolve(),
    };
};

export const assertRunAcceptsPush = (run: TaskRunState): void => {
    if (run.queue.closed || (run.status !== 'running' && run.status !== 'suspended')) {
        throw new ActionError(ERROR_CODES.ERR_BAD_STATE, `run is not accepting steps: ${run.runId}`);
    }
};

export const isRunActive = (run: TaskRunState): boolean =>
    run.status === 'running' || run.status === 'suspended';

export const assertRunActive = (run: TaskRunState, actionType: string): void => {
    if (!isRunActive(run)) {
        throw new ActionError(
            ERROR_CODES.ERR_BAD_STATE,
            `${actionType} requires an active run: ${run.runId} (${run.status})`,
        );
    }
};

export const assertRunStatus = (run: TaskRunState, expected: RunStatus, actionType: string): void => {
    if (run.status !== expected) {
        throw new ActionError(
            ERROR_CODES.ERR_BAD_STATE,
            `${actionType} requires run status=${expected}: ${run.runId} (${run.status})`,
        );
    }
};

export const serializeRunTransition = async <T>(
    run: TaskRunState,
    transition: () => Promise<T>,
): Promise<T> => {
    const previous = run.transition;
    let release!: () => void;
    run.transition = new Promise<void>((resolve) => {release = resolve;});
    await previous;
    try {
        return await transition();
    } finally {
        release();
    }
};

export const haltedCheckpoint = (run: TaskRunState): Checkpoint => ({
    runId: run.runId,
    workspaceName: run.workspaceName,
    status: 'halted',
    cursor: run.queue.cursor,
    updatedAt: Date.now(),
});
