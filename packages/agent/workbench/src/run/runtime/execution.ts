import crypto from 'node:crypto';
import type {DslDebugAdvanceResult, PausedDslDebugExecution} from '@rpa/harness/debug';
import type {DslBreakpoint} from '@rpa/executor/debug';
import type {DslRunProjectionOptions, RunEventInput, RunExecutionPort} from '../contracts';
import {createDslRunDebugPort, toRunPause} from '../projection';
import type {
    SavedAutomationExecutionStart,
    SavedAutomationExecutorPort,
    SavedAutomationObservedSessionPort,
} from './contracts';

type RuntimePhase = 'prepared' | 'running' | 'debug_paused' | 'waiting_for_interaction' | 'stopping' | 'terminal';

type RuntimeEventInput<T = RunEventInput> = T extends RunEventInput
    ? Omit<T, 'runId' | 'occurredAt'>
    : never;

export type RunExecutionSpec = Readonly<{
    runId: string;
    automationName: string;
    automationRevision: string;
    source: string;
    input: Readonly<Record<string, unknown>>;
    breakpoints: readonly DslBreakpoint[];
}>;

type RuntimeExecution = {
    readonly runId: string;
    readonly automationName: string;
    readonly automationRevision: string;
    readonly source: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly breakpoints: readonly DslBreakpoint[];
    phase: RuntimePhase;
    session?: SavedAutomationObservedSessionPort;
    paused?: NonNullable<SavedAutomationExecutionStart['debug']>;
    interactionId?: string;
    task?: Promise<void>;
    pauseRequested: boolean;
    stopRequested: boolean;
};

export type SavedAutomationExecutionRuntime = Readonly<{
    port: RunExecutionPort;
    prepare: (spec: RunExecutionSpec) => void;
    discard: (runId: string) => void;
}>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const outputFromSummary = (
    start: SavedAutomationExecutionStart,
): Readonly<Record<string, unknown>> | null => {
    if (start.summary.text === undefined) {return null;}
    try {
        const value: unknown = JSON.parse(start.summary.text);
        return isRecord(value) ? structuredClone(value) : null;
    } catch {
        return null;
    }
};

export const createSavedAutomationExecutionRuntime = (options: Readonly<{
    executor: SavedAutomationExecutorPort;
    semanticAction?: DslRunProjectionOptions['semanticAction'];
    now: () => number;
    emit: (event: RunEventInput) => void;
}>): SavedAutomationExecutionRuntime => {
    const executions = new Map<string, RuntimeExecution>();

    const append = (execution: RuntimeExecution, event: RuntimeEventInput): void => {
        options.emit({
            ...event,
            runId: execution.runId,
            occurredAt: options.now(),
            automationRevision: execution.automationRevision,
        });
    };

    const fail = (execution: RuntimeExecution, code: string, message: string): void => {
        if (execution.phase === 'terminal') {return;}
        execution.phase = 'terminal';
        append(execution, {kind: 'run_failed', failure: {kind: 'control', code, message}});
    };

    const projectPause = async (execution: RuntimeExecution, pause: PausedDslDebugExecution): Promise<void> => {
        // A governed barrier is still pre-effect. Do not project the browser
        // action as started until an approved decision actually crosses the
        // barrier and the real executor emits beforeEffect. In particular a
        // denied interaction must never claim that its effect started.
        if (pause.reason === 'effect') {
            const projection = createDslRunDebugPort({
                runId: execution.runId,
                now: options.now,
                ...(options.semanticAction ? {semanticAction: options.semanticAction} : {}),
                emit: (event) => options.emit({...event, automationRevision: execution.automationRevision}),
            });
            await projection.beforeEffect?.({location: pause.location, scope: pause.scope, effect: pause.effect});
        }
        if (pause.reason === 'barrier') {
            execution.phase = 'waiting_for_interaction';
            const interactionId = crypto.randomUUID();
            execution.interactionId = interactionId;
            const semantic = options.semanticAction?.(pause.effect, pause.location);
            append(execution, {
                kind: 'interaction_requested',
                interaction: {
                    interactionId,
                    kind: 'approval',
                    summary: semantic?.verb ? `Approve ${semantic.verb}` : 'Approve the pending browser action',
                    risk: pause.effect.semantics.reversibility,
                },
            });
            return;
        }
        execution.phase = 'debug_paused';
        execution.interactionId = undefined;
        append(execution, {kind: 'run_paused', pause: toRunPause(pause)});
    };

    const retainPause = async (execution: RuntimeExecution, start: SavedAutomationExecutionStart): Promise<void> => {
        if (!start.debug) {
            fail(execution, 'RUN_PAUSE_UNAVAILABLE', 'program reported paused without a retained execution handle');
            return;
        }
        execution.paused = start.debug;
        execution.session = undefined;
        execution.pauseRequested = false;
        await projectPause(execution, start.debug.pause);
    };

    const applyInitialResult = async (execution: RuntimeExecution, start: SavedAutomationExecutionStart): Promise<void> => {
        if (start.summary.source !== execution.source) {
            fail(execution, 'RUN_SOURCE_MISMATCH', 'program executor returned a different source than the pinned Automation');
            return;
        }
        switch (start.summary.status) {
            case 'completed': {
                const output = outputFromSummary(start);
                if (!output) {
                    fail(execution, 'RUN_OUTPUT_UNAVAILABLE', 'program completed without an object output');
                    return;
                }
                execution.phase = 'terminal';
                append(execution, {kind: 'run_completed', output});
                return;
            }
            case 'paused':
                await retainPause(execution, start);
                return;
            case 'failed':
            case 'invalid':
                fail(
                    execution,
                    start.summary.error?.code ?? (start.summary.status === 'invalid' ? 'RUN_PROGRAM_INVALID' : 'RUN_PROGRAM_FAILED'),
                    start.summary.error?.message ?? start.summary.text ?? `program ${start.summary.status}`,
                );
                return;
            case 'aborted':
                execution.phase = 'terminal';
                append(execution, {kind: 'run_stopped', ...(start.summary.text ? {reason: start.summary.text} : {})});
                return;
        }
    };

    const launchInitial = (execution: RuntimeExecution): void => {
        execution.phase = 'running';
        const projection = createDslRunDebugPort({
            runId: execution.runId,
            now: options.now,
            ...(options.semanticAction ? {semanticAction: options.semanticAction} : {}),
            emit: (event) => {if (event.kind !== 'run_paused') {options.emit(event);}},
        });
        const task = Promise.resolve()
            .then(async () => {
                const program = {
                    source: execution.source,
                    input: structuredClone(execution.input),
                    ...(execution.breakpoints.length === 0 ? {} : {debug: {breakpoints: execution.breakpoints}}),
                };
                return options.executor.executeObserved
                    ? await options.executor.executeObserved(program, projection, (session) => {
                        execution.session = session;
                        if (execution.stopRequested) {
                            session.requestAbort();
                            return;
                        }
                        if (execution.pauseRequested) {
                            execution.pauseRequested = false;
                            session.requestPause();
                        }
                    })
                    : await options.executor(program);
            })
            .then(async (start) => {await applyInitialResult(execution, start);})
            .catch((error: unknown) => {
                fail(execution, 'RUN_EXECUTION_FAILED', error instanceof Error ? error.message : String(error));
            });
        execution.task = task;
        void task;
    };

    const applyAdvanceResult = async (
        execution: RuntimeExecution,
        result: DslDebugAdvanceResult,
        retained: NonNullable<RuntimeExecution['paused']>,
    ): Promise<void> => {
        switch (result.status) {
            case 'completed':
                execution.phase = 'terminal';
                execution.paused = undefined;
                execution.interactionId = undefined;
                execution.session = undefined;
                append(execution, {kind: 'run_completed', output: result.output});
                return;
            case 'failed':
                execution.paused = undefined;
                execution.interactionId = undefined;
                fail(execution, result.failure.code, result.failure.message);
                return;
            case 'aborted':
                execution.phase = 'terminal';
                execution.paused = undefined;
                execution.interactionId = undefined;
                execution.session = undefined;
                append(execution, {kind: 'run_stopped'});
                return;
            case 'paused':
            case 'barrier':
            case 'recompute_required':
                execution.paused = {...retained, pause: result.pause};
                await projectPause(execution, result.pause);
                return;
            case 'conflict':
                execution.paused = retained;
                await projectPause(execution, retained.pause);
                return;
        }
    };

    const scheduleAdvance = (
        execution: RuntimeExecution,
        mode: 'continue' | 'step' | 'step-over' | 'step-out',
    ): void => {
        const retained = execution.paused;
        if (execution.phase !== 'debug_paused' || !retained) {
            throw new Error(`run is not retained at a debugger pause (${execution.phase})`);
        }
        if (retained.pause.reason === 'barrier') {throw new Error('commit barriers require a typed interaction decision');}
        if (mode !== 'continue' && retained.pause.reason !== 'statement') {
            throw new Error(`run is paused at ${retained.pause.reason}; statement stepping is unavailable`);
        }
        execution.phase = 'running';
        setImmediate(() => {
            const advance = retained.session.advance(retained.pause.continuationId, mode);
            const task = advance
                .then(async (result) => {await applyAdvanceResult(execution, result, retained);})
                .catch((error: unknown) => {
                    fail(execution, 'RUN_RESUME_FAILED', error instanceof Error ? error.message : String(error));
                });
            execution.task = task;
            void task;
        });
    };

    const requireExecution = (runId: string): RuntimeExecution => {
        const execution = executions.get(runId);
        if (!execution) {throw new Error(`run execution not found: ${runId}`);}
        return execution;
    };

    const resolveInteraction: NonNullable<RunExecutionPort['resolveInteraction']> = async (run, interaction, decision) => {
        const execution = requireExecution(run.runId);
        const retained = execution.paused;
        if (execution.phase !== 'waiting_for_interaction' || !retained || retained.pause.reason !== 'barrier') {
            throw new Error(`run is not retained at an interaction barrier (${execution.phase})`);
        }
        if (execution.interactionId !== interaction.interactionId) {
            throw new Error(`interaction ${interaction.interactionId} does not own the retained barrier`);
        }
        execution.interactionId = undefined;
        execution.phase = decision.kind === 'approved' ? 'running' : 'stopping';
        const result = decision.kind === 'approved'
            ? await retained.session.crossBarrier(retained.pause.continuationId)
            : await retained.session.advance(retained.pause.continuationId, 'abort');
        await applyAdvanceResult(execution, result, retained);
    };

    const pauseExecution: NonNullable<RunExecutionPort['pause']> = (run) => {
        const execution = requireExecution(run.runId);
        if (execution.phase !== 'running') {throw new Error(`run is not running (${execution.phase})`);}
        execution.pauseRequested = true;
        if (execution.session) {
            execution.pauseRequested = false;
            execution.session.requestPause();
        }
        append(execution, {kind: 'run_pause_requested'});
    };

    const stopExecution: NonNullable<RunExecutionPort['stop']> = async (run) => {
        const execution = requireExecution(run.runId);
        execution.stopRequested = true;
        execution.pauseRequested = false;
        append(execution, {kind: 'run_stop_requested'});
        if ((execution.phase === 'debug_paused' || execution.phase === 'waiting_for_interaction') && execution.paused) {
            const retained = execution.paused;
            execution.interactionId = undefined;
            execution.phase = 'stopping';
            const result = await retained.session.advance(retained.pause.continuationId, 'abort');
            await applyAdvanceResult(execution, result, retained);
            return;
        }
        execution.session?.requestAbort();
        await execution.task;
    };

    const port: RunExecutionPort = {
        start: (run) => {
            const execution = requireExecution(run.runId);
            if (execution.phase !== 'prepared') {throw new Error(`run execution is not prepared: ${run.runId}`);}
            launchInitial(execution);
        },
        ...(options.executor.executeObserved ? {pause: pauseExecution, stop: stopExecution} : {}),
        resume: (run) => {scheduleAdvance(requireExecution(run.runId), 'continue');},
        stepInto: (run) => {scheduleAdvance(requireExecution(run.runId), 'step');},
        stepOver: (run) => {scheduleAdvance(requireExecution(run.runId), 'step-over');},
        stepOut: (run) => {scheduleAdvance(requireExecution(run.runId), 'step-out');},
        resolveInteraction,
    };

    return Object.freeze({
        port,
        prepare: (spec) => {
            executions.set(spec.runId, {
                runId: spec.runId,
                automationName: spec.automationName,
                automationRevision: spec.automationRevision,
                source: spec.source,
                input: structuredClone(spec.input),
                breakpoints: spec.breakpoints.map((breakpoint) => structuredClone(breakpoint)),
                phase: 'prepared',
                pauseRequested: false,
                stopRequested: false,
            });
        },
        discard: (runId) => {executions.delete(runId);},
    });
};
