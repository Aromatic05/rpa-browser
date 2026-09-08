import type {
    DslExecutionFrameSnapshot,
    DslStatementLocation,
    PausedDslExecution,
} from '@rpa/executor/debug';
import type {DebugStatementExecutionRecord} from '../history/contracts';
import {buildDebugExecutionHistory} from '../history/view';
import type {DebugProgramView} from '../program/view';
import type {
    DebugExecutionSavepoint,
    DslDebugRewindPlanResult,
} from '../contracts/execution';

export type RewindPlanningSavepoint = Readonly<{
    state: DebugExecutionSavepoint;
    origin: 'automatic' | 'explicit';
}>;

export const lastCheckpointFrameIndex = (frames: readonly DslExecutionFrameSnapshot[]): number => {
    for (let index = frames.length - 1; index >= 0; index -= 1) {
        if (frames[index].kind === 'checkpoint') {return index;}
    }
    return -1;
};

export const isRewindableStatementLocation = (
    location: DslStatementLocation,
    frames: readonly DslExecutionFrameSnapshot[],
): boolean => {
    const checkpointFrames = frames.filter((frame) => frame.kind === 'checkpoint');
    if (location.programId === 'main') {
        if (location.callStack.length > 0 || checkpointFrames.length > 0) {return false;}
    } else {
        const activeCheckpoint = checkpointFrames.at(-1);
        if (!activeCheckpoint
            || location.programId !== `checkpoint:${activeCheckpoint.checkpointId}`
            || location.callStack.length !== checkpointFrames.length
            || checkpointFrames.some((frame, index) => frame.checkpointId !== location.callStack[index])) {
            return false;
        }
    }
    const checkpointIndex = lastCheckpointFrameIndex(frames);
    const localFrames = checkpointIndex >= 0 ? frames.slice(checkpointIndex + 1) : frames;
    const loopFrames = localFrames.filter((frame) => frame.kind === 'for');
    if (loopFrames.length !== location.loops.length
        || loopFrames.some((frame, index) => {
            const loop = location.loops[index];
            return loop.path !== frame.statementPath || loop.iteration !== frame.iteration;
        })) {
        return false;
    }
    if (localFrames.length === 0) {return /^body\.\d+$/u.test(location.path);}
    const currentFrame = localFrames.at(-1);
    const blockPath = currentFrame?.kind === 'if'
        ? `${currentFrame.statementPath}.${currentFrame.branch}`
        : currentFrame
            ? `${currentFrame.statementPath}.body`
            : null;
    return Boolean(
        blockPath
        && location.path.startsWith(`${blockPath}.`)
        && /^\d+$/u.test(location.path.slice(`${blockPath}.`.length)),
    );
};

export const nextStatementResumeLocation = (
    saved: DebugExecutionSavepoint,
): DslStatementLocation | null => {
    const checkpointIndex = lastCheckpointFrameIndex(saved.frames);
    const localFrames = checkpointIndex >= 0
        ? saved.frames.slice(checkpointIndex + 1)
        : saved.frames;
    const currentFrame = localFrames.at(-1);
    const blockPath = currentFrame?.kind === 'if'
        ? `${currentFrame.statementPath}.${currentFrame.branch}`
        : currentFrame?.kind === 'for'
            ? `${currentFrame.statementPath}.body`
            : 'body';
    const prefix = `${blockPath}.`;
    if (!saved.location.path.startsWith(prefix)) {return null;}
    const indexText = saved.location.path.slice(prefix.length);
    if (!/^\d+$/u.test(indexText)) {return null;}
    return Object.freeze({
        ...saved.location,
        path: `${blockPath}.${Number(indexText) + 1}`,
    });
};

export const planDslDebugRewind = (input: Readonly<{
    programId: string;
    path: string;
    current: Readonly<Pick<PausedDslExecution, 'reason' | 'location'>>;
    program: DebugProgramView | undefined;
    history: readonly DebugStatementExecutionRecord[];
    savepoints: readonly RewindPlanningSavepoint[];
}>): DslDebugRewindPlanResult => {
    if (!input.program) {
        return Object.freeze({
            status: 'unknown_program' as const,
            target: Object.freeze({programId: input.programId, path: input.path}),
        });
    }
    if (!input.program.statements.some((entry) => entry.path === input.path)) {
        return Object.freeze({
            status: 'unknown_path' as const,
            target: Object.freeze({programId: input.programId, path: input.path}),
        });
    }
    const currentPath = input.current.reason === 'statement'
        && input.current.location.programId === input.programId
        ? input.current.location.path
        : undefined;
    const point = buildDebugExecutionHistory(
        input.program,
        input.history,
        currentPath,
    ).points.find((entry) => entry.path === input.path);
    const executions = point?.executions ?? 0;
    const planTarget = Object.freeze({programId: input.programId, path: input.path, executions});
    const targetMatch = /^body\.(\d+)$/u.exec(input.path);
    const nestedTarget = /^body\.\d+(?:\.(?:then|else|body)\.\d+)+$/u.test(input.path);
    if ((input.programId !== 'main' && !input.programId.startsWith('checkpoint:'))
        || (!targetMatch && !nestedTarget)) {
        return Object.freeze({
            status: 'unsupported_target' as const,
            reason: 'not_main_top_level' as const,
            target: planTarget,
        });
    }
    const candidates = [...input.savepoints]
        .reverse()
        .flatMap((entry) => {
            const saved = entry.state;
            if (saved.reason !== 'statement'
                || saved.location.programId !== input.programId
                || !isRewindableStatementLocation(saved.location, saved.frames)) {
                return [];
            }
            const candidate = (exact: boolean, replayStatements: number) => Object.freeze({
                savepointId: saved.savepoint.id,
                origin: entry.origin,
                ...(saved.savepoint.name ? {name: saved.savepoint.name} : {}),
                location: structuredClone(saved.location),
                checkpointStack: Object.freeze(
                    saved.frames
                        .filter((frame) => frame.kind === 'checkpoint')
                        .map((frame) => Object.freeze({
                            checkpointId: frame.checkpointId,
                            invocationId: frame.invocationId,
                        })),
                ),
                effectSequence: saved.savepoint.effectSequence,
                world: structuredClone(saved.world),
                exact,
                replayStatements,
            });
            if (nestedTarget) {
                return saved.location.path === input.path ? [candidate(true, 0)] : [];
            }
            const match = /^body\.(\d+)$/u.exec(saved.location.path);
            if (!match) {return [];}
            const savedIndex = Number(match[1]);
            const targetIndex = Number(targetMatch![1]);
            if (savedIndex > targetIndex) {return [];}
            return [candidate(savedIndex === targetIndex, targetIndex - savedIndex)];
        })
        .sort((left, right) => left.replayStatements - right.replayStatements);
    return candidates.length > 0
        ? Object.freeze({status: 'ready' as const, target: planTarget, candidates: Object.freeze(candidates)})
        : Object.freeze({status: 'no_savepoint' as const, target: planTarget, candidates: Object.freeze([])});
};
