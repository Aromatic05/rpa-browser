import { DslRuntimeError } from '@rpa/script/syntax';
import type { DslEntityRulesResolver, DslResolveResolver } from '../link';
import type { StepResolve, StepResult, StepUnion } from '@rpa/script/steps';
import type {Checkpoint, CheckpointProvider} from '@rpa/script/checkpoint';
import type {DslDebugPort, DslExecutionFrameSnapshot} from '../debug/contracts';
import type {DslCheckpointSourceExecutor} from './source_executor';

export const MAX_CHECKPOINT_DSL_DEPTH = 16;

export type RunCheckpointDslBodyOptions = {
    checkpoint: Checkpoint;
    source: string;
    input?: Record<string, unknown>;
    failure?: Record<string, unknown>;
    stepResolves: Record<string, StepResolve>;
    executeStep: (step: StepUnion) => Promise<StepResult>;
    entityRulesResolver?: DslEntityRulesResolver;
    resolveResolver?: DslResolveResolver;
    callStack?: string[];
    checkpointProvider?: CheckpointProvider;
    debugPort?: DslDebugPort;
    debugFrames?: readonly DslExecutionFrameSnapshot[];
};

export const runCheckpointDslBodyCore = async (options: RunCheckpointDslBodyOptions & {
    executeSource: DslCheckpointSourceExecutor;
}): Promise<Record<string, unknown>> => {
    const stack = options.callStack || [];
    if (stack.includes(options.checkpoint.id)) {
        throw new DslRuntimeError(`recursive checkpoint call: ${[...stack, options.checkpoint.id].join(' -> ')}`, 'ERR_DSL_CHECKPOINT_RECURSION');
    }
    if (stack.length >= MAX_CHECKPOINT_DSL_DEPTH) {
        throw new DslRuntimeError('checkpoint call depth exceeded', 'ERR_DSL_CHECKPOINT_DEPTH');
    }
    const resolveResolver: DslResolveResolver = {
        resolveBundle: (name) => name === options.checkpoint.id
            ? {resolves: options.stepResolves, diagnostics: []}
            : options.resolveResolver?.resolveBundle(name) || {resolves: null, diagnostics: []},
    };
    return await options.executeSource({
        source: options.source,
        input: {...(options.checkpoint.input || {}), ...(options.input || {})},
        failure: options.failure,
        executeStep: options.executeStep,
        entityRulesResolver: options.entityRulesResolver,
        resolveResolver,
        checkpointProvider: options.checkpointProvider,
        checkpointCallStack: [...stack, options.checkpoint.id],
        stepResolves: options.stepResolves,
        debugPort: options.debugPort,
        debugProgramId: `checkpoint:${options.checkpoint.id}`,
        debugFrames: options.debugFrames,
    });
};
