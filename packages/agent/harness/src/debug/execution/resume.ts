import type {
    DslDebugPort,
    DslExecutionFrameSnapshot,
    DslScopeSnapshot,
    DslStatementLocation,
} from '@rpa/executor/debug';
import {
    runDslSource,
    type RunDslContext,
    type RunDslSourceResult,
} from '@rpa/executor/language';
import type {DebugStatementHistoryStore} from '../history/contracts';
import type {DebugValueProvenanceStore} from '../provenance/contracts';
import type {DebugProgramView} from '../program/view';
import {lastCheckpointFrameIndex} from './rewind_policy';

export type DebugExecutionResumeInput = Readonly<{
    programId: string;
    scope: DslScopeSnapshot;
    location: DslStatementLocation;
    frames: readonly DslExecutionFrameSnapshot[];
}>;

export type DebugExecutionResumer = Readonly<{
    runFromSavedState: (input: DebugExecutionResumeInput) => Promise<RunDslSourceResult>;
}>;

export const createDebugExecutionResumer = (input: Readonly<{
    mainSource: string;
    context: Omit<RunDslContext, 'debugPort'>;
    debugPort: DslDebugPort;
    programs: ReadonlyMap<string, DebugProgramView>;
    history: DebugStatementHistoryStore;
    provenance: DebugValueProvenanceStore;
}>): DebugExecutionResumer => {
    const programSource = (programId: string): string => {
        if (programId === 'main') {return input.mainSource;}
        const program = input.programs.get(programId);
        if (!program) {throw new Error(`DSL debug program is unavailable: ${programId}`);}
        return program.source;
    };

    const createProgramResumeContext = (
        programId: string,
        scope: DslScopeSnapshot,
        callStack: readonly string[],
        debugFrames: readonly DslExecutionFrameSnapshot[],
        resume: NonNullable<RunDslContext['resume']>,
    ): RunDslContext => {
        if (programId === 'main') {
            return {
                ...input.context,
                input: structuredClone(scope.input),
                ...(scope.failure ? {failure: structuredClone(scope.failure)} : {failure: undefined}),
                checkpointCallStack: [],
                debugProgramId: 'main',
                debugFrames,
                resume,
                debugPort: input.debugPort,
            };
        }
        const prefix = 'checkpoint:';
        if (!programId.startsWith(prefix)) {
            throw new Error(`unsupported DSL debug program id: ${programId}`);
        }
        const checkpointId = programId.slice(prefix.length);
        const body = input.context.checkpointProvider?.getCheckpointBody?.(checkpointId);
        if (!body) {throw new Error(`checkpoint body unavailable: ${checkpointId}`);}
        const parentResolveResolver = input.context.resolveResolver;
        return {
            ...input.context,
            input: structuredClone(scope.input),
            ...(scope.failure ? {failure: structuredClone(scope.failure)} : {failure: undefined}),
            resolveResolver: {
                resolveBundle: (name) => name === checkpointId
                    ? {resolves: body.stepResolves, diagnostics: []}
                    : parentResolveResolver?.resolveBundle(name) ?? {resolves: null, diagnostics: []},
            },
            stepResolves: body.stepResolves,
            checkpointCallStack: [...callStack],
            debugProgramId: programId,
            debugFrames,
            resume,
            debugPort: input.debugPort,
        };
    };

    const recordCompletedCheckpoint = (
        frame: Extract<DslExecutionFrameSnapshot, {kind: 'checkpoint'}>,
        scope: DslScopeSnapshot,
    ): void => {
        const program = input.programs.get(frame.parentProgramId);
        const entry = program?.statements.find((statement) => statement.path === frame.statementPath);
        if (entry?.statement.kind !== 'checkpoint') {
            throw new Error(`checkpoint caller statement is unavailable: ${frame.parentProgramId}/${frame.statementPath}`);
        }
        const location: DslStatementLocation = Object.freeze({
            programId: frame.parentProgramId,
            path: frame.statementPath,
            kind: 'checkpoint',
            loops: structuredClone(frame.loops),
            ...(entry.source ? {source: structuredClone(entry.source)} : {}),
            callStack: structuredClone(frame.callStack),
        });
        if (frame.bind) {
            input.provenance.record(Object.freeze({
                target: `vars.${frame.bind}`,
                location,
                source: Object.freeze({
                    kind: 'checkpoint' as const,
                    checkpointId: frame.checkpointId,
                    dependencies: structuredClone(frame.dependencies),
                }),
            }));
        }
        input.history.record(Object.freeze({
            location,
            scope: structuredClone(scope),
            statement: structuredClone(entry.statement),
        }));
    };

    const runFromSavedState = async (saved: DebugExecutionResumeInput): Promise<RunDslSourceResult> => {
        const checkpointIndex = lastCheckpointFrameIndex(saved.frames);
        const debugFrames = checkpointIndex >= 0
            ? saved.frames.slice(0, checkpointIndex + 1)
            : [];
        const localFrames = checkpointIndex >= 0
            ? saved.frames.slice(checkpointIndex + 1)
            : saved.frames;
        const topLevel = localFrames.length === 0 ? /^body\.(\d+)$/u.exec(saved.location.path) : null;
        const resume: NonNullable<RunDslContext['resume']> = topLevel
            ? {scope: saved.scope, startIndex: Number(topLevel[1])}
            : {scope: saved.scope, location: saved.location, frames: localFrames};

        const context = createProgramResumeContext(
            saved.programId,
            saved.scope,
            saved.location.callStack,
            debugFrames,
            resume,
        );
        const result = await runDslSource(programSource(saved.programId), context);
        if (checkpointIndex < 0) {return result;}

        const checkpointFrame = saved.frames[checkpointIndex];
        if (checkpointFrame.kind !== 'checkpoint') {
            throw new Error('checkpoint frame index resolved to a non-checkpoint frame');
        }
        const parentScope = {
            input: structuredClone(checkpointFrame.parentScope.input),
            ...(checkpointFrame.parentScope.failure
                ? {failure: structuredClone(checkpointFrame.parentScope.failure)}
                : {}),
            vars: {...structuredClone(checkpointFrame.parentScope.vars)},
            output: {...structuredClone(checkpointFrame.parentScope.output)},
        };
        if (checkpointFrame.bind) {
            parentScope.vars[checkpointFrame.bind] = structuredClone(result.scope.output);
        }
        recordCompletedCheckpoint(checkpointFrame, parentScope);
        const parentFrames = saved.frames.slice(0, checkpointIndex);
        const parentLocation: DslStatementLocation = Object.freeze({
            programId: checkpointFrame.parentProgramId,
            path: `${checkpointFrame.parentBlockPath}.${checkpointFrame.statementIndex + 1}`,
            kind: 'checkpoint',
            loops: structuredClone(checkpointFrame.loops),
            callStack: structuredClone(checkpointFrame.callStack),
        });
        return await runFromSavedState({
            programId: checkpointFrame.parentProgramId,
            scope: parentScope,
            location: parentLocation,
            frames: parentFrames,
        });
    };

    return Object.freeze({runFromSavedState});
};
