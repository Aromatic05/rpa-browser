import type {CheckpointProvider} from '@rpa/script/checkpoint';
import type {StepResolve, StepResult, StepUnion} from '@rpa/script/steps';
import type {DslEntityRulesResolver, DslResolveResolver} from '../link';
import type {DslDebugPort, DslExecutionFrameSnapshot} from '../debug/contracts';

export type DslCheckpointSourceExecution = {
    source: string;
    input?: Record<string, unknown>;
    failure?: Record<string, unknown>;
    executeStep: (step: StepUnion) => Promise<StepResult>;
    entityRulesResolver?: DslEntityRulesResolver;
    resolveResolver?: DslResolveResolver;
    checkpointProvider?: CheckpointProvider;
    checkpointCallStack?: string[];
    stepResolves?: Record<string, StepResolve>;
    debugPort?: DslDebugPort;
    debugProgramId?: string;
    debugFrames?: readonly DslExecutionFrameSnapshot[];
};

export type DslCheckpointSourceExecutor = (
    execution: DslCheckpointSourceExecution,
) => Promise<Record<string, unknown>>;
