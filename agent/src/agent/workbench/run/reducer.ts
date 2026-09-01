import type {
    AutomationRun,
    AutomationRunControls,
    RunEvent,
    RunLocation,
    RunLoopFrame,
} from './contracts';
import type {DslStatementLocation, DslExecutionFrameSnapshot} from '../../../automation/dsl/debug/contracts';

const unsupportedControls: AutomationRunControls = Object.freeze({
    pause: Object.freeze({supported: false, reason: 'no execution control port configured'}),
    resume: Object.freeze({supported: false, reason: 'no execution control port configured'}),
    stop: Object.freeze({supported: false, reason: 'no execution control port configured'}),
});

const freeze = <T>(value: T): T => {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) {return value;}
    for (const child of Object.values(value as Record<string, unknown>)) {freeze(child);}
    return Object.freeze(value);
};

const clone = <T>(value: T): T => freeze(structuredClone(value));

const locationOf = (location: Pick<DslStatementLocation, 'programId' | 'path' | 'kind' | 'source' | 'callStack'>): RunLocation => clone({
    programId: location.programId,
    path: location.path,
    kind: location.kind,
    ...(location.source ? {source: location.source} : {}),
    callStack: [...location.callStack],
});

// Kept separate from location loops because only a `for` execution frame has a
// trustworthy denominator. A DSL location alone must never produce fake %.
const loopFrames = (frames: readonly DslExecutionFrameSnapshot[]): readonly RunLoopFrame[] =>
    frames.filter((frame): frame is Extract<typeof frame, {kind: 'for'}> => frame.kind === 'for')
        .map((frame) => ({
            path: frame.statementPath,
            item: frame.item,
            iteration: frame.iteration,
            ...(Array.isArray(frame.items) ? {total: frame.items.length} : {}),
        }));

const progressOf = (loops: readonly RunLoopFrame[]) => {
    const current = loops.at(-1);
    return current
        ? {completed: current.iteration + 1, ...(current.total === undefined ? {} : {total: current.total})}
        : undefined;
};

const controlsForStatus = (controls: AutomationRunControls, status: AutomationRun['status']): AutomationRunControls => {
    const gate = (capability: AutomationRunControls[keyof AutomationRunControls], enabled: boolean) => {
        // State gating is temporary. A capability that was disabled only by a
        // previous state transition must become available again when the Run
        // enters a state that supports it; a genuinely missing runtime port
        // keeps its specific unsupported reason.
        const runtimeSupported = capability.supported
            || capability.reason === 'not available in current run state';
        return runtimeSupported
            ? Object.freeze(enabled ? {supported: true} : {supported: false, reason: 'not available in current run state'})
            : capability;
    };
    return Object.freeze({
        pause: gate(controls.pause, status === 'running'),
        resume: gate(controls.resume, status === 'paused' || status === 'waiting_for_user'),
        stop: gate(controls.stop, !isTerminal(status) && status !== 'stopping'),
    });
};

const isTerminal = (status: AutomationRun['status']): boolean =>
    status === 'completed' || status === 'failed' || status === 'stopped';

const assertRevision = (run: AutomationRun, event: RunEvent): void => {
    if (event.automationRevision !== undefined && event.automationRevision !== run.automation.revision) {
        throw new Error(`run ${run.runId} is pinned to revision ${run.automation.revision}, got ${event.automationRevision}`);
    }
};

const requireStatus = (run: AutomationRun, allowed: readonly AutomationRun['status'][], event: RunEvent['kind']): void => {
    if (!allowed.includes(run.status)) {
        throw new Error(`${event} is not valid while run ${run.runId} is ${run.status}`);
    }
};

export const applyRunEvent = (run: AutomationRun, event: RunEvent): AutomationRun => {
    if (event.runId !== run.runId) {throw new Error(`run id mismatch: ${event.runId} vs ${run.runId}`);}
    assertRevision(run, event);
    if (event.sequence !== runSequence(run) + 1) {
        throw new Error(`run event sequence mismatch: expected ${runSequence(run) + 1}, got ${event.sequence}`);
    }
    if (isTerminal(run.status) && event.kind !== 'run_started') {
        throw new Error(`cannot apply ${event.kind} after terminal run ${run.runId}`);
    }
    const base = {...run, eventSequence: event.sequence};
    switch (event.kind) {
        case 'statement_started': {
            const loops = loopFrames(event.frames);
            return freeze({...base, status: 'running', controls: controlsForStatus(run.controls, 'running'), location: locationOf(event.location), callStack: [...event.location.callStack], loops, progress: progressOf(loops)});
        }
        case 'statement_finished':
            return freeze({...base, location: locationOf(event.location), callStack: [...event.location.callStack]});
        case 'iteration_changed': {
            const loops = loopFrames(event.frames);
            return freeze({...base, location: locationOf(event.location), callStack: [...event.location.callStack], loops, progress: progressOf(loops)});
        }
        case 'browser_action_started': {
            const location = locationOf(event.location);
            return freeze({...base, status: 'running', controls: controlsForStatus(run.controls, 'running'), location, callStack: [...location.callStack], action: {
                id: event.action.id,
                verb: event.action.verb ?? 'browser action',
                state: 'started',
                risk: event.action.risk,
                ...(event.action.entity ? {entity: clone(event.action.entity)} : {}),
                location,
            }, ...(event.action.entity ? {entity: clone(event.action.entity)} : {})});
        }
        case 'browser_action_finished':
            return freeze({...base, action: base.action?.id === event.actionId ? {...base.action, state: event.status} : base.action});
        case 'interaction_requested':
            requireStatus(run, ['running', 'paused'], event.kind);
            return freeze({...base, status: 'waiting_for_user', controls: controlsForStatus(run.controls, 'waiting_for_user'), hitl: {...base.hitl, pending: clone(event.interaction)}});
        case 'interaction_resolved': {
            requireStatus(run, ['waiting_for_user'], event.kind);
            const status: AutomationRun['status'] = 'running';
            return freeze({...base, status, controls: controlsForStatus(run.controls, status), hitl: {
                pending: base.hitl.pending?.interactionId === event.interactionId ? undefined : base.hitl.pending,
                resolved: [...base.hitl.resolved, Object.freeze({interactionId: event.interactionId, status: event.status})],
            }});
        }
        case 'recovery_started':
            return freeze({...base, recovery: {...base.recovery, active: Object.freeze({checkpointId: event.checkpointId, ...(event.name ? {name: event.name} : {})}), attempts: base.recovery.attempts + 1}});
        case 'recovery_finished':
            return freeze({...base, recovery: {...base.recovery, active: undefined, lastOutcome: event.outcome}});
        case 'run_paused': {
            return freeze({...base, status: 'paused', controls: controlsForStatus(run.controls, 'paused'), location: locationOf(event.pause.location), callStack: [...event.pause.location.callStack], ...(event.pause.failure ? {failure: clone(event.pause.failure)} : {})});
        }
        case 'run_resumed':
            requireStatus(run, ['paused', 'waiting_for_user'], event.kind);
            return freeze({...base, status: 'running', controls: controlsForStatus(run.controls, 'running')});
        case 'run_stop_requested':
            requireStatus(run, ['running', 'paused', 'waiting_for_user'], event.kind);
            return freeze({...base, status: 'stopping', controls: controlsForStatus(run.controls, 'stopping')});
        case 'run_completed':
            requireStatus(run, ['running', 'paused', 'waiting_for_user'], event.kind);
            return freeze({...base, status: 'completed', controls: controlsForStatus(run.controls, 'completed'), output: clone(event.output), endedAt: event.occurredAt});
        case 'run_failed':
            requireStatus(run, ['running', 'paused', 'waiting_for_user', 'stopping'], event.kind);
            return freeze({...base, status: 'failed', controls: controlsForStatus(run.controls, 'failed'), failure: clone(event.failure), endedAt: event.occurredAt});
        case 'run_stopped':
            requireStatus(run, ['running', 'paused', 'waiting_for_user', 'stopping'], event.kind);
            return freeze({...base, status: 'stopped', controls: controlsForStatus(run.controls, 'stopped'), endedAt: event.occurredAt, ...(event.reason ? {failure: {kind: 'control' as const, code: 'RUN_STOPPED', message: event.reason}} : {})});
        case 'run_started':
            throw new Error('run_started can only create a run');
    }
};

export const createRunFromStarted = (event: Extract<RunEvent, {kind: 'run_started'}>): AutomationRun => {
    if (event.sequence !== 1) {throw new Error('run_started must be sequence 1');}
    if (event.automationRevision !== undefined && event.automationRevision !== event.automation.revision) {
        throw new Error(`run start revision mismatch: automation=${event.automation.revision}, event=${event.automationRevision}`);
    }
    return freeze({
        runId: event.runId,
        automation: clone(event.automation),
        input: clone(event.input),
        status: 'running',
        startedAt: event.occurredAt,
        callStack: [],
        loops: [],
        hitl: {resolved: []},
        recovery: {attempts: 0},
        provenance: clone(event.provenance ?? {dependencies: []}),
        controls: controlsForStatus(clone(event.controls ?? unsupportedControls), 'running'),
        eventSequence: 1,
    });
};

export const runSequence = (run: AutomationRun): number => run.eventSequence;

export const projectRunEvents = (events: readonly RunEvent[]): AutomationRun => {
    if (events.length === 0 || events[0].kind !== 'run_started') {
        throw new Error('run event list must start with run_started');
    }
    const first = events[0];
    let run = createRunFromStarted(first);
    for (const event of events.slice(1)) {run = applyRunEvent(run, event);}
    return run;
};
