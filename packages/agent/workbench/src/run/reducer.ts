import type {
    AutomationRun,
    AutomationRunControls,
    RunEvent,
    RunLocation,
    RunLoopFrame,
    RunPause,
    RunProgramNode,
    RunProgramProjection,
} from './contracts';
import type {DslStatementLocation, DslExecutionFrameSnapshot, DslProgramEvent} from '@rpa/executor/debug';
import type {DslStmt} from '@rpa/script/syntax';
import {toRunLocation} from './projection';

const unsupportedControls: AutomationRunControls = Object.freeze({
    pause: Object.freeze({supported: false, reason: 'no execution control port configured'}),
    resume: Object.freeze({supported: false, reason: 'no execution control port configured'}),
    stepInto: Object.freeze({supported: false, reason: 'no execution control port configured'}),
    stepOver: Object.freeze({supported: false, reason: 'no execution control port configured'}),
    stepOut: Object.freeze({supported: false, reason: 'no execution control port configured'}),
    restart: Object.freeze({supported: false, reason: 'frozen launch spec unavailable'}),
    stop: Object.freeze({supported: false, reason: 'no execution control port configured'}),
});

const freeze = <T>(value: T): T => {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) {return value;}
    for (const child of Object.values(value as Record<string, unknown>)) {freeze(child);}
    return Object.freeze(value);
};

const clone = <T>(value: T): T => freeze(structuredClone(value));

const locationOf = (location: Pick<DslStatementLocation, 'programId' | 'path' | 'kind' | 'source' | 'callStack'>): RunLocation =>
    clone(toRunLocation(location));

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

const nodeId = (programId: string, path: string): string => `${programId}:${path || 'root'}`;

const nodeKind = (statement: DslStmt): RunProgramNode['kind'] => {
    switch (statement.kind) {
        case 'for': return 'loop';
        case 'if': return 'branch';
        case 'checkpoint': return 'procedure';
        case 'output': return 'output';
        case 'let':
        case 'ensure':
        case 'act':
        case 'resolve_act':
        case 'entity_act':
        case 'linked_entity_act':
        case 'form_act':
        case 'table_act':
            return 'statement';
    }
};

const nodeLabel = (statement: DslStmt): string => {
    switch (statement.kind) {
        case 'for': return `For each ${statement.item}`;
        case 'if': return 'Condition';
        case 'checkpoint': return `Procedure ${statement.id}`;
        case 'output': return `Output ${statement.name}`;
        case 'let': return `Set ${statement.name}`;
        case 'ensure': return 'Verify';
        case 'act':
        case 'resolve_act':
        case 'entity_act':
        case 'linked_entity_act':
        case 'form_act':
        case 'table_act':
            return statement.action;
    }
};

type MutableRunProgramNode = Omit<RunProgramNode, 'children'> & {children: string[]};

const programNodes = (event: DslProgramEvent): readonly RunProgramNode[] => {
    const root: MutableRunProgramNode = {
        id: nodeId(event.programId, ''),
        programId: event.programId,
        path: '',
        kind: 'sequence',
        label: event.programId === 'main' ? 'Program' : event.programId,
        children: [],
        lifecycle: 'pending',
    };
    const nodes: MutableRunProgramNode[] = [root];
    const visit = (statements: readonly DslStmt[], blockPath: string, parent: MutableRunProgramNode): void => {
        statements.forEach((statement, index) => {
            const path = `${blockPath}.${index}`;
            const id = nodeId(event.programId, path);
            const node: MutableRunProgramNode = {
                id,
                programId: event.programId,
                path,
                kind: nodeKind(statement),
                label: nodeLabel(statement),
                source: event.sourceMap[path],
                parentId: parent.id,
                children: [],
                lifecycle: 'pending',
            };
            nodes.push(node);
            parent.children.push(id);
            if (statement.kind === 'for') {
                visit(statement.body, `${path}.body`, node);
            }
            if (statement.kind === 'if') {
                visit(statement.then, `${path}.then`, node);
                visit(statement.else ?? [], `${path}.else`, node);
            }
        });
    };
    visit(event.program.body, 'body', root);
    return nodes.map((node) => Object.freeze({...node, children: Object.freeze([...node.children])}));
};

const observeProgram = (current: RunProgramProjection | undefined, event: DslProgramEvent): RunProgramProjection => {
    const incoming = programNodes(event);
    const existing = current?.nodes.filter((node) => node.programId !== event.programId) ?? [];
    return clone({programId: current?.programId ?? event.programId, source: current?.source ?? event.source, nodes: [...existing, ...incoming]});
};

const updateNode = (program: RunProgramProjection | undefined, location: Pick<DslStatementLocation, 'programId' | 'path'>, lifecycle: RunProgramNode['lifecycle']): RunProgramProjection | undefined => {
    if (!program) {return program;}
    const id = nodeId(location.programId, location.path);
    if (!program.nodes.some((node) => node.id === id)) {return program;}
    return clone({...program, nodes: program.nodes.map((node) => node.id === id ? {...node, lifecycle} : node)});
};

const currentNodeOf = (program: RunProgramProjection | undefined, location: Pick<DslStatementLocation, 'programId' | 'path'>): RunProgramNode | undefined =>
    program?.nodes.find((node) => node.id === nodeId(location.programId, location.path));

const settleSuccessfulProgram = (program: RunProgramProjection | undefined): RunProgramProjection | undefined =>
    program
        ? clone({...program, nodes: program.nodes.map((node) => node.lifecycle === 'pending' ? {...node, lifecycle: 'skipped' as const} : node)})
        : undefined;

const controlsForStatus = (
    controls: AutomationRunControls,
    status: AutomationRun['status'],
    pause?: RunPause,
): AutomationRunControls => {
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
        // Resume is a debugger control only. HITL is resolved through the
        // typed interaction path and can never borrow Resume as authorization.
        resume: gate(controls.resume, status === 'paused'),
        stepInto: gate(controls.stepInto, status === 'paused' && pause?.reason === 'statement'),
        stepOver: gate(controls.stepOver, status === 'paused' && pause?.reason === 'statement'),
        stepOut: gate(controls.stepOut, status === 'paused' && pause?.reason === 'statement'),
        restart: controls.restart,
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
        case 'program_observed':
            return freeze({...base, program: observeProgram(run.program, event.program)});
        case 'statement_started': {
            const loops = loopFrames(event.frames);
            const program = updateNode(run.program, event.location, 'running');
            return freeze({...base, status: 'running', controls: controlsForStatus(run.controls, 'running'), location: locationOf(event.location), callStack: [...event.location.callStack], loops, progress: progressOf(loops), program, currentNode: currentNodeOf(program, event.location)});
        }
        case 'statement_finished': {
            const program = updateNode(run.program, event.location, 'completed');
            return freeze({...base, location: locationOf(event.location), callStack: [...event.location.callStack], program, currentNode: currentNodeOf(program, event.location)});
        }
        case 'iteration_changed': {
            const loops = loopFrames(event.frames);
            return freeze({...base, location: locationOf(event.location), callStack: [...event.location.callStack], loops, progress: progressOf(loops), currentNode: currentNodeOf(run.program, event.location)});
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
            if (run.hitl.pending) {throw new Error(`run ${run.runId} already has a pending interaction`);}
            return freeze({...base, status: 'waiting_for_user', pause: undefined, controlRequest: undefined, controls: controlsForStatus(run.controls, 'waiting_for_user'), hitl: {...base.hitl, pending: clone(event.interaction)}});
        case 'interaction_resolved': {
            requireStatus(run, ['waiting_for_user'], event.kind);
            if (!run.hitl.pending || run.hitl.pending.interactionId !== event.interactionId) {
                throw new Error(`interaction ${event.interactionId} is not pending on run ${run.runId}`);
            }
            const status: AutomationRun['status'] = event.decision.kind === 'approved' ? 'running' : 'stopping';
            return freeze({...base, status, pause: undefined, controls: controlsForStatus(run.controls, status), hitl: {
                pending: undefined,
                resolved: [...base.hitl.resolved, Object.freeze({interactionId: event.interactionId, decision: clone(event.decision)})],
            }});
        }
        case 'recovery_started':
            return freeze({...base, recovery: {...base.recovery, active: Object.freeze({checkpointId: event.checkpointId, ...(event.name ? {name: event.name} : {})}), attempts: base.recovery.attempts + 1}});
        case 'recovery_finished':
            return freeze({...base, recovery: {...base.recovery, active: undefined, lastOutcome: event.outcome}});
        case 'run_pause_requested':
            requireStatus(run, ['running'], event.kind);
            return freeze({...base, controlRequest: {kind: 'pause', requestedAt: event.occurredAt}});
        case 'run_paused': {
            return freeze({...base, status: 'paused', pause: clone(event.pause), controlRequest: undefined, controls: controlsForStatus(run.controls, 'paused', event.pause), location: locationOf(event.pause.location), callStack: [...event.pause.location.callStack], ...(event.pause.failure ? {failure: clone(event.pause.failure)} : {})});
        }
        case 'run_resumed':
            requireStatus(run, ['paused'], event.kind);
            return freeze({...base, status: 'running', pause: undefined, controlRequest: undefined, controls: controlsForStatus(run.controls, 'running')});
        case 'run_stop_requested':
            requireStatus(run, ['running', 'paused', 'waiting_for_user'], event.kind);
            return freeze({...base, status: 'stopping', controlRequest: {kind: 'stop', requestedAt: event.occurredAt}, controls: controlsForStatus(run.controls, 'stopping')});
        case 'run_completed':
            requireStatus(run, ['running', 'paused', 'stopping'], event.kind);
            return freeze({...base, status: 'completed', controlRequest: undefined, controls: controlsForStatus(run.controls, 'completed'), output: clone(event.output), endedAt: event.occurredAt, program: settleSuccessfulProgram(run.program)});
        case 'run_failed':
            requireStatus(run, ['running', 'paused', 'waiting_for_user', 'stopping'], event.kind);
            {
                const program = event.failure.location ? updateNode(run.program, event.failure.location, 'failed') : run.program;
                return freeze({...base, status: 'failed', controlRequest: undefined, controls: controlsForStatus(run.controls, 'failed'), failure: clone(event.failure), endedAt: event.occurredAt,
                    program, currentNode: event.failure.location ? currentNodeOf(program, event.failure.location) : run.currentNode});
            }
        case 'run_stopped':
            requireStatus(run, ['running', 'paused', 'waiting_for_user', 'stopping'], event.kind);
            return freeze({...base, status: 'stopped', controlRequest: undefined, controls: controlsForStatus(run.controls, 'stopped'), endedAt: event.occurredAt, ...(event.reason ? {failure: {kind: 'control' as const, code: 'RUN_STOPPED', message: event.reason}} : {})});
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
