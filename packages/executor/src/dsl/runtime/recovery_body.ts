import type {RecoveryBodyExecutor} from '../../checkpoint/recovery/types';
import type {CheckpointRuntimeSnapshot} from '../../checkpoint/runtime_snapshot';
import type {RunStepsDeps} from '../../runner/run_steps_types';
import type {DslDebugPort} from '../debug/contracts';
import {runCheckpointDslBody} from './checkpoint_body';

export const createRecoveryBodyExecutor = (options: {
    workspaceName: string;
    deps: RunStepsDeps;
    runtime: CheckpointRuntimeSnapshot;
    debugPort?: DslDebugPort;
}): RecoveryBodyExecutor => async (input) => await runCheckpointDslBody({
    checkpoint: input.checkpoint,
    source: input.source,
    failure: input.failure,
    stepResolves: input.stepResolves,
    executeStep: async (step) => await input.executeStep(step),
    workspaceName: options.workspaceName,
    deps: options.deps,
    entityRulesResolver: options.runtime.entityRulesResolver,
    resolveResolver: options.runtime.resolveResolver,
    checkpointProvider: options.runtime.provider,
    ...(options.debugPort ? {debugPort: options.debugPort} : {}),
});
