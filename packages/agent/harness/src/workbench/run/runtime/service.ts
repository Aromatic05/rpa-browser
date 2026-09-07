import crypto from 'node:crypto';
import type {AgentProgramExecutionStart} from '../../../execution/program/contracts';
import type {DslDebugAdvanceResult, DslDebugExecutionSession, PausedDslDebugExecution} from '../../../debug/execution/contracts';
import type {DslBreakpoint} from '@rpa/executor/debug';
import type {RunEventInput, RunExecutionPort, RunPause} from '../contracts';
import {createDslRunDebugPort} from '../projection';
import {createAutomationRunCoordinator} from '../service';
import {createRunEventStorage} from '../storage';
import {createRunLaunchStorage, type FrozenRunLaunchSpec} from './storage';
import type {
    CreateSavedAutomationRunServiceOptions,
    RestartAutomationRunResult,
    SavedAutomationRunService,
    StartSavedAutomationRunResult,
} from './contracts';

type RuntimePhase = 'prepared' | 'running' | 'paused' | 'terminal';

type RuntimeEventInput<T = RunEventInput> = T extends RunEventInput
    ? Omit<T, 'runId' | 'occurredAt'>
    : never;

type RuntimeExecution = {
    readonly runId: string;
    readonly automationName: string;
    readonly automationRevision: string;
    readonly source: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly breakpoints: readonly DslBreakpoint[];
    phase: RuntimePhase;
    session?: DslDebugExecutionSession;
    paused?: NonNullable<AgentProgramExecutionStart['debug']>;
    task?: Promise<void>;
    pauseRequested: boolean;
    stopRequested: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const outputFromSummary = (
    start: AgentProgramExecutionStart,
): Readonly<Record<string, unknown>> | null => {
    if (start.summary.text === undefined) {return null;}
    try {
        const value: unknown = JSON.parse(start.summary.text);
        return isRecord(value) ? structuredClone(value) : null;
    } catch {
        return null;
    }
};

const runPauseFrom = (pause: PausedDslDebugExecution): RunPause => ({
    continuationId: pause.continuationId,
    reason: pause.reason,
    location: {
        programId: pause.location.programId,
        path: pause.location.path,
        kind: pause.location.kind,
        ...(pause.location.source ? {source: pause.location.source} : {}),
        callStack: [...pause.location.callStack],
    },
    ...(pause.reason === 'effect' || pause.reason === 'barrier'
        ? {risk: pause.effect.semantics.reversibility}
        : {}),
    ...(pause.reason === 'failure'
        ? {failure: {
            kind: pause.failure.kind,
            code: pause.failure.code,
            message: pause.failure.message,
        }}
        : {}),
});

export const createSavedAutomationRunService = (
    options: CreateSavedAutomationRunServiceOptions,
): SavedAutomationRunService => {
    const now = options.now ?? Date.now;
    const createRunId = options.createRunId ?? crypto.randomUUID;
    const workspaceName = options.workspaceName ?? 'default';
    const eventStorage = options.eventStorage ?? createRunEventStorage({workspace: workspaceName, dataDir: options.dataDir});
    const launchStorage = options.launchStorage ?? createRunLaunchStorage({workspace: workspaceName, dataDir: options.dataDir});
    const executions = new Map<string, RuntimeExecution>();
    const knownRunIds = new Set<string>();

    const append = (execution: RuntimeExecution, event: RuntimeEventInput): void => {
        coordinator.append({
            ...event,
            runId: execution.runId,
            occurredAt: now(),
            automationRevision: execution.automationRevision,
        });
    };

    const fail = (execution: RuntimeExecution, code: string, message: string): void => {
        if (execution.phase === 'terminal') {return;}
        execution.phase = 'terminal';
        append(execution, {
            kind: 'run_failed',
            failure: {kind: 'control', code, message},
        });
    };

    const projectPause = async (
        execution: RuntimeExecution,
        pause: PausedDslDebugExecution,
    ): Promise<void> => {
        if (pause.reason === 'effect' || pause.reason === 'barrier') {
            const projection = createDslRunDebugPort({
                runId: execution.runId,
                now,
                ...(options.semanticAction ? {semanticAction: options.semanticAction} : {}),
                emit: (event) => coordinator.append({
                    ...event,
                    automationRevision: execution.automationRevision,
                }),
            });
            await projection.beforeEffect?.({
                location: pause.location,
                scope: pause.scope,
                effect: pause.effect,
            });
        }
        append(execution, {kind: 'run_paused', pause: runPauseFrom(pause)});
    };

    const retainPause = async (
        execution: RuntimeExecution,
        start: AgentProgramExecutionStart,
    ): Promise<void> => {
        if (!start.debug) {
            fail(execution, 'RUN_PAUSE_UNAVAILABLE', 'program reported paused without a retained execution handle');
            return;
        }
        execution.paused = start.debug;
        execution.session = start.debug.session;
        execution.pauseRequested = false;
        execution.phase = 'paused';
        await projectPause(execution, start.debug.pause);
    };

    const applyInitialResult = async (
        execution: RuntimeExecution,
        start: AgentProgramExecutionStart,
    ): Promise<void> => {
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
            now,
            ...(options.semanticAction ? {semanticAction: options.semanticAction} : {}),
            // Final pause state is emitted from the authoritative retained
            // execution result below; ignore the projection's provisional
            // failure pause to avoid duplicate/synthetic continuation ids.
            emit: (event) => {if (event.kind !== 'run_paused') {coordinator.append(event);}},
        });
        const task = Promise.resolve()
            .then(async () => {
                const program = {
                    source: execution.source,
                    input: structuredClone(execution.input),
                    ...(execution.breakpoints.length === 0 ? {} : {
                        debug: {breakpoints: execution.breakpoints},
                    }),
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
            .then(async (start) => {
                await applyInitialResult(execution, start);
            })
            .catch((error: unknown) => {
                const message = error instanceof Error ? error.message : String(error);
                fail(execution, 'RUN_EXECUTION_FAILED', message);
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
                execution.session = undefined;
                append(execution, {kind: 'run_completed', output: result.output});
                return;
            case 'failed':
                execution.paused = undefined;
                fail(execution, result.failure.code, result.failure.message);
                return;
            case 'aborted':
                execution.phase = 'terminal';
                execution.paused = undefined;
                execution.session = undefined;
                append(execution, {kind: 'run_stopped'});
                return;
            case 'paused':
            case 'barrier':
            case 'recompute_required':
                execution.paused = {...retained, pause: result.pause};
                execution.phase = 'paused';
                await projectPause(execution, result.pause);
                return;
            case 'conflict':
                execution.phase = 'paused';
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
        if (execution.phase !== 'paused' || !retained) {
            throw new Error(`run is not retained at a resumable pause (${execution.phase})`);
        }
        if (mode !== 'continue' && retained.pause.reason !== 'statement') {
            throw new Error(`run is paused at ${retained.pause.reason}; statement stepping is unavailable`);
        }
        // The coordinator appends `run_resumed` after this port returns. Start
        // the retained execution on the next macrotask so a very fast
        // continuation cannot become terminal before that state transition.
        execution.phase = 'running';
        setImmediate(() => {
            // A commit barrier is intentionally not crossable with ordinary
            // debug.continue. The Run document's Continue action is the
            // user's explicit authorization for exactly this pending effect,
            // so resume through crossBarrier here. Statement/failure pauses
            // keep the ordinary retained continuation semantics.
            const advance = mode === 'continue' && retained.pause.reason === 'barrier'
                ? retained.session.crossBarrier(retained.pause.continuationId)
                : retained.session.advance(retained.pause.continuationId, mode);
            const task = advance
                .then(async (result) => {await applyAdvanceResult(execution, result, retained);})
                .catch((error: unknown) => {
                    const message = error instanceof Error ? error.message : String(error);
                    fail(execution, 'RUN_RESUME_FAILED', message);
                });
            execution.task = task;
            void task;
        });
    };

    const pauseExecution: NonNullable<RunExecutionPort['pause']> = (run) => {
        const execution = executions.get(run.runId);
        if (!execution) {throw new Error(`run execution not found: ${run.runId}`);}
        if (execution.phase !== 'running') {throw new Error(`run is not running (${execution.phase})`);}
        execution.pauseRequested = true;
        if (execution.session) {
            execution.pauseRequested = false;
            execution.session.requestPause();
        }
    };

    const stopExecution: NonNullable<RunExecutionPort['stop']> = async (run) => {
        const execution = executions.get(run.runId);
        if (!execution) {throw new Error(`run execution not found: ${run.runId}`);}
        execution.stopRequested = true;
        execution.pauseRequested = false;
        if (execution.phase === 'paused' && execution.paused) {
            const retained = execution.paused;
            const result = await retained.session.advance(retained.pause.continuationId, 'abort');
            await applyAdvanceResult(execution, result, retained);
            return;
        }
        execution.session?.requestAbort();
        await execution.task;
    };

    const executionPort: RunExecutionPort = {
        start: (run) => {
            const execution = executions.get(run.runId);
            if (execution?.phase !== 'prepared') {
                throw new Error(`run execution is not prepared: ${run.runId}`);
            }
            launchInitial(execution);
        },
        ...(options.executor.executeObserved ? {pause: pauseExecution, stop: stopExecution} : {}),
        resume: (run) => {
            const execution = executions.get(run.runId);
            if (!execution) {throw new Error(`run execution not found: ${run.runId}`);}
            scheduleAdvance(execution, 'continue');
        },
        stepInto: (run) => {
            const execution = executions.get(run.runId);
            if (!execution) {throw new Error(`run execution not found: ${run.runId}`);}
            scheduleAdvance(execution, 'step');
        },
        stepOver: (run) => {
            const execution = executions.get(run.runId);
            if (!execution) {throw new Error(`run execution not found: ${run.runId}`);}
            scheduleAdvance(execution, 'step-over');
        },
        stepOut: (run) => {
            const execution = executions.get(run.runId);
            if (!execution) {throw new Error(`run execution not found: ${run.runId}`);}
            scheduleAdvance(execution, 'step-out');
        },
    };
    const coordinatorFactory = options.coordinatorFactory
        ?? ((execution: RunExecutionPort) => createAutomationRunCoordinator({execution, now, storage: eventStorage}));
    const coordinator = coordinatorFactory(executionPort);

    const executionFromLaunch = (spec: FrozenRunLaunchSpec): RuntimeExecution => ({
        runId: spec.runId,
        automationName: spec.automationName,
        automationRevision: spec.automationRevision,
        source: spec.source,
        input: structuredClone(spec.input),
        breakpoints: spec.breakpoints.map((breakpoint) => structuredClone(breakpoint)),
        phase: 'terminal',
        pauseRequested: false,
        stopRequested: false,
    });
    for (const runId of new Set([...eventStorage.list(), ...launchStorage.list()])) {
        knownRunIds.add(runId);
        const spec = launchStorage.load(runId);
        if (spec) {executions.set(runId, executionFromLaunch(spec));}
    }
    for (const run of coordinator.list()) {
        if (run.status === 'completed' || run.status === 'failed' || run.status === 'stopped') {continue;}
        coordinator.append({
            runId: run.runId,
            kind: 'run_failed',
            occurredAt: now(),
            automationRevision: run.automation.revision,
            failure: {
                kind: 'control',
                code: 'RUN_RUNTIME_INTERRUPTED',
                message: 'Run runtime was interrupted by backend restart',
            },
        });
        const execution = executions.get(run.runId);
        if (execution) {execution.phase = 'terminal';}
    }

    const reserveRunId = (): Readonly<{status: 'reserved'; runId: string}> | Readonly<{status: 'duplicate'; runId: string}> => {
        const runId = createRunId();
        if (knownRunIds.has(runId) || coordinator.read(runId)) {
            return {status: 'duplicate', runId};
        }
        knownRunIds.add(runId);
        return {status: 'reserved', runId};
    };

    const startPinned = async (runId: string, input: Readonly<{
        automationName: string;
        automationRevision: string;
        source: string;
        values: Readonly<Record<string, unknown>>;
        breakpoints?: readonly DslBreakpoint[];
    }>): Promise<StartSavedAutomationRunResult> => {
        const execution: RuntimeExecution = {
            runId,
            automationName: input.automationName,
            automationRevision: input.automationRevision,
            source: input.source,
            input: structuredClone(input.values),
            breakpoints: (input.breakpoints ?? []).map((breakpoint) => ({...breakpoint})),
            phase: 'prepared',
            pauseRequested: false,
            stopRequested: false,
        };
        launchStorage.save({
            schema: 'rpa.workbench.run-launch',
            version: 1,
            runId,
            automationName: execution.automationName,
            automationRevision: execution.automationRevision,
            source: execution.source,
            input: structuredClone(execution.input),
            breakpoints: execution.breakpoints.map((breakpoint) => structuredClone(breakpoint)),
        });
        executions.set(runId, execution);
        try {
            await coordinator.start({
                runId,
                automation: {
                    id: input.automationName,
                    name: input.automationName,
                    revision: input.automationRevision,
                },
                input: execution.input,
            });
        } catch (error) {
            executions.delete(runId);
            if (!coordinator.read(runId)) {
                knownRunIds.delete(runId);
                launchStorage.delete(runId);
            }
            throw error;
        }
        const run = coordinator.read(runId);
        if (!run) {throw new Error(`run coordinator did not retain started run: ${runId}`);}
        return {status: 'started', run: projectRun(run)!};
    };

    const restartCapability = (run: NonNullable<ReturnType<typeof coordinator.read>>) => {
        const execution = executions.get(run.runId);
        if (!execution) {return Object.freeze({supported: false, reason: 'frozen launch spec unavailable'});}
        const terminal = run.status === 'completed' || run.status === 'failed' || run.status === 'stopped';
        if (terminal || run.controls.stop.supported) {return Object.freeze({supported: true});}
        return Object.freeze({supported: false, reason: run.controls.stop.reason ?? 'current run cannot be stopped safely'});
    };

    const projectRun = (run: ReturnType<typeof coordinator.read>) => run === null ? null : Object.freeze({
        ...run,
        controls: Object.freeze({...run.controls, restart: restartCapability(run)}),
    });

    const projectControl = async (result: Promise<Awaited<ReturnType<typeof coordinator.pause>>>) => {
        const resolved = await result;
        return resolved.ok
            ? {ok: true as const, run: projectRun(resolved.run)!}
            : {ok: false as const, run: projectRun(resolved.run), reason: resolved.reason};
    };

    const start = async (
        request: Parameters<SavedAutomationRunService['start']>[0],
    ): Promise<StartSavedAutomationRunResult> => {
        const reserved = reserveRunId();
        if (reserved.status === 'duplicate') {return reserved;}
        const loaded = await options.loader.load(request.automationName);
        if (loaded.status === 'not_found') {
            knownRunIds.delete(reserved.runId);
            return {status: 'not_found', automationName: request.automationName};
        }
        if (request.expectedRevision !== undefined
            && request.expectedRevision !== loaded.program.artifactRevision) {
            knownRunIds.delete(reserved.runId);
            return {
                status: 'conflict',
                automationName: request.automationName,
                expectedRevision: request.expectedRevision,
                actualRevision: loaded.program.artifactRevision,
            };
        }
        return await startPinned(reserved.runId, {
            automationName: loaded.program.name,
            automationRevision: loaded.program.artifactRevision,
            source: loaded.program.source,
            values: request.input,
            breakpoints: request.breakpoints,
        });
    };

    const startFrozen: SavedAutomationRunService['startFrozen'] = async (request) => {
        const reserved = reserveRunId();
        if (reserved.status === 'duplicate') {return reserved;}
        const source = request.source;
        const automationRevision = `sha256:${crypto.createHash('sha256').update(source).digest('hex')}`;
        return await startPinned(reserved.runId, {
            automationName: request.automationName?.trim() || 'Untitled draft',
            automationRevision,
            source,
            values: request.input,
            breakpoints: request.breakpoints,
        });
    };

    const restart: SavedAutomationRunService['restart'] = async (runId): Promise<RestartAutomationRunResult> => {
        const original = coordinator.read(runId);
        if (!original) {return {ok: false, run: null, reason: 'run not found'};}
        const execution = executions.get(runId);
        if (!execution) {return {ok: false, run: projectRun(original), reason: 'frozen launch spec unavailable'};}
        let previous = original;
        const terminal = previous.status === 'completed' || previous.status === 'failed' || previous.status === 'stopped';
        if (!terminal) {
            const projected = projectRun(previous)!;
            if (!projected.controls.restart.supported) {
                return {ok: false, run: projected, reason: projected.controls.restart.reason};
            }
            const stopped = await coordinator.stop(runId, 'restarted');
            if (!stopped.ok) {return {ok: false, run: projectRun(stopped.run), reason: stopped.reason};}
            previous = stopped.run;
        }
        const reserved = reserveRunId();
        if (reserved.status === 'duplicate') {
            return {ok: false, run: projectRun(previous), reason: `duplicate run id: ${reserved.runId}`};
        }
        const started = await startPinned(reserved.runId, {
            automationName: execution.automationName,
            automationRevision: execution.automationRevision,
            source: execution.source,
            values: execution.input,
            breakpoints: execution.breakpoints,
        });
        if (started.status !== 'started') {
            return {ok: false, run: projectRun(previous), reason: `restart failed: ${started.status}`};
        }
        return {ok: true, previousRun: projectRun(previous)!, run: projectRun(started.run)!};
    };

    return {
        start,
        startFrozen,
        get: (runId) => projectRun(coordinator.read(runId)),
        events: coordinator.events,
        list: () => Object.freeze(coordinator.list().map((run) => projectRun(run)!)),
        pause: (runId) => projectControl(coordinator.pause(runId)),
        resume: (runId) => projectControl(coordinator.resume(runId)),
        stepInto: (runId) => projectControl(coordinator.stepInto(runId)),
        stepOver: (runId) => projectControl(coordinator.stepOver(runId)),
        stepOut: (runId) => projectControl(coordinator.stepOut(runId)),
        restart,
        stop: (runId, reason) => projectControl(coordinator.stop(runId, reason)),
    };
};
