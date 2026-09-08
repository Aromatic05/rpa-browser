import { normalizeDsl } from '@rpa/script/syntax';
import {parseDslDocument} from '@rpa/script/syntax';
import { validateDsl } from '@rpa/script/syntax';
import { linkDsl, type DslEntityRulesResolver, type DslResolveResolver } from '../link';
import { DslValidationError } from '@rpa/script/syntax';
import {runDsl} from './run_dsl';
import type {RunDslContext, RunDslResult} from './contracts';
import type { DslDiagnostic } from '@rpa/script/syntax';
import type {DslProgram} from '@rpa/script/syntax';
import type {DslSourceMap} from '@rpa/script/syntax';
import type {StepResolve} from '@rpa/script/steps';
import {runCheckpointDslBodyCore, type RunCheckpointDslBodyOptions} from './checkpoint_body';
import type {DslCheckpointSourceExecution, DslCheckpointSourceExecutor} from './source_executor';

export type RunDslSourceResult = RunDslResult & {
    diagnostics: DslDiagnostic[];
};

export type CompiledDslSource = Readonly<{
    program: DslProgram;
    sourceMap: DslSourceMap;
    diagnostics: readonly DslDiagnostic[];
    stepResolves: Readonly<Record<string, StepResolve>>;
}>;

export type ValidateDslSourceResult = {
    diagnostics: DslDiagnostic[];
};

export const validateDslSource = (
    source: string,
    entityRulesResolver?: DslEntityRulesResolver,
    resolveResolver?: DslResolveResolver,
    options: {allowFailureRoot?: boolean} = {},
): ValidateDslSourceResult => {
    try {
        return {
            diagnostics: [...compileDslSource(source, entityRulesResolver, resolveResolver, options).diagnostics],
        };
    } catch (error) {
        if (error instanceof DslValidationError) {
            return {diagnostics: [...error.diagnostics]};
        }
        throw error;
    }
};


export const executeDslCheckpointSource: DslCheckpointSourceExecutor = async (
    execution: DslCheckpointSourceExecution,
): Promise<Record<string, unknown>> => {
    const result = await runDslSource(execution.source, {
        input: execution.input,
        failure: execution.failure,
        stepExecutionPort: {execute: execution.executeStep},
        entityRulesResolver: execution.entityRulesResolver,
        resolveResolver: execution.resolveResolver,
        checkpointProvider: execution.checkpointProvider,
        checkpointCallStack: execution.checkpointCallStack,
        stepResolves: execution.stepResolves,
        debugPort: execution.debugPort,
        debugProgramId: execution.debugProgramId,
        debugFrames: execution.debugFrames,
        checkpointSourceExecutor: executeDslCheckpointSource,
    });
    return result.scope.output;
};

export const runCheckpointDslBody = async (
    options: RunCheckpointDslBodyOptions,
): Promise<Record<string, unknown>> => await runCheckpointDslBodyCore({
    ...options,
    executeSource: executeDslCheckpointSource,
});

export const runDslSource = async (
    source: string,
    ctx: RunDslContext,
): Promise<RunDslSourceResult> => {
    const compiled = compileDslSource(
        source,
        ctx.entityRulesResolver,
        ctx.resolveResolver,
        {
            allowFailureRoot: ctx.failure !== undefined,
            input: ctx.resume?.scope.input ?? ctx.input ?? {},
        },
    );
    await ctx.debugPort?.onProgram?.(Object.freeze({
        programId: ctx.debugProgramId ?? 'main',
        source,
        program: structuredClone(compiled.program),
        sourceMap: structuredClone(compiled.sourceMap),
    }));
    const result = await runDsl(compiled.program, {
        ...ctx,
        checkpointSourceExecutor: ctx.checkpointSourceExecutor ?? executeDslCheckpointSource,
        stepResolves: {...compiled.stepResolves},
        debugSourceMap: compiled.sourceMap,
    });
    return {
        ...result,
        diagnostics: [...compiled.diagnostics],
    };
};

export const compileDslSource = (
    source: string,
    entityRulesResolver?: DslEntityRulesResolver,
    resolveResolver?: DslResolveResolver,
    options: {allowFailureRoot?: boolean; input?: Readonly<Record<string, unknown>>} = {},
): CompiledDslSource => {
    const parsed = parseDslDocument(source);
    const linked = linkDsl(parsed.program, entityRulesResolver, resolveResolver);
    if (linked.diagnostics.length > 0) {
        throw new DslValidationError(linked.diagnostics);
    }
    const normalized = normalizeDsl(linked.program);
    const diagnostics = validateDsl(normalized, options);
    if (diagnostics.length > 0) {
        throw new DslValidationError(diagnostics);
    }
    return Object.freeze({
        program: normalized,
        sourceMap: parsed.sourceMap,
        diagnostics: Object.freeze([...diagnostics]),
        stepResolves: Object.freeze({...linked.stepResolves}),
    });
};
