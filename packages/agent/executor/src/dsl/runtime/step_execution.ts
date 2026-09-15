import type {Logger} from '@rpa/shared/logging';
import {classifyBrowserOperation} from '@rpa/script/effects';
import {UNKNOWN_EFFECT_SEMANTICS, type EffectSemantics} from '@rpa/script/effects';
import type {BrowserQueryResult, StepResult, StepUnion} from '@rpa/script/steps';
import {DslRuntimeError} from '@rpa/script/syntax';
import type {
    DslEffectDescriptor,
    DslFailureDescriptor,
    DslStatementLocation,
    DslValueProvenanceSource,
} from '../debug/contracts';
import {snapshotDslScope} from '../debug/snapshot';
import type {DslScope} from './scope';
import type {ExpectedWorldPrecondition, RunDslContext, StepExecutionPort} from './contracts';

export type DslStepExecutionContext = Readonly<{
    scope: DslScope;
    ctx: RunDslContext;
    port: StepExecutionPort;
    logger: Logger;
    stmtIndex: number;
    location: DslStatementLocation;
}>;

export const emitStepAndWait = async (
    step: StepUnion,
    execution: DslStepExecutionContext,
    semantics?: EffectSemantics,
    logicalTarget?: DslEffectDescriptor['logicalTarget'],
    precondition?: ExpectedWorldPrecondition,
): Promise<unknown> => {
    const {scope, ctx, port, logger, stmtIndex, location} = execution;
    safeLog(logger, 'debug', 'dsl.step.emit', {
        stmtIndex,
        stepId: step.id,
        stepName: step.name,
    });
    const effect = await pauseBeforeEffect(step, {scope, ctx, location}, semantics, logicalTarget);
    const runtimeStep = effect ? applyEffectResolution(step, effect) : step;
    const resolvedAt = effect?.logicalTarget?.resolvedAt;
    const expected = resolvedAt
        ? Object.freeze({kind: 'expected-world' as const, revision: resolvedAt})
        : precondition;
    const result = await port.execute(runtimeStep, expected);
    safeLog(logger, 'debug', 'dsl.step.result', {
        stmtIndex,
        stepId: runtimeStep.id,
        ok: result.ok,
    });
    if (effect) {await notifyAfterEffect(effect, result, {ctx, location});}
    if (!result.ok) {
        const failure = await pauseOnFailure(runtimeStep, result, {scope, ctx, location});
        throw new DslRuntimeError(failure.message, failure.code, failure.details);
    }
    return result.data;
};

export const pauseOnFailure = async (
    step: StepUnion,
    result: StepResult,
    execution: Readonly<{
        scope: DslScope;
        ctx: RunDslContext;
        location: DslStatementLocation;
    }>,
): Promise<DslFailureDescriptor> => {
    const failure: DslFailureDescriptor = Object.freeze({
        kind: 'step' as const,
        stepId: step.id,
        stepName: step.name,
        classification: classifyBrowserOperation(step.name, step.args),
        args: structuredClone(step.args),
        code: result.error?.code || 'ERR_DSL_STEP_FAILED',
        message: result.error?.message || `DSL step failed: ${step.name}`,
        ...(result.error?.details === undefined
            ? {}
            : {details: structuredClone(result.error.details)}),
    });
    await execution.ctx.debugPort?.onFailure?.({
        location: execution.location,
        scope: snapshotDslScope(execution.scope),
        failure,
    });
    return failure;
};

export const observedRevisionFromMeta = (
    meta: unknown,
): Readonly<{pageEpoch: string; captureRevision: number}> | undefined => {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {return undefined;}
    const pageEpoch = (meta as Record<string, unknown>).pageEpoch;
    const captureRevision = (meta as Record<string, unknown>).captureRevision;
    return typeof pageEpoch === 'string' && typeof captureRevision === 'number'
        ? Object.freeze({pageEpoch, captureRevision})
        : undefined;
};

export const targetObservedPrecondition = (target: unknown): ExpectedWorldPrecondition | undefined => {
    if (!target || typeof target !== 'object') {return undefined;}
    const observedAt = observedRevisionFromMeta((target as Record<string, unknown>).meta);
    return observedAt
        ? Object.freeze({kind: 'expected-world' as const, revision: observedAt})
        : undefined;
};

export const queryObservedAt = (
    result: BrowserQueryResult,
): {observedAt?: Readonly<{pageEpoch: string; captureRevision: number}>} => {
    const observedAt = observedRevisionFromMeta(result.meta);
    return observedAt ? {observedAt} : {};
};

export const notifyValue = async (
    ctx: RunDslContext,
    target: string,
    location: DslStatementLocation,
    source: DslValueProvenanceSource,
): Promise<void> => {
    await ctx.debugPort?.onValue?.(Object.freeze({target, location, source}));
};

export const pauseBeforeEffect = async (
    step: StepUnion,
    execution: Readonly<{
        scope: DslScope;
        ctx: RunDslContext;
        location: DslStatementLocation;
    }>,
    semantics?: EffectSemantics,
    logicalTarget?: DslEffectDescriptor['logicalTarget'],
): Promise<DslEffectDescriptor | undefined> => {
    if (classifyBrowserOperation(step.name, step.args) !== 'effect') {return undefined;}
    const effect = describeEffect(step, semantics, logicalTarget);
    const resolution = await execution.ctx.debugPort?.beforeEffect?.({
        location: execution.location,
        scope: snapshotDslScope(execution.scope),
        effect,
    });
    return resolution?.effect ?? effect;
};

export const notifyAfterEffect = async (
    effect: DslEffectDescriptor,
    result: StepResult,
    execution: Readonly<{
        ctx: RunDslContext;
        location: DslStatementLocation;
    }>,
): Promise<void> => {
    await execution.ctx.debugPort?.afterEffect?.({
        location: execution.location,
        effect,
        outcome: result.ok
            ? Object.freeze({status: 'succeeded' as const})
            : Object.freeze({
                status: 'failed' as const,
                ...(result.error?.effectExecution === undefined
                    ? {}
                    : {effectExecution: result.error.effectExecution}),
                error: Object.freeze({
                    code: result.error?.code || 'ERR_DSL_STEP_FAILED',
                    message: result.error?.message || `DSL step failed: ${effect.stepName}`,
                    ...(result.error?.details === undefined
                        ? {}
                        : {details: structuredClone(result.error.details)}),
                }),
            }),
    });
};

export const describeEffect = (
    step: StepUnion,
    semantics?: EffectSemantics,
    logicalTarget?: DslEffectDescriptor['logicalTarget'],
): DslEffectDescriptor => Object.freeze({
    stepId: step.id,
    stepName: step.name,
    args: structuredClone(step.args),
    semantics: semantics ?? UNKNOWN_EFFECT_SEMANTICS,
    ...(logicalTarget ? {logicalTarget} : {}),
});

const applyEffectResolution = (step: StepUnion, effect: DslEffectDescriptor): StepUnion => {
    if (effect.stepId !== step.id || effect.stepName !== step.name) {
        throw new DslRuntimeError('debugger effect resolution changed step identity', 'ERR_DSL_DEBUG_EFFECT_IDENTITY');
    }
    return {...step, args: structuredClone(effect.args)} as StepUnion;
};

const safeLog = (logger: Logger, level: 'debug' | 'error', event: string, payload: Record<string, unknown>): void => {
    try {
        logger[level](event, payload);
    } catch {
        // Logging must never change execution semantics.
    }
};
