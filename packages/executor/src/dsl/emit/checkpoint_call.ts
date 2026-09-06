import crypto from 'node:crypto';
import { runCheckpointProcedure } from '../../checkpoint';
import {runCheckpointDslBodyCore} from '../runtime/checkpoint_body';
import type {DslCheckpointSourceExecutor} from '../runtime/source_executor';
import type { DslEntityRulesResolver, DslResolveResolver } from '../link';
import type {Checkpoint, CheckpointProvider} from '@rpa/script/checkpoint';
import type { StepResult, StepUnion } from '@rpa/script/steps';
import type { StepResolve } from '@rpa/script/steps';
import type { CheckpointStmt } from '@rpa/script/syntax';
import { DslRuntimeError } from '@rpa/script/syntax';
import {injectStepResolve} from '@rpa/script/steps';
import type { DslScope } from '../runtime/scope';
import { resolveDslValue } from '../runtime/refs';
import type {DslDebugPort, DslExecutionFrameSnapshot} from '../debug/contracts';

export type RunDslCheckpointOptions = {
    stmt: CheckpointStmt;
    scope: DslScope;
    executeStep: (step: StepUnion) => Promise<StepResult>;
    checkpointProvider?: CheckpointProvider;
    entityRulesResolver?: DslEntityRulesResolver;
    resolveResolver?: DslResolveResolver;
    callStack?: string[];
    debugPort?: DslDebugPort;
    debugFrames?: readonly DslExecutionFrameSnapshot[];
    executeSource?: DslCheckpointSourceExecutor;
    beforeEffect?: (step: StepUnion) => void | Promise<void>;
    afterEffect?: (step: StepUnion, result: StepResult) => void | Promise<void>;
    onStepFailure?: (step: StepUnion, result: StepResult) => void | Promise<void>;
};

export const runDslCheckpointCall = async (
    options: RunDslCheckpointOptions,
): Promise<Record<string, unknown>> => {
    const checkpoint =
        options.checkpointProvider?.getCheckpoint(options.stmt.id) || null;
    if (!checkpoint) {
        throw new DslRuntimeError(`checkpoint not found: ${options.stmt.id}`, 'ERR_DSL_CHECKPOINT_NOT_FOUND');
    }

    const input = options.stmt.input
        ? Object.fromEntries(
              Object.entries(options.stmt.input).map(([key, value]) => [key, resolveDslValue(value, options.scope)]),
          )
        : undefined;

    const stepResolves = options.checkpointProvider?.getCheckpointResolves?.(options.stmt.id) || {};
    const body = options.checkpointProvider?.getCheckpointBody?.(options.stmt.id);
    if (checkpoint.body) {
        if (!body) {throw new DslRuntimeError(`checkpoint body unavailable: ${options.stmt.id}`, 'ERR_DSL_CHECKPOINT_BODY_MISSING');}
        if (checkpoint.kind && checkpoint.kind !== 'procedure') {
            throw new DslRuntimeError(`checkpoint is not callable: ${options.stmt.id}`, 'ERR_DSL_CHECKPOINT_NOT_CALLABLE');
        }
        if (!options.executeSource) {
            throw new DslRuntimeError('checkpoint DSL body executor is unavailable', 'ERR_DSL_CHECKPOINT_BODY_EXECUTOR_MISSING');
        }
        return await runCheckpointDslBodyCore({
            checkpoint, source: body.source, input, stepResolves: body.stepResolves,
            executeStep: options.executeStep,
            entityRulesResolver: options.entityRulesResolver, resolveResolver: options.resolveResolver, callStack: options.callStack,
            checkpointProvider: options.checkpointProvider,
            debugPort: options.debugPort,
            debugFrames: options.debugFrames,
            executeSource: options.executeSource,
        });
    }
    if (checkpoint.kind && checkpoint.kind !== 'procedure') {
        throw new DslRuntimeError(`checkpoint is not callable: ${options.stmt.id}`, 'ERR_DSL_CHECKPOINT_NOT_CALLABLE');
    }
    const result = await runCheckpointProcedure({
        checkpoint,
        input,
        stepIdPrefix: `dsl:checkpoint:${options.stmt.id}:${crypto.randomUUID()}`,
        executeStep: async (step) => {
            const runtimeStep = injectStepResolve(step, stepResolves);
            if (!runtimeStep.ok) {return {stepId: step.id, ok: false, error: runtimeStep.error};}
            await options.beforeEffect?.(runtimeStep.step);
            const result = await options.executeStep(runtimeStep.step);
            await options.afterEffect?.(runtimeStep.step, result);
            if (!result.ok) {await options.onStepFailure?.(runtimeStep.step, result);}
            return result;
        },
    });
    if (!result.ok) {
        throw new DslRuntimeError(result.error?.message || `checkpoint failed: ${options.stmt.id}`, result.error?.code);
    }

    return result.output || {};
};
