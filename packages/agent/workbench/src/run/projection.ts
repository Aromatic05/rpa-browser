import type {DslBeforeEffectEvent, DslBeforeStatementEvent, DslDebugPort, DslFailureEvent, DslAfterEffectEvent, PausedDslExecution} from '@rpa/executor/debug';
import type {RunEventInput, DslRunDebugPort, DslRunProjectionOptions, RunLocation, RunPause} from './contracts';

type RunPauseProjectionInput =
    | Pick<Extract<PausedDslExecution, {reason: 'statement'}>, 'continuationId' | 'reason' | 'location'>
    | Pick<Extract<PausedDslExecution, {reason: 'effect'}>, 'continuationId' | 'reason' | 'location' | 'effect'>
    | Pick<Extract<PausedDslExecution, {reason: 'barrier'}>, 'continuationId' | 'reason' | 'location' | 'effect'>
    | Pick<Extract<PausedDslExecution, {reason: 'failure'}>, 'continuationId' | 'reason' | 'location' | 'failure'>;

type RunLocationProjectionInput = Pick<
    DslBeforeStatementEvent['location'],
    'programId' | 'path' | 'kind' | 'source' | 'callStack'
>;

export const toRunLocation = (location: RunLocationProjectionInput): RunLocation => ({
    programId: location.programId,
    path: location.path,
    kind: location.kind,
    ...(location.source ? {source: location.source} : {}),
    callStack: [...location.callStack],
});

const verbFor = (stepName: string): string => {
    const verbs: Record<string, string> = {
        'browser.goto': 'navigate',
        'browser.go_back': 'go back',
        'browser.reload': 'reload',
        'browser.create_tab': 'open tab',
        'browser.switch_tab': 'switch tab',
        'browser.close_tab': 'close tab',
        'browser.click': 'click',
        'browser.fill': 'fill',
        'browser.type': 'type',
        'browser.select_option': 'select option',
        'browser.hover': 'hover',
        'browser.scroll': 'scroll',
        'browser.press_key': 'press key',
        'browser.drag_and_drop': 'drag and drop',
        'browser.mouse': 'interact with page',
        'browser.entity': 'interact with entity',
        'browser.assert': 'assert',
    };
    return verbs[stepName] ?? 'browser action';
};

const base = (options: DslRunProjectionOptions, kind: RunEventInput['kind'], extra: Record<string, unknown>): RunEventInput => ({
    runId: options.runId,
    kind,
    sequence: undefined,
    occurredAt: options.now?.() ?? Date.now(),
    ...extra,
} as RunEventInput);

const emitStatement = (options: DslRunProjectionOptions, event: DslBeforeStatementEvent): void => {
    options.emit(base(options, 'statement_started', {
        location: event.location,
        frames: event.frames,
    }));
};

export const toRunPause = (pause: RunPauseProjectionInput): RunPause => ({
    continuationId: pause.continuationId,
    reason: pause.reason,
    location: toRunLocation(pause.location),
    ...(pause.reason === 'effect' || pause.reason === 'barrier' ? {risk: pause.effect.semantics.reversibility} : {}),
    ...(pause.reason === 'failure' ? {failure: {kind: pause.failure.kind, code: pause.failure.code, message: pause.failure.message}} : {}),
});

const emitEffectStart = (options: DslRunProjectionOptions, event: DslBeforeEffectEvent): void => {
    const semantic = options.semanticAction?.(event.effect, event.location);
    options.emit(base(options, 'browser_action_started', {
        location: event.location,
        action: {
            id: event.effect.stepId,
            verb: semantic?.verb ?? verbFor(event.effect.stepName),
            risk: event.effect.semantics.reversibility,
            ...(semantic?.entity ? {entity: semantic.entity} : {}),
        },
    }));
};

export const createDslRunDebugPort = (options: DslRunProjectionOptions): DslRunDebugPort => {
    const port: DslDebugPort = {
        beforeStatement: async (event) => {
            emitStatement(options, event);
            return undefined;
        },
        afterStatement: async (event) => {
            options.emit(base(options, 'statement_finished', {location: event.location}));
        },
        beforeEffect: async (event) => {
            emitEffectStart(options, event);
            return undefined;
        },
        afterEffect: async (event: DslAfterEffectEvent) => {
            options.emit(base(options, 'browser_action_finished', {
                actionId: event.effect.stepId,
                status: event.outcome.status === 'succeeded' ? 'succeeded' : 'failed',
                location: event.location,
            }));
        },
        onFailure: async (event) => {
            options.emit(base(options, 'run_paused', {pause: toRunPause({
                continuationId: `failure:${event.location.programId}:${event.location.path}`,
                reason: 'failure',
                location: event.location,
                failure: event.failure,
            })}));
        },
        onProgram: async (event) => {
            options.emit(base(options, 'program_observed', {program: event}));
        },
    };
    return port;
};

export const projectDslDebugEvent = (
    options: DslRunProjectionOptions,
    event: DslBeforeStatementEvent | DslBeforeEffectEvent | DslFailureEvent,
): void => {
    if ('statement' in event) {emitStatement(options, event); return;}
    if ('effect' in event && 'scope' in event) {emitEffectStart(options, event); return;}
    options.emit(base(options, 'run_paused', {pause: toRunPause({
        continuationId: `failure:${(event).location.programId}:${(event).location.path}`,
        reason: 'failure',
        location: (event).location,
        failure: (event).failure,
    })}));
};
