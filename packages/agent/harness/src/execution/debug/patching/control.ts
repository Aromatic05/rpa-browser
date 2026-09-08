import type {DslEntityRulesResolver, DslResolveResolver} from '@rpa/executor/language';
import {collectAvailableVariablesAtPath, type DslStmt} from '@rpa/script/syntax';
import type {
    DslDebugPatchProgramResult,
    DslDebugPatchStatementResult,
    DslDebugRewindPlanResult,
    DslDebugUnpatchProgramResult,
    PausedDslDebugExecution,
} from '../contracts/execution';
import type {DebugStatementHistoryStore} from '../history/contracts';
import {buildDebugExecutionHistory} from '../history/view';
import {compileStatementPatch} from './compile';
import {buildDebugProgramOverlay} from '../program/overlay';
import {
    isDurableProgramPatchStatement,
    type DebugProgramPatchStore,
} from '../program/patches';
import type {DebugProgramView} from '../program/view';

export type DebugProgramPatchCoordinator = Readonly<{
    patchStatement: (
        continuationId: string,
        source: string,
        target?: Readonly<{programId?: string; path?: string}>,
    ) => DslDebugPatchStatementResult;
    patchProgram: (
        continuationId: string,
        programId: string,
        path: string,
        source: string,
    ) => DslDebugPatchProgramResult;
    unpatchProgram: (
        continuationId: string,
        programId: string,
        path: string,
    ) => DslDebugUnpatchProgramResult;
}>;

export const createDebugProgramPatchCoordinator = (options: Readonly<{
    programs: ReadonlyMap<string, DebugProgramView>;
    patches: DebugProgramPatchStore;
    history: DebugStatementHistoryStore;
    entityRulesResolver?: DslEntityRulesResolver;
    resolveResolver?: DslResolveResolver;
    allowFailureRoot: boolean;
    readPause: (continuationId: string) => PausedDslDebugExecution;
    applyCurrentStatement: (
        continuationId: string,
        statement: DslStmt,
    ) => Extract<PausedDslDebugExecution, {reason: 'statement'}>;
    rewindPlan: (
        continuationId: string,
        target: Readonly<{programId?: string; path?: string}>,
    ) => DslDebugRewindPlanResult;
}>): DebugProgramPatchCoordinator => {
    const patchStatement = (
        continuationId: string,
        source: string,
        target: Readonly<{programId?: string; path?: string}> = {},
    ): DslDebugPatchStatementResult => {
        const current = options.readPause(continuationId);
        const explicitTarget = target.programId !== undefined || target.path !== undefined;
        if (!explicitTarget && current.reason !== 'statement') {
            return Object.freeze({
                status: 'unavailable' as const,
                reason: 'not_statement_pause' as const,
                pause: current,
            });
        }
        const targetProgramId = target.programId ?? current.location.programId;
        const targetPath = target.path ?? current.location.path;
        const program = options.programs.get(targetProgramId);
        if (!program) {
            return Object.freeze({
                status: 'unknown_program' as const,
                target: Object.freeze({programId: targetProgramId, path: targetPath}),
                pause: current,
            });
        }
        const currentPath = current.reason === 'statement' && current.location.programId === targetProgramId
            ? current.location.path
            : undefined;
        const point = buildDebugExecutionHistory(
            program,
            options.history.list(targetProgramId),
            currentPath,
        ).points.find((entry) => entry.path === targetPath);
        if (!point) {
            return Object.freeze({
                status: 'unknown_path' as const,
                target: Object.freeze({programId: targetProgramId, path: targetPath}),
                pause: current,
            });
        }
        const isCurrent = current.reason === 'statement'
            && current.location.programId === targetProgramId
            && current.location.path === targetPath;
        if (!isCurrent) {
            return point.executions > 0
                ? Object.freeze({
                    status: 'rewind_required' as const,
                    target: Object.freeze({
                        programId: targetProgramId,
                        path: targetPath,
                        executions: point.executions,
                    }),
                    rewind: options.rewindPlan(continuationId, {
                        programId: targetProgramId,
                        path: targetPath,
                    }),
                    pause: current,
                })
                : Object.freeze({
                    status: 'not_current' as const,
                    target: Object.freeze({programId: targetProgramId, path: targetPath, executions: 0 as const}),
                    pause: current,
                });
        }
        const compiled = compileStatementPatch(
            program.source,
            source,
            options.entityRulesResolver,
            options.resolveResolver,
            {
                initialVars: Object.keys(current.scope.vars),
                allowFailureRoot: options.allowFailureRoot,
            },
        );
        if (!compiled.ok) {
            return Object.freeze({
                status: 'invalid' as const,
                error: compiled.error,
                pause: current as Extract<PausedDslDebugExecution, {reason: 'statement'}>,
            });
        }
        return Object.freeze({
            status: 'patched' as const,
            pause: options.applyCurrentStatement(continuationId, compiled.statement),
        });
    };

    const patchProgram = (
        continuationId: string,
        programId: string,
        path: string,
        source: string,
    ): DslDebugPatchProgramResult => {
        const current = options.readPause(continuationId);
        const program = options.programs.get(programId);
        if (!program) {
            return Object.freeze({
                status: 'unknown_program' as const,
                target: Object.freeze({programId, path}),
                pause: current,
            });
        }
        const original = program.statements.find((entry) => entry.path === path);
        if (!original) {
            return Object.freeze({
                status: 'unknown_path' as const,
                target: Object.freeze({programId, path}),
                pause: current,
            });
        }
        const overlay = buildDebugProgramOverlay(program, options.patches.list(programId));
        const initialVars = collectAvailableVariablesAtPath(overlay, path);
        if (!initialVars) {throw new Error(`DSL debug program path disappeared: ${programId}/${path}`);}
        const compiled = compileStatementPatch(
            program.source,
            source,
            options.entityRulesResolver,
            options.resolveResolver,
            {initialVars, allowFailureRoot: options.allowFailureRoot},
        );
        if (!compiled.ok) {
            return Object.freeze({status: 'invalid' as const, error: compiled.error, pause: current});
        }
        if (!isDurableProgramPatchStatement(original.statement)
            || !isDurableProgramPatchStatement(compiled.statement)) {
            return Object.freeze({
                status: 'invalid' as const,
                error: Object.freeze({
                    code: 'ERR_DSL_PATCH_UNSUPPORTED' as const,
                    message: 'durable program patches cannot replace structural if/for/checkpoint statements',
                }),
                pause: current,
            });
        }
        const patch = options.patches.set(Object.freeze({programId, path, source, statement: compiled.statement}));
        const isCurrent = current.reason === 'statement'
            && current.location.programId === programId
            && current.location.path === path;
        if (isCurrent) {
            return Object.freeze({
                status: 'patched' as const,
                patch,
                target: Object.freeze({programId, path, state: 'current' as const}),
                pause: options.applyCurrentStatement(continuationId, compiled.statement),
            });
        }
        const point = buildDebugExecutionHistory(
            program,
            options.history.list(programId),
            undefined,
        ).points.find((entry) => entry.path === path);
        const executions = point?.executions ?? 0;
        if (executions > 0) {
            return Object.freeze({
                status: 'rewind_required' as const,
                patch,
                target: Object.freeze({programId, path, executions}),
                rewind: options.rewindPlan(continuationId, {programId, path}),
                pause: current,
            });
        }
        return Object.freeze({
            status: 'patched' as const,
            patch,
            target: Object.freeze({programId, path, state: 'future' as const}),
            pause: current,
        });
    };

    const unpatchProgram = (
        continuationId: string,
        programId: string,
        path: string,
    ): DslDebugUnpatchProgramResult => {
        const current = options.readPause(continuationId);
        const removed = options.patches.remove(programId, path);
        if (!removed) {
            return Object.freeze({
                status: 'not_found' as const,
                target: Object.freeze({programId, path}),
                pause: current,
            });
        }
        let pause = current;
        if (current.reason === 'statement'
            && current.location.programId === programId
            && current.location.path === path) {
            const original = options.programs.get(programId)?.statements.find((entry) => entry.path === path)?.statement;
            if (!original) {throw new Error(`DSL debug program path disappeared: ${programId}/${path}`);}
            pause = options.applyCurrentStatement(continuationId, original);
        }
        return Object.freeze({
            status: 'removed' as const,
            patch: removed,
            target: Object.freeze({programId, path}),
            pause,
        });
    };

    return Object.freeze({patchStatement, patchProgram, unpatchProgram});
};
