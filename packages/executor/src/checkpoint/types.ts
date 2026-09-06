import type { RunStatus, RunStepsDeps } from '../runner/run_steps_types';
import type { FailedCtx } from '../runner/failed_ctx';
import type { EntityKind, StepArgsMap, StepName, StepResult, StepUnion } from '../runner/steps/types';
import type { SerializedStepUnion } from '../runner/serialization/types';
import type {StepEntityRulesControl} from '@rpa/script/entity';

export type MatchRule =
    | { errorCode: string }
    | { stepName: StepName }
    | { urlIncludes: string }
    | { textVisible: string }
    | { entityExists: { query: string; kind?: EntityKind | EntityKind[]; businessTag?: string | string[] } };

export type Checkpoint = {
    id: string;
    kind?: 'procedure' | 'recovery';
    name?: string;
    input?: Record<string, unknown>;
    trigger?: {
        matchRules: MatchRule[];
        entityRules?: StepEntityRulesControl;
    };
    prepare?: CheckpointAction[];
    content?: Array<SerializedStepUnion | CheckpointAction>;
    output?: Record<string, CheckpointValue>;
    policy?: {
        maxAttempts?: number;
        retryOriginal?: boolean;
    };
    enabled?: boolean;
    priority?: number;
    body?: { language: 'dsl'; source: 'body.dsl' };
};

export type CheckpointValue = unknown;

export type CheckpointActionBase = {
    saveAs?: string;
};

export type CheckpointAction =
    | (CheckpointActionBase & {
          type: 'snapshot';
          args?: StepArgsMap['browser.snapshot'];
          entityRules?: StepEntityRulesControl;
      })
    | (CheckpointActionBase & {
          type: 'query';
          args: StepArgsMap['browser.query'];
          entityRules?: StepEntityRulesControl;
      })
    | (CheckpointActionBase & {
          type: 'compute';
          args: StepArgsMap['browser.compute'];
          entityRules?: StepEntityRulesControl;
      })
    | (CheckpointActionBase & {
          type: 'act';
          step: Omit<SerializedStepUnion, 'id'> & {
              name: Exclude<StepName, 'browser.checkpoint'>;
          };
      })
    | (CheckpointActionBase & {
          type: 'wait';
          args: {
              ms: number;
          };
      });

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

export type CheckpointMainDeps = {
    deps: RunStepsDeps;
};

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

export const getCheckpointMatchRules = (checkpoint: Pick<Checkpoint, 'trigger'>): MatchRule[] =>
    checkpoint.trigger?.matchRules || [];

export const isAutomaticRecoveryCheckpoint = (checkpoint: Pick<Checkpoint, 'kind' | 'trigger'>): boolean =>
    (checkpoint.kind === undefined || checkpoint.kind === 'recovery')
    && getCheckpointMatchRules(checkpoint).length > 0;
