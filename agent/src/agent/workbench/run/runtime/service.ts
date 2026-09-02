import crypto from 'node:crypto';
import type {AgentProgramExecutionStart} from '../../../execution/program/contracts';
import type {DslDebugAdvanceResult, PausedDslDebugExecution} from '../../../debug/execution/contracts';
import type {RunEventInput, RunExecutionPort, RunPause} from '../contracts';
import {createDslRunDebugPort} from '../projection';
import {createAutomationRunCoordinator} from '../service';
import type {
    CreateSavedAutomationRunServiceOptions,
    SavedAutomationRunService,
    StartSavedAutomationRunResult,
} from './contracts';

type RuntimePhase = 'prepared' | 'running' | 'paused' | 'terminal';

type RuntimeEventInput<T = RunEventInput> = T extends RunEventInput
    ? Omit<T, 'runId' | 'occurredAt'>
    : never;

type RuntimeExecution = {
    readonly runId: string;
    readonly automationRevision: string;
    readonly source: string;
    readonly input: Readonly<Record<string, unknown>>;
    phase: RuntimePhase;
    paused?: NonNullable<AgentProgramExecutionStart['debug']>;
    task?: Promise<void>;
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
                const program = {source: execution.source, input: structuredClone(execution.input)};
                return options.executor.executeObserved
                    ? await options.executor.executeObserved(program, projection)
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
                append(execution, {kind: 'run_completed', output: result.output});
                return;
            case 'failed':
                execution.paused = undefined;
                fail(execution, result.failure.code, result.failure.message);
                return;
            case 'aborted':
                execution.phase = 'terminal';
                execution.paused = undefined;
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

    const scheduleResume = (execution: RuntimeExecution): void => {
        const retained = execution.paused;
        if (execution.phase !== 'paused' || !retained) {
            throw new Error(`run is not retained at a resumable pause (${execution.phase})`);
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
            const advance = retained.pause.reason === 'barrier'
                ? retained.session.crossBarrier(retained.pause.continuationId)
                : retained.session.advance(retained.pause.continuationId, 'continue');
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

    const executionPort: RunExecutionPort = {
        start: (run) => {
            const execution = executions.get(run.runId);
            if (execution?.phase !== 'prepared') {
                throw new Error(`run execution is not prepared: ${run.runId}`);
            }
            launchInitial(execution);
        },
        resume: (run) => {
            const execution = executions.get(run.runId);
            if (!execution) {throw new Error(`run execution not found: ${run.runId}`);}
            scheduleResume(execution);
        },
    };
    const coordinatorFactory = options.coordinatorFactory
        ?? ((execution: RunExecutionPort) => createAutomationRunCoordinator({execution, now}));
    const coordinator = coordinatorFactory(executionPort);

    const start = async (
        request: Parameters<SavedAutomationRunService['start']>[0],
    ): Promise<StartSavedAutomationRunResult> => {
        const runId = createRunId();
        if (knownRunIds.has(runId) || coordinator.read(runId)) {
            return {status: 'duplicate', runId};
        }
        knownRunIds.add(runId);
        const loaded = await options.loader.load(request.automationName);
        if (loaded.status === 'not_found') {
            knownRunIds.delete(runId);
            return {status: 'not_found', automationName: request.automationName};
        }
        if (request.expectedRevision !== undefined
            && request.expectedRevision !== loaded.program.artifactRevision) {
            knownRunIds.delete(runId);
            return {
                status: 'conflict',
                automationName: request.automationName,
                expectedRevision: request.expectedRevision,
                actualRevision: loaded.program.artifactRevision,
            };
        }
        const execution: RuntimeExecution = {
            runId,
            automationRevision: loaded.program.artifactRevision,
            source: loaded.program.source,
            input: structuredClone(request.input),
            phase: 'prepared',
        };
        executions.set(runId, execution);
        try {
            await coordinator.start({
                runId,
                automation: {
                    id: loaded.program.name,
                    name: loaded.program.name,
                    revision: loaded.program.artifactRevision,
                },
                input: execution.input,
            });
        } catch (error) {
            executions.delete(runId);
            knownRunIds.delete(runId);
            throw error;
        }
        const run = coordinator.read(runId);
        if (!run) {throw new Error(`run coordinator did not retain started run: ${runId}`);}
        return {status: 'started', run};
    };

    return {
        start,
        get: coordinator.read,
        events: coordinator.events,
        pause: coordinator.pause,
        resume: coordinator.resume,
        stop: coordinator.stop,
    };
};
