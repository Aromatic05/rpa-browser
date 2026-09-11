import crypto from 'node:crypto';
import type {DslBreakpoint} from '@rpa/executor/debug';
import {createAutomationRunCoordinator, type AutomationRunCoordinator} from '../service';
import {createRunEventStorage} from '../storage';
import {createSavedAutomationExecutionRuntime, type RunExecutionSpec} from './execution';
import {createRunLaunchStorage} from './storage';
import type {
    CreateSavedAutomationRunServiceOptions,
    RestartAutomationRunResult,
    SavedAutomationRunService,
    StartSavedAutomationRunResult,
} from './contracts';

export const createSavedAutomationRunService = (
    options: CreateSavedAutomationRunServiceOptions,
): SavedAutomationRunService => {
    const now = options.now ?? Date.now;
    const createRunId = options.createRunId ?? crypto.randomUUID;
    const sourceHash = (source: string): `sha256:${string}` =>
        `sha256:${crypto.createHash('sha256').update(source).digest('hex')}`;
    const workspaceName = options.workspaceName ?? 'default';
    const eventStorage = options.eventStorage ?? createRunEventStorage({workspace: workspaceName, dataDir: options.dataDir});
    const launchStorage = options.launchStorage ?? createRunLaunchStorage({workspace: workspaceName, dataDir: options.dataDir});
    const runActivityIds = new Map<string, string>();
    const eventRunIds = new Set(eventStorage.list());
    for (const runId of launchStorage.list()) {
        // A frozen launch spec is written before run_started. After process
        // reconstruction, a launch record with no event history can only be a
        // crash orphan from that narrow interval; it has no Run to restore.
        if (!eventRunIds.has(runId)) {launchStorage.delete(runId);}
    }
    const knownRunIds = new Set<string>([...eventRunIds, ...launchStorage.list()]);

    let coordinator: AutomationRunCoordinator | undefined;
    const releaseRunActivity = (runId: string): void => {
        const activityId = runActivityIds.get(runId);
        if (!activityId || !options.activity) {return;}
        options.activity.release(activityId);
        runActivityIds.delete(runId);
    };
    const projectActivityEvent = (event: Parameters<AutomationRunCoordinator['append']>[0]): void => {
        if (!options.activity) {return;}
        const activityId = runActivityIds.get(event.runId);
        if (!activityId) {return;}
        if (event.kind === 'interaction_requested') {
            options.activity.update(activityId, {phase: 'waiting'});
        } else if (event.kind === 'interaction_resolved') {
            options.activity.update(activityId, {phase: event.decision.kind === 'approved' ? 'active' : 'stopping'});
        } else if (event.kind === 'run_stop_requested') {
            options.activity.update(activityId, {phase: 'stopping'});
        }
    };
    const executionRuntime = createSavedAutomationExecutionRuntime({
        executor: options.executor,
        ...(options.semanticAction ? {semanticAction: options.semanticAction} : {}),
        now,
        emit: (event) => {
            if (!coordinator) {throw new Error('run coordinator is unavailable');}
            coordinator.append(event);
            projectActivityEvent(event);
            if (event.kind === 'run_completed' || event.kind === 'run_failed' || event.kind === 'run_stopped') {
                releaseRunActivity(event.runId);
            }
        },
    });
    const coordinatorFactory = options.coordinatorFactory
        ?? ((execution) => createAutomationRunCoordinator({execution, now, storage: eventStorage}));
    coordinator = coordinatorFactory(executionRuntime.port);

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
    }

    const reserveRunId = (): Readonly<{status: 'reserved'; runId: string}> | Readonly<{status: 'duplicate'; runId: string}> => {
        const runId = createRunId();
        if (knownRunIds.has(runId) || coordinator.read(runId)) {return {status: 'duplicate', runId};}
        knownRunIds.add(runId);
        return {status: 'reserved', runId};
    };

    const restartCapability = (run: NonNullable<ReturnType<typeof coordinator.read>>) => {
        if (!launchStorage.load(run.runId)) {
            return Object.freeze({supported: false, reason: 'frozen launch spec unavailable'});
        }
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

    const startPinned = async (runId: string, input: Readonly<{
        automationName: string;
        automationRevision: string;
        source: string;
        values: Readonly<Record<string, unknown>>;
        breakpoints?: readonly DslBreakpoint[];
    }>): Promise<StartSavedAutomationRunResult> => {
        let preflight: Awaited<ReturnType<typeof options.executor.preflight>>;
        try {
            preflight = await options.executor.preflight({
                source: input.source,
                input: structuredClone(input.values),
            });
        } catch (error) {
            knownRunIds.delete(runId);
            throw error;
        }
        if (!preflight.executable) {
            knownRunIds.delete(runId);
            return {
                status: 'preflight_rejected',
                sourceHash: sourceHash(input.source),
                diagnostics: structuredClone([...preflight.diagnostics]),
            };
        }
        if (options.activity) {
            const acquired = options.activity.acquire({kind: 'run', ownerId: runId, phase: 'active'});
            if (!acquired.ok) {
                knownRunIds.delete(runId);
                return {status: 'activity_conflict', owner: acquired.current.kind};
            }
            runActivityIds.set(runId, acquired.activity.activityId);
        }
        const spec: RunExecutionSpec = {
            runId,
            automationName: input.automationName,
            automationRevision: input.automationRevision,
            source: input.source,
            input: structuredClone(input.values),
            breakpoints: (input.breakpoints ?? []).map((breakpoint) => structuredClone(breakpoint)),
        };
        launchStorage.save({
            schema: 'rpa.workbench.run-launch',
            version: 1,
            runId,
            automationName: spec.automationName,
            automationRevision: spec.automationRevision,
            source: spec.source,
            input: structuredClone(spec.input),
            breakpoints: spec.breakpoints.map((breakpoint) => structuredClone(breakpoint)),
        });
        executionRuntime.prepare(spec);
        try {
            await coordinator.start({
                runId,
                automation: {id: spec.automationName, name: spec.automationName, revision: spec.automationRevision},
                input: spec.input,
            });
        } catch (error) {
            releaseRunActivity(runId);
            executionRuntime.discard(runId);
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
        if (request.expectedRevision !== undefined && request.expectedRevision !== loaded.program.artifactRevision) {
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
        const actualSourceHash = sourceHash(request.source);
        if (request.sourceHash !== actualSourceHash) {
            return {
                status: 'source_conflict',
                expectedSourceHash: request.sourceHash,
                actualSourceHash,
            };
        }
        const reserved = reserveRunId();
        if (reserved.status === 'duplicate') {return reserved;}
        const automationRevision = actualSourceHash;
        return await startPinned(reserved.runId, {
            automationName: request.automationName?.trim() || 'Untitled draft',
            automationRevision,
            source: request.source,
            values: request.input,
            breakpoints: request.breakpoints,
        });
    };

    const restart: SavedAutomationRunService['restart'] = async (runId): Promise<RestartAutomationRunResult> => {
        const original = coordinator.read(runId);
        if (!original) {return {ok: false, run: null, reason: 'run not found'};}
        const launch = launchStorage.load(runId);
        if (!launch) {return {ok: false, run: projectRun(original), reason: 'frozen launch spec unavailable'};}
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
            automationName: launch.automationName,
            automationRevision: launch.automationRevision,
            source: launch.source,
            values: launch.input,
            breakpoints: launch.breakpoints,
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
        approve: (runId, interactionId, decidedBy) => projectControl(coordinator.approve(runId, interactionId, decidedBy)),
        deny: (runId, interactionId, decidedBy, reason) => projectControl(coordinator.deny(runId, interactionId, decidedBy, reason)),
        restart,
        stop: (runId, reason) => projectControl(coordinator.stop(runId, reason)),
    };
};
