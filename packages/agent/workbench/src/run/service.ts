import crypto from 'node:crypto';
import type {
    AutomationRun,
    AutomationRunControls,
    FrozenRunProvenance,
    RunAutomationIdentity,
    RunEvent,
    RunEventInput,
    RunEventStore,
    RunExecutionPort,
    RunInteractionDecision,
} from './contracts';
import {applyRunEvent, createRunFromStarted, projectRunEvents, runSequence} from './reducer';
import type {RunEventStorage} from './storage';

const freeze = <T>(value: T): T => {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) {return value;}
    for (const child of Object.values(value as Record<string, unknown>)) {freeze(child);}
    return Object.freeze(value);
};

const control = (supported: boolean, reason?: string) => Object.freeze({
    supported,
    ...(reason ? {reason} : {}),
});

const controlsFor = (port: RunExecutionPort): AutomationRunControls => Object.freeze({
    pause: control(Boolean(port.pause), port.pause ? undefined : 'pause port unavailable'),
    resume: control(Boolean(port.resume), port.resume ? undefined : 'resume port unavailable'),
    stepInto: control(Boolean(port.stepInto), port.stepInto ? undefined : 'step-into port unavailable'),
    stepOver: control(Boolean(port.stepOver), port.stepOver ? undefined : 'step-over port unavailable'),
    stepOut: control(Boolean(port.stepOut), port.stepOut ? undefined : 'step-out port unavailable'),
    restart: control(false, 'restart is owned by the frozen Run service'),
    stop: control(Boolean(port.stop), port.stop ? undefined : 'stop port unavailable'),
});

export type CreateRunInput = Readonly<{
    runId?: string;
    automation: RunAutomationIdentity;
    input?: Readonly<Record<string, unknown>>;
    provenance?: FrozenRunProvenance;
    startedAt?: number;
}>;

export type RunControlResult =
    | Readonly<{ok: true; run: AutomationRun}>
    | Readonly<{ok: false; run: AutomationRun | null; reason: string}>;

export type AutomationRunCoordinator = RunEventStore & Readonly<{
    start: (input: CreateRunInput) => Promise<AutomationRun>;
    pause: (runId: string) => Promise<RunControlResult>;
    resume: (runId: string) => Promise<RunControlResult>;
    stepInto: (runId: string) => Promise<RunControlResult>;
    stepOver: (runId: string) => Promise<RunControlResult>;
    stepOut: (runId: string) => Promise<RunControlResult>;
    approve: (runId: string, interactionId: string, decidedBy: string) => Promise<RunControlResult>;
    deny: (runId: string, interactionId: string, decidedBy: string, reason?: string) => Promise<RunControlResult>;
    stop: (runId: string, reason?: string) => Promise<RunControlResult>;
}>;

export const createAutomationRunCoordinator = (options: Readonly<{execution?: RunExecutionPort; now?: () => number; storage?: RunEventStorage}> = {}): AutomationRunCoordinator => {
    const execution = options.execution ?? {};
    const now = options.now ?? Date.now;
    const eventLog = new Map<string, RunEvent[]>();
    const runs = new Map<string, AutomationRun>();
    for (const runId of options.storage?.list() ?? []) {
        const events = [...(options.storage?.load(runId) ?? [])];
        if (events.length === 0) {continue;}
        const run = projectRunEvents(events);
        eventLog.set(runId, events);
        runs.set(runId, run);
    }

    const read = (runId: string): AutomationRun | null => runs.get(runId) ?? null;
    const events = (runId: string): readonly RunEvent[] => Object.freeze([...(eventLog.get(runId) ?? [])]);
    const append = (input: RunEventInput): AutomationRun => {
        const existing = runs.get(input.runId);
        const sequence = input.sequence ?? (existing ? runSequence(existing) + 1 : 1);
        const event = freeze(structuredClone({...input, sequence})) as RunEvent;
        const next = existing
            ? applyRunEvent(existing, event)
            : event.kind === 'run_started'
                ? createRunFromStarted(event)
                : (() => {throw new Error(`run ${event.runId} has not started`);})();
        options.storage?.append(event);
        runs.set(input.runId, next);
        const log = eventLog.get(input.runId) ?? [];
        log.push(event);
        eventLog.set(input.runId, log);
        return next;
    };

    const start = async (input: CreateRunInput): Promise<AutomationRun> => {
        const runId = input.runId ?? crypto.randomUUID();
        if (runs.has(runId)) {throw new Error(`run already exists: ${runId}`);}
        const run = append({
            runId,
            kind: 'run_started',
            occurredAt: input.startedAt ?? now(),
            automation: input.automation,
            input: input.input ?? {},
            provenance: input.provenance,
            controls: controlsFor(execution),
        });
        try {
            await execution.start?.(run);
        } catch (error) {
            const failure = error instanceof Error ? error : new Error(String(error));
            return append({runId, kind: 'run_failed', occurredAt: now(), failure: {kind: 'control', code: 'RUN_START_FAILED', message: failure.message}});
        }
        return run;
    };

    const controlRun = async (
        runId: string,
        kind: 'pause' | 'resume' | 'stepInto' | 'stepOver' | 'stepOut' | 'stop',
        reason?: string,
    ): Promise<RunControlResult> => {
        const run = read(runId);
        if (!run) {return {ok: false, run: null, reason: 'run not found'};}
        if (run.status === 'completed' || run.status === 'failed' || run.status === 'stopped') {return {ok: false, run, reason: `run is terminal (${run.status})`};}
        const capability = run.controls[kind];
        if (!capability.supported) {return {ok: false, run, reason: capability.reason ?? `${kind} unsupported`};}
        try {
            await execution[kind]?.(run);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return {ok: false, run, reason: message};
        }
        if (kind === 'resume' || kind === 'stepInto' || kind === 'stepOver' || kind === 'stepOut') {
            return {ok: true, run: append({runId, kind: 'run_resumed', occurredAt: now()})};
        }
        if (kind === 'stop') {
            const settled = read(runId);
            if (settled && (settled.status === 'completed' || settled.status === 'failed' || settled.status === 'stopped')) {
                return {ok: true, run: settled};
            }
            return {ok: true, run: append({runId, kind: 'run_stopped', occurredAt: now(), reason})};
        }
        // Pausing is acknowledged by the debug adapter once it has a concrete
        // PausedDslExecution. Until then the coordinator must not claim paused.
        return {ok: true, run: read(runId)!};
    };

    const resolveInteraction = async (
        runId: string,
        interactionId: string,
        decision: RunInteractionDecision,
    ): Promise<RunControlResult> => {
        const run = read(runId);
        if (!run) {return {ok: false, run: null, reason: 'run not found'};}
        if (run.status !== 'waiting_for_user') {
            return {ok: false, run, reason: `run is not waiting for interaction (${run.status})`};
        }
        const interaction = run.hitl.pending;
        if (!interaction || interaction.interactionId !== interactionId) {
            return {ok: false, run, reason: 'interaction is no longer pending'};
        }
        if (interaction.kind !== 'approval') {
            return {ok: false, run, reason: `interaction ${interaction.kind} cannot be resolved as an approval`};
        }
        if (!execution.resolveInteraction) {
            return {ok: false, run, reason: 'interaction resolution port unavailable'};
        }

        // This append is deliberately outside the execution try/catch. Run
        // storage is storage-first: if the decision cannot be persisted, no
        // runtime authorization is attempted and crossBarrier is unreachable.
        append({runId, kind: 'interaction_resolved', occurredAt: now(), interactionId, decision});
        try {
            await execution.resolveInteraction(run, interaction, decision);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const current = read(runId);
            if (current && current.status !== 'completed' && current.status !== 'failed' && current.status !== 'stopped') {
                append({
                    runId,
                    kind: 'run_failed',
                    occurredAt: now(),
                    failure: {kind: 'control', code: 'RUN_INTERACTION_RESOLUTION_FAILED', message},
                });
            }
        }
        return {ok: true, run: read(runId)!};
    };

    return {
        append,
        read,
        events,
        list: () => Object.freeze([...runs.values()].sort((left, right) => right.startedAt - left.startedAt)),
        start,
        pause: (id) => controlRun(id, 'pause'),
        resume: (id) => controlRun(id, 'resume'),
        stepInto: (id) => controlRun(id, 'stepInto'),
        stepOver: (id) => controlRun(id, 'stepOver'),
        stepOut: (id) => controlRun(id, 'stepOut'),
        approve: (id, interactionId, decidedBy) => resolveInteraction(id, interactionId, {kind: 'approved', decidedBy}),
        deny: (id, interactionId, decidedBy, reason) => resolveInteraction(id, interactionId, {
            kind: 'denied',
            decidedBy,
            ...(reason === undefined ? {} : {reason}),
        }),
        stop: (id, reason) => controlRun(id, 'stop', reason),
    };
};

export {projectRunEvents};
