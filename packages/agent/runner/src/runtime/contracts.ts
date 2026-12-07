import type { StepName, StepResolve, StepResult as ExecStepResult, StepUnion } from '@rpa/script/steps';
import type {Checkpoint as RunnerCheckpoint, CheckpointProvider} from '@rpa/script/checkpoint';
import type { ExecutionBindings } from '@rpa/executor/execution';
import type { RunnerConfig } from '@rpa/shared/config';
import type {ExecutorWorkspaceContext} from '@rpa/executor/context';
import type { Action } from '@rpa/shared/action';
import type { Page } from 'playwright';
import type {WorkspaceEntityRulesProvider} from '@rpa/executor/rules';
import type {RuntimeTabId} from '@rpa/shared/tab';
import type {PageSnapshotSessionPort} from '@rpa/executor/session';
import type { SnapshotProjectionBaselinePort } from '@rpa/executor/projection';
import type {
    CheckpointRuntimeWorkflowPort,
    DslEntityRulesResolver,
    DslResolveResolver,
} from '@rpa/executor/language';

export type StepEvent =
    | {
          type: 'step.start';
          ts: number;
          workspaceName: string;
          stepId: string;
          name: StepName;
          argsSummary?: unknown;
      }
    | {
          type: 'step.end';
          ts: number;
          workspaceName: string;
          stepId: string;
          name: StepName;
          ok: boolean;
          durationMs: number;
          error?: ExecStepResult['error'];
      };

export type StepSink = {
    write: (event: StepEvent) => void | Promise<void>;
};

export type RunStatus = 'running' | 'suspended' | 'completed' | 'failed' | 'halted';
export type RunSignal = 'halt' | 'suspend' | 'continue' | 'flush' | 'checkpoint';

export type StepsQueue = {
    items: StepUnion[];
    cursor: number;
    closed: boolean;
};

export type StepResult = {
    runId: string;
    cursor: number;
    stepId: string;
    ok: boolean;
    data?: ExecStepResult['data'];
    error?: ExecStepResult['error'];
    ts: number;
};

export type ResultPipe = {
    items: StepResult[];
    waiters: Set<() => void>;
    closed: boolean;
};

export type SignalChannel = {
    items: Array<{ signal: RunSignal; ts: number; priority: number }>;
    cursor: number;
};

export type Checkpoint = {
    runId: string;
    workspaceName: string;
    status: RunStatus;
    cursor: number;
    updatedAt: number;
};

export type ExecutorFn = (
    step: StepUnion,
    deps: RunStepsDeps,
    workspaceName: string,
    context?: RunStepsExecutionContext,
) => Promise<ExecStepResult>;

export type StepExecutorRegistryPort = {
    getExecutors: () => Record<string, ExecutorFn>;
};

export type RunStepsHostDeps = {
    runtime: ExecutionBindings;
    pageSession: PageSnapshotSessionPort<Page>;
    snapshotProjection: SnapshotProjectionBaselinePort<Page>;
    dispatchAction: (action: Action) => Promise<Action>;
    stepSinks?: StepSink[];
    config: RunnerConfig;
    pluginHost: StepExecutorRegistryPort;
};

export type RunStepsDeps = RunStepsHostDeps & {
    /** The one Workspace context this runner instance is bound to. */
    workspace: () => ExecutorWorkspaceContext;
    checkpointProvider?: () => CheckpointProvider | null;
    workflowProvider?: () => CheckpointRuntimeWorkflowPort | null;
    entityRulesProvider?: () => WorkspaceEntityRulesProvider | null;
};

export type RunStepsExecutionContext = {
    runtimeTabId?: RuntimeTabId;
    recordingReplay?: boolean;
    checkpointProvider?: CheckpointProvider;
    entityRulesProvider?: WorkspaceEntityRulesProvider;
    entityRulesResolver?: DslEntityRulesResolver;
    resolveResolver?: DslResolveResolver;
};

export type RunLocalStepResults = Record<
    string,
    {
        ok: boolean;
        data?: unknown;
        error?: unknown;
    }
>;

export type ExecuteStepRuntimeOptions = {
    runtimeTabId?: RuntimeTabId;
    recordingReplay?: boolean;
    runLocalStepResults?: RunLocalStepResults;
    entityRulesProvider?: WorkspaceEntityRulesProvider;
    stepResolves?: Record<string, StepResolve>;
    checkpointProvider?: CheckpointProvider;
    entityRulesResolver?: DslEntityRulesResolver;
    resolveResolver?: DslResolveResolver;
};

export type RunStepsRequest = {
    runId: string;
    workspaceName: string;
    runtimeTabId?: RuntimeTabId;
    recordingReplay?: boolean;
    stepsQueue: StepsQueue;
    resultPipe: ResultPipe;
    signalChannel: SignalChannel;
    stepResolves?: Record<string, StepResolve>;
    entityRuleProfiles?: readonly string[];
    stopOnError?: boolean;
    onCheckpoint?: (checkpoint: Checkpoint) => void | Promise<void>;
    checkpoints?: RunnerCheckpoint[];
    checkpointStepResolves?: Record<string, Record<string, StepResolve>>;
    checkpointBodies?: Record<string, string>;
    checkpointEnabled?: boolean;
    checkpointMaxAttempts?: number;
};
