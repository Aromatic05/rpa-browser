import crypto from 'node:crypto';
import {DslDebugAbortError} from './errors';
import type {
    DslBreakpoint,
    DslBeforeEffectEvent,
    DslBeforeStatementEvent,
    DslDebugController,
    DslFailureEvent,
    PausedDslExecution,
} from './contracts';
import {compileDslBreakpoints, matchesDslBreakpoint} from './breakpoints';
import type {DslStmt} from '../../../program/dsl/ast/types';
import type {EffectReversibility} from '../../../program/effects/contracts';

export type CreateDslDebugControllerOptions = {
    initialMode?: 'continue' | 'step';
    breakpointPaths?: readonly string[];
    breakpoints?: readonly DslBreakpoint[];
    breakBeforeEffects?: boolean;
    breakOnFailure?: boolean;
    barrierOn?: readonly EffectReversibility[];
    barrierResumeMode?: 'continue' | 'step';
};

type ActivePause = {
    pause: PausedDslExecution;
    resume: (action: 'resume' | 'abort') => void;
    statementOverride?: DslStmt;
};

type StepPlan =
    | Readonly<{kind: 'into'}>
    | Readonly<{kind: 'over'; depth: number}>
    | Readonly<{kind: 'out'; depth: number}>;

export const createDslDebugController = (
    options: CreateDslDebugControllerOptions = {},
): DslDebugController => {
    const breakpointPaths = new Set(options.breakpointPaths ?? []);
    const breakpoints = compileDslBreakpoints(options.breakpoints ?? []);
    const barrierOn = new Set(options.barrierOn ?? []);
    const queued: PausedDslExecution[] = [];
    const waiters: Array<(pause: PausedDslExecution) => void> = [];
    let stepPlan: StepPlan | null = options.initialMode === 'step' ? {kind: 'into'} : null;
    let active: ActivePause | null = null;
    let pauseRequested = false;
    let abortRequested = false;

    const publish = (pause: PausedDslExecution): void => {
        const waiter = waiters.shift();
        if (waiter) {waiter(pause); return;}
        queued.push(pause);
    };

    const release = (
        continuationId: string,
        nextMode: 'continue' | 'step',
        allowBarrier = false,
    ): void => {
        if (active?.pause.continuationId !== continuationId) {
            throw new Error(`DSL continuation is not paused: ${continuationId}`);
        }
        if (active.pause.reason === 'barrier' && !allowBarrier) {
            throw new Error(`DSL continuation is paused at a commit barrier: ${continuationId}`);
        }
        stepPlan = nextMode === 'step' ? {kind: 'into'} : null;
        active.resume('resume');
    };

    const statementDepth = (pause: PausedDslExecution): number =>
        pause.reason === 'statement' ? pause.frames.length : pause.location.callStack.length;

    const releaseStepPlan = (
        continuationId: string,
        plan: (pause: PausedDslExecution) => StepPlan,
    ): void => {
        if (active?.pause.continuationId !== continuationId) {
            throw new Error(`DSL continuation is not paused: ${continuationId}`);
        }
        if (active.pause.reason === 'barrier') {
            throw new Error(`DSL continuation is paused at a commit barrier: ${continuationId}`);
        }
        stepPlan = plan(active.pause);
        active.resume('resume');
    };

    const shouldPauseForPlan = (event: DslBeforeStatementEvent): boolean => {
        if (!stepPlan) {return false;}
        if (stepPlan.kind === 'into') {return true;}
        if (stepPlan.kind === 'over') {return event.frames.length <= stepPlan.depth;}
        return event.frames.length < stepPlan.depth;
    };

    const abortAtBoundary = (): void => {
        if (!abortRequested) {return;}
        abortRequested = false;
        throw new DslDebugAbortError('live-control');
    };

    const pause = async (value: PausedDslExecution): Promise<ActivePause> => {
        if (active) {throw new Error('DSL debugger already has an active continuation');}
        let paused!: ActivePause;
        const action = await new Promise<'resume' | 'abort'>((resolve) => {
            paused = {pause: value, resume: resolve};
            active = paused;
            publish(value);
        });
        active = null;
        if (action === 'abort') {throw new DslDebugAbortError(value.continuationId);}
        return paused;
    };

    return {
        port: {
            beforeStatement: async (event: DslBeforeStatementEvent) => {
                abortAtBoundary();
                const requested = pauseRequested;
                const planned = shouldPauseForPlan(event);
                const breakpoint = breakpointPaths.has(event.location.path)
                    || breakpoints.some((candidate) => matchesDslBreakpoint(candidate, event));
                if (!requested && !planned && !breakpoint) {return undefined;}
                pauseRequested = false;
                stepPlan = null;
                const paused = await pause(Object.freeze({
                    continuationId: crypto.randomUUID(),
                    reason: 'statement',
                    location: event.location,
                    scope: event.scope,
                    statement: event.statement,
                    frames: event.frames,
                }));
                return paused.statementOverride
                    ? Object.freeze({statement: paused.statementOverride})
                    : undefined;
            },
            beforeEffect: async (event: DslBeforeEffectEvent) => {
                abortAtBoundary();
                const isBarrier = barrierOn.has(event.effect.semantics.reversibility);
                const requested = pauseRequested;
                if (!requested && !isBarrier && !options.breakBeforeEffects) {return undefined;}
                pauseRequested = false;
                await pause(Object.freeze({
                    continuationId: crypto.randomUUID(),
                    reason: isBarrier ? 'barrier' as const : 'effect' as const,
                    location: event.location,
                    scope: event.scope,
                    effect: event.effect,
                }));
                return undefined;
            },
            afterStatement: async () => {abortAtBoundary();},
            onFailure: async (event: DslFailureEvent) => {
                if (!options.breakOnFailure) {return;}
                await pause(Object.freeze({
                    continuationId: crypto.randomUUID(),
                    reason: 'failure',
                    location: event.location,
                    scope: event.scope,
                    failure: event.failure,
                }));
            },
        },
        waitForPause: async () => {
            const pause = queued.shift();
            if (pause) {return pause;}
            return await new Promise<PausedDslExecution>((resolve) => {waiters.push(resolve);});
        },
        continue: (continuationId) => {release(continuationId, 'continue');},
        step: (continuationId) => {release(continuationId, 'step');},
        stepOver: (continuationId) => {
            releaseStepPlan(continuationId, (current) => ({kind: 'over', depth: statementDepth(current)}));
        },
        stepOut: (continuationId) => {
            releaseStepPlan(continuationId, (current) => ({kind: 'out', depth: statementDepth(current)}));
        },
        requestPause: () => {
            if (!active) {pauseRequested = true;}
        },
        requestAbort: () => {
            pauseRequested = false;
            stepPlan = null;
            if (active) {
                active.resume('abort');
                return;
            }
            abortRequested = true;
        },
        patchStatement: (continuationId, statement) => {
            if (active?.pause.continuationId !== continuationId) {
                throw new Error(`DSL continuation is not paused: ${continuationId}`);
            }
            if (active.pause.reason !== 'statement') {
                throw new Error(`DSL continuation is not paused before a statement: ${continuationId}`);
            }
            active.statementOverride = structuredClone(statement);
            active.pause = Object.freeze({
                ...active.pause,
                location: Object.freeze({...active.pause.location, kind: statement.kind}),
                statement: structuredClone(statement),
            });
        },
        crossBarrier: (continuationId) => {
            release(continuationId, options.barrierResumeMode ?? 'step', true);
        },
        abort: (continuationId) => {
            if (active?.pause.continuationId !== continuationId) {
                throw new Error(`DSL continuation is not paused: ${continuationId}`);
            }
            active.resume('abort');
        },
    };
};
