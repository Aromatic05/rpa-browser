import type {Checkpoint} from '@rpa/script/checkpoint';
import type {StepResult, StepUnion} from '@rpa/script/steps';
import type {FailedCtx} from '../failed_ctx';
import type {CheckpointStopReason} from '@rpa/executor/checkpoint';

export type CheckpointCtx = {
    failedCtx: FailedCtx;
    active: boolean;
    stopReason?: CheckpointStopReason;
    checkpoint?: Checkpoint;
    boundContent?: StepUnion[];
    runResult?: StepResult;
    retryResult?: StepResult;
    finalResult: StepResult;
    nextStatus?: 'suspended';
    meta?: Record<string, unknown>;
};

export type CheckpointMainOutput = {
    finalResult: StepResult;
    nextStatus?: 'suspended';
    meta?: Record<string, unknown>;
};
