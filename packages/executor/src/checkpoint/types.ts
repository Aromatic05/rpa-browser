import type {RunStatus, RunStepsDeps} from '../runner/run_steps_types';
import type {FailedCtx} from '../runner/failed_ctx';
import type {Checkpoint} from '@rpa/script/checkpoint';
import type {StepResult, StepUnion} from '@rpa/script/steps';

export type CheckpointStopReason =
    | 'checkpoint_not_entered'
    | 'checkpoint_not_found'
    | 'checkpoint_bind_failed'
    | 'checkpoint_step_failed'
    | 'checkpoint_assert_failed'
    | 'checkpoint_retry_failed'
    | 'checkpoint_completed';

export type CheckpointCtx = {
    failedCtx: FailedCtx;
    active: boolean;
    stopReason?: CheckpointStopReason;
    checkpoint?: Checkpoint;
    boundContent?: StepUnion[];
    runResult?: StepResult;
    retryResult?: StepResult;
    finalResult: StepResult;
    nextStatus?: RunStatus;
    meta?: Record<string, unknown>;
};

export type CheckpointMainOutput = {
    finalResult: StepResult;
    nextStatus?: RunStatus;
    meta?: Record<string, unknown>;
};

export type CheckpointMainDeps = {deps: RunStepsDeps};
export type CheckpointScope = {
    input: Record<string, unknown>;
    local: Record<string, unknown>;
    output: Record<string, unknown>;
};
export type CheckpointProcedureOutput = {
    ok: boolean;
    output?: Record<string, unknown>;
    local?: Record<string, unknown>;
    error?: StepResult['error'];
};
