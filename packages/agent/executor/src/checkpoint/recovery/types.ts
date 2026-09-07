import type {StepEntityRulesControl} from '@rpa/script/entity';
import type {Checkpoint} from '@rpa/script/checkpoint';
import type {CheckpointStopReason} from '../types';
import type { EntityKind, StepResolve, StepResult, StepUnion } from '@rpa/script/steps';

/**
 * Structured failed-step context consumed by the shared recovery selection and
 * execution service. Both the ordinary runner (from FailedCtx) and the retained
 * Agent path (from a paused DSL failure) build one of these, so the same
 * matcher/execution semantics apply.
 */
export type RecoveryFailureContext = {
    runId: string;
    workspaceName: string;
    stepId: string;
    stepName: string;
    args?: unknown;
    error?: Readonly<{ code?: string; message?: string; details?: unknown }>;
    currentUrl?: string;
    /** Full step required only when the original step must be retried. */
    step?: StepUnion;
};

/**
 * Page/world query capability used to evaluate urlIncludes/textVisible/
 * entityExists trigger rules. The ordinary runner backs it with the executable
 * page binding; the retained Agent path backs it with the frozen WorldView.
 */
export type RecoveryWorldProbe = {
    currentUrl: () => Promise<string | undefined>;
    textVisible: (needle: string) => Promise<boolean>;
    entityExists: (
        args: { query: string; kind?: EntityKind | EntityKind[]; businessTag?: string | string[] },
        entityRules?: StepEntityRulesControl,
    ) => Promise<boolean>;
};

export type RecoverySelectionInput = {
    checkpoints: readonly Checkpoint[];
    failure: RecoveryFailureContext;
    checkpointEnabled: boolean;
    checkpointAttempt: number;
    checkpointAttempts?: Readonly<Record<string, number>>;
    checkpointMaxAttempts: number;
    world: RecoveryWorldProbe;
};

export type RecoverySelection =
    | { status: 'matched'; checkpoint: Checkpoint; attempt: number }
    | { status: 'no_match' };

export type RecoveryStepExecutor = (
    step: StepUnion,
    stepResolves?: Record<string, StepResolve>,
) => Promise<StepResult>;

export type RecoveryBodyExecutor = (input: {
    checkpoint: Checkpoint;
    source: string;
    failure: Record<string, unknown>;
    stepResolves: Record<string, StepResolve>;
    executeStep: RecoveryStepExecutor;
}) => Promise<Record<string, unknown>>;

export type CheckpointRecoveryRuntime = Readonly<{
    checkpointStepResolves: Readonly<Record<string, Readonly<Record<string, StepResolve>>>>;
    checkpointBodies: Readonly<Record<string, string>>;
}>;

export type RunCheckpointRecoveryOptions = {
    checkpoint: Checkpoint;
    /** Optional for legacy pipeline unit coverage; the retained Agent always supplies it. */
    runtime?: CheckpointRecoveryRuntime;
    failure: RecoveryFailureContext;
    executeStep: RecoveryStepExecutor;
    /** Pre-bound legacy content steps (ordinary runner pipeline); otherwise bound internally. */
    boundContent?: StepUnion[];
    /** Runtime-specific DSL body adapter. Checkpoint recovery itself does not depend on the DSL runtime. */
    executeBody?: RecoveryBodyExecutor;
};

export type RunCheckpointRecoveryOutcome = {
    active: boolean;
    stopReason?: CheckpointStopReason;
    runResult?: StepResult;
    nextStatus?: 'suspended';
    meta?: Record<string, unknown>;
};

export type RetryOriginalStepOptions = {
    checkpoint: Checkpoint;
    failure: RecoveryFailureContext;
    executeStep: RecoveryStepExecutor;
};

export type RetryOriginalStepOutcome = {
    retryResult?: StepResult;
    stopReason: CheckpointStopReason;
};

export type RecoveryExecutionOptions = {
    checkpoint: Checkpoint;
    /** Optional for legacy pipeline unit coverage; the retained Agent always supplies it. */
    runtime?: CheckpointRecoveryRuntime;
    failure: RecoveryFailureContext;
    executeStep: RecoveryStepExecutor;
    executeBody?: RecoveryBodyExecutor;
};

export type RecoveryExecutionResult = {
    finalResult: StepResult;
    nextStatus?: 'suspended';
    meta: Record<string, unknown>;
};
