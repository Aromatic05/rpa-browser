import type {AgentWorldRevision} from '../../../../agent/trace/contracts';
import type {
    DslDebugAdvanceResult,
    DslDebugExecutionSession,
    PausedDslDebugExecution,
} from '../../contracts/execution';

export type RetainedDebugToolState = Readonly<{
    requirePause: () => PausedDslDebugExecution;
    pauseScope: () => Readonly<Record<string, unknown>>;
    setPause: (pause: PausedDslDebugExecution) => void;
    advance: (mode: 'continue' | 'step' | 'abort') => Promise<ReturnType<typeof debugToolResult>>;
    crossBarrier: () => Promise<ReturnType<typeof debugToolResult>>;
    readWorldRevision: () => AgentWorldRevision | null;
    readPause: () => PausedDslDebugExecution | null;
    readTerminal: () => Extract<DslDebugAdvanceResult, {status: 'completed' | 'failed' | 'aborted'}> | null;
}>;

export const stringifyDebugToolResult = (value: unknown): string => {
    try {return JSON.stringify(value);}
    catch {return String(value);}
};

export const debugToolResult = (details: unknown) => ({
    content: [{type: 'text' as const, text: stringifyDebugToolResult(details)}],
    details,
});

export const failDebugTool = (details: {error: {code: string; message: string}}): never => {
    throw new Error(stringifyDebugToolResult(details));
};

export const createRetainedDebugToolState = (
    execution: DslDebugExecutionSession,
    initialPause: PausedDslDebugExecution,
): RetainedDebugToolState => {
    let pause: PausedDslDebugExecution | null = initialPause;
    let terminal: Extract<DslDebugAdvanceResult, {status: 'completed' | 'failed' | 'aborted'}> | null = null;

    const requirePause = (): PausedDslDebugExecution => {
        if (!pause) {throw new Error('DSL debug execution is not paused');}
        return pause;
    };

    const setPause = (next: PausedDslDebugExecution): void => {
        pause = next;
        terminal = null;
    };

    const pauseScope = () => {
        const current = requirePause().scope;
        return {
            input: current.input,
            local: current.vars,
            vars: current.vars,
            output: current.output,
            ...(current.failure ? {failure: current.failure} : {}),
        };
    };

    const applyAdvanceResult = (
        result: DslDebugAdvanceResult,
        current: PausedDslDebugExecution,
    ) => {
        if (result.status === 'paused' || result.status === 'barrier' || result.status === 'recompute_required') {
            setPause(result.pause);
            return debugToolResult(result);
        }
        if (result.status === 'conflict') {
            setPause(current);
            return debugToolResult(result);
        }
        pause = null;
        terminal = result;
        return debugToolResult(result);
    };

    const advance = async (mode: 'continue' | 'step' | 'abort') => {
        const current = requirePause();
        return applyAdvanceResult(await execution.advance(current.continuationId, mode), current);
    };

    const crossBarrier = async () => {
        const current = requirePause();
        return applyAdvanceResult(await execution.crossBarrier(current.continuationId), current);
    };

    return Object.freeze({
        requirePause,
        pauseScope,
        setPause,
        advance,
        crossBarrier,
        readWorldRevision: () => pause ? {
            pageEpoch: pause.world.revision.pageEpoch,
            captureRevision: pause.world.revision.captureRevision,
            freshness: 'fresh' as const,
        } : null,
        readPause: () => pause,
        readTerminal: () => terminal,
    });
};
