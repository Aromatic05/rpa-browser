import crypto from 'node:crypto';
import type {
    AgentControlInput,
    AgentRunLiveControl,
    AgentRunRequest,
    AgentRunResult,
    AgentRunner,
} from '../execution/runtime/types';
import {buildAgentRunReport} from '../execution/report/builder';
import type {AgentRunReport} from '../execution/report/contracts';
import {
    createInteractionRepository,
    createInteractionService,
    type InteractionId,
    type InteractionRecord,
    type InteractionService,
    type RunId,
} from '../agent/interaction/index';
import {createSessionStore} from './store';
import type {
    SessionId,
    SessionInteractionPolicy,
    SessionReport,
    SessionSnapshot,
    SessionState,
} from './types';
import {isTerminalSessionState} from './types';
import type {SessionStorage} from './storage';
import type {SessionRetentionPolicy} from './store';
import {
    createSessionActivityRelay,
    type SessionActivityListener,
} from './activity';
import {
    createSessionInteractionCoordinator,
    type InteractionDecisionResult,
} from './interactions';
import {
    createSessionContinuationCoordinator,
    type ContinuationRestorer,
} from './continuation';
import {
    createWorkspaceActivityCoordinator,
    type WorkspaceActivityAcquire,
    type WorkspaceActivityCoordinator,
} from '@rpa/shared/activity';

export class SessionCancelledError extends Error {
    readonly code = 'ERR_SESSION_CANCELLED';
    readonly sessionId: SessionId;

    constructor(sessionId: SessionId) {
        super(`session ${sessionId} was cancelled`);
        this.sessionId = sessionId;
    }
}

export class ActivityConflictError extends Error {
    readonly code = 'ERR_ACTIVITY_CONFLICT';

    constructor(message = 'another workspace activity owns the workspace reservation') {
        super(message);
    }
}

const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

const errorCode = (error: unknown): string => {
    if (error instanceof Error) {
        const code = (error as Error & {code?: unknown}).code;
        if (typeof code === 'string') {return code;}
    }
    return 'ERR_SESSION_FAILED';
};

const deriveState = (result: AgentRunResult): Exclude<SessionState, 'running'> => {
    if (result.pausedByUser) {return 'paused';}
    if (result.requestedInteraction) {return 'paused';}
    if (result.governance?.pendingApproval) {return 'paused';}
    if (result.governance?.stopReason) {return 'failed';}
    if (result.terminalError) {return 'failed';}
    const programs = result.programs ?? [];
    const latestProgram = programs.at(-1);
    if (latestProgram?.status === 'paused') {return 'paused';}
    if (
        latestProgram?.status === 'failed'
        || latestProgram?.status === 'aborted'
        || latestProgram?.status === 'invalid'
    ) {return 'failed';}
    return 'completed';
};

const failureFromResult = (result: AgentRunResult): SessionSnapshot['error'] => {
    const governanceReason = result.governance?.stopReason;
    if (governanceReason) {
        return {
            code: 'ERR_AGENT_GOVERNANCE_STOP',
            message: `agent stopped by governance: ${governanceReason}`,
        };
    }
    if (result.terminalError) {
        return {code: result.terminalError.code, message: result.terminalError.message};
    }
    const latestProgram = (result.programs ?? []).at(-1);
    if (latestProgram?.error) {
        return {code: latestProgram.error.code, message: latestProgram.error.message};
    }
    return null;
};

const abortable = <T>(promise: Promise<T>, signal: AbortSignal, onAbort: () => Error): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        if (signal.aborted) {
            promise.catch(() => {});
            reject(onAbort());
            return;
        }
        const abort = () => {
            promise.catch(() => {});
            reject(onAbort());
        };
        signal.addEventListener('abort', abort, {once: true});
        promise.then(
            (value) => {
                signal.removeEventListener('abort', abort);
                resolve(value);
            },
            reject,
        );
    });

export type SessionManager = {
    /** The canonical workspace Activity port consumed by this manager. */
    activity: WorkspaceActivityCoordinator;
    ready: () => Promise<void>;
    subscribeActivity: (listener: SessionActivityListener) => () => void;
    run: (request: AgentRunRequest) => Promise<AgentRunResult>;
    runTracked: (request: AgentRunRequest) => Promise<{sessionId: SessionId; result: AgentRunResult}>;
    start: (request: AgentRunRequest) => SessionSnapshot;
    pause: (sessionId: SessionId) => SessionSnapshot | null;
    resume: (sessionId: SessionId) => Promise<SessionSnapshot | null>;
    cancel: (sessionId: SessionId) => SessionSnapshot | null;
    /** Queue an in-flight user amendment through Pi AgentSession.steer(). */
    amend: (sessionId: SessionId, text: string) => Promise<boolean>;
    /** Queue a same-session follow-up through Pi AgentSession.followUp(). */
    followUp: (sessionId: SessionId, text: string) => Promise<boolean>;
    status: (sessionId: SessionId) => SessionSnapshot | null;
    list: () => SessionSnapshot[];
    report: (sessionId: SessionId) => SessionReport | null;
    prune: (policy: SessionRetentionPolicy) => number;
    listInteractions: (sessionId: SessionId) => InteractionRecord[] | null;
    getInteraction: (sessionId: SessionId, interactionId: InteractionId) => InteractionRecord | null;
    approveInteraction: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        approvedBy: string,
    ) => Promise<InteractionDecisionResult | null>;
    denyInteraction: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        deniedBy: string,
        reason: string,
        requestedAlternative?: string,
    ) => Promise<InteractionDecisionResult | null>;
    answerInteraction: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        answeredBy: string,
        value: unknown,
    ) => Promise<InteractionDecisionResult | null>;
    chooseRecoveryInteraction: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        chosenBy: string,
        optionId: string,
    ) => Promise<InteractionDecisionResult | null>;
    beginGuidanceInteraction: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        actor: string,
        mode: 'manual' | 'teach' | 'annotate',
    ) => InteractionDecisionResult | null;
    returnControlInteraction: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        actor: string,
        mode: 'manual' | 'teach' | 'annotate',
        savedReference?: string,
    ) => Promise<InteractionDecisionResult | null>;
    cancelInteraction: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        cancelledBy: string,
    ) => InteractionDecisionResult | null;
    expireStale: (sessionId?: SessionId) => number;
    sweepOrphans: () => number;
};

export type SessionManagerOptions = {
    runner: AgentRunner;
    storage?: SessionStorage;
    log?: (...args: unknown[]) => void;
    interactions?: InteractionService;
    interactionPolicy?: SessionInteractionPolicy;
    interactionTtlMs?: number;
    now?: () => number;
    /** Workspace-scoped Browser activity owner. Production composition injects
     * the Workspace aggregate's one canonical coordinator. The fallback exists
     * only for isolated SessionManager tests/embedded compositions. */
    activity?: WorkspaceActivityCoordinator;
    continuationRestorer?: ContinuationRestorer;
};

export const createSessionManager = (options: SessionManagerOptions): SessionManager => {
    const store = createSessionStore({storage: options.storage});
    const controllers = new Map<SessionId, AbortController>();
    const liveControls = new Map<SessionId, AgentRunLiveControl>();
    const pauseRequests = new Set<SessionId>();
    const now = options.now ?? Date.now;
    const ttlMs = options.interactionTtlMs ?? 15 * 60 * 1000;
    const interactions = options.interactions
        ?? createInteractionService({repository: createInteractionRepository(), now});
    const runIds = new Map<SessionId, RunId>();
    const workspaceActivity = options.activity ?? createWorkspaceActivityCoordinator({workspaceId: 'session-manager'});
    const taskActivityIds = new Map<SessionId, string>();
    const activity = createSessionActivityRelay({log: options.log});
    const releaseTask = (sessionId: SessionId): void => {
        const activityId = taskActivityIds.get(sessionId);
        if (!activityId) {return;}
        workspaceActivity.release(activityId);
        taskActivityIds.delete(sessionId);
    };

    const acquireTask = (sessionId: SessionId): WorkspaceActivityAcquire => {
        const acquired = workspaceActivity.acquire({kind: 'agent', ownerId: sessionId, phase: 'active'});
        if (acquired.ok) {taskActivityIds.set(sessionId, acquired.activity.activityId);}
        return acquired;
    };

    const interactionCoordinator = createSessionInteractionCoordinator({
        service: interactions,
        now,
        ttlMs,
        ...(options.interactionPolicy === undefined ? {} : {policy: options.interactionPolicy}),
        readSession: (sessionId) => store.get(sessionId),
        listSessions: () => store.list(),
        readRunId: (sessionId) => runIds.get(sessionId),
        resumePaused: async (sessionId) => {await resumePaused(sessionId);},
        controlPaused: async (sessionId, input) => {await controlPaused(sessionId, input);},
        setHumanControl: (sessionId, mode) => {
            const activityId = taskActivityIds.get(sessionId);
            if (!activityId) {return;}
            workspaceActivity.update(activityId, {
                humanControl: mode,
                phase: mode === 'none' ? 'active' : 'waiting',
            });
        },
        terminateSession: (sessionId, state, error) => {
            store.terminate(sessionId, {state, error});
            continuationCoordinator.clear(sessionId);
            releaseTask(sessionId);
        },
    });
    const enrich = interactionCoordinator.enrich;

    const continuationCoordinator = createSessionContinuationCoordinator({
        ...(options.storage === undefined ? {} : {storage: options.storage}),
        ...(options.continuationRestorer === undefined ? {} : {restorer: options.continuationRestorer}),
        ...(options.log === undefined ? {} : {log: options.log}),
        listSessions: () => store.list(),
        deriveState,
        acquireTask,
        releaseTask,
        interruptSession: (sessionId, error) => {
            store.terminate(sessionId, {state: 'interrupted', error});
        },
        attachPausedResult: (sessionId, result) => {store.attachPausedResult(sessionId, result);},
        registerRun: (sessionId, runId) => {runIds.set(sessionId, runId);},
        restoreApprovalInteractions: interactionCoordinator.restoreApprovalInteractions,
    });

    const settle = (
        sessionId: SessionId,
        state: Exclude<SessionState, 'running'>,
        result: AgentRunResult | null,
        error: SessionSnapshot['error'],
    ): void => {
        let report: AgentRunReport | undefined;
        if (result !== null) {
            try {
                report = buildAgentRunReport(result);
            } catch (reportError) {
                options.log?.('agent session report build failed', sessionId, reportError);
            }
        }
        const terminalError = error ?? (state === 'failed' && result !== null ? failureFromResult(result) : null);
        store.settle(sessionId, {state, result, error: terminalError, report});
        continuationCoordinator.persistSettled(sessionId, state, result);
        if (isTerminalSessionState(state)) {
            releaseTask(sessionId);
        }
        if (state !== 'paused' || result === null) {return;}
        const runId = runIds.get(sessionId);
        if (runId === undefined) {return;}
        interactionCoordinator.handlePausedResult(sessionId, runId, result);
    };

    const resumePaused = async (sessionId: SessionId): Promise<void> => {
        const snapshot = store.get(sessionId);
        if (snapshot?.state !== 'paused' || snapshot.result === null) {return;}
        const continuation = snapshot.result.continuation;
        const runId = runIds.get(sessionId);
        if (runId === undefined || continuation === undefined) {return;}
        if (interactionCoordinator.hasPendingRun(runId)) {return;}
        if (!store.reopen(sessionId)) {return;}
        try {
            const result = await continuation.resume();
            const nextState = deriveState(result);
            settle(sessionId, nextState, result, null);
            if (nextState !== 'paused') {
                controllers.delete(sessionId);
                liveControls.delete(sessionId);
            }
        } catch (error) {
            settle(sessionId, 'failed', null, {code: errorCode(error), message: errorMessage(error)});
            controllers.delete(sessionId);
            liveControls.delete(sessionId);
        }
    };

    const resumeUserPaused = (sessionId: SessionId): SessionSnapshot | null => {
        const snapshot = store.get(sessionId);
        if (snapshot?.state !== 'paused' || snapshot.result?.pausedByUser !== true) {return enrich(snapshot);}
        const continuation = snapshot.result.continuation;
        if (!continuation || !store.reopen(sessionId)) {return enrich(store.get(sessionId));}
        void continuation.resume().then((result) => {
            const nextState = deriveState(result);
            settle(sessionId, nextState, result, null);
            if (nextState !== 'paused') {
                controllers.delete(sessionId);
                liveControls.delete(sessionId);
            }
        }).catch((error) => {
            settle(sessionId, 'failed', null, {code: errorCode(error), message: errorMessage(error)});
            controllers.delete(sessionId);
            liveControls.delete(sessionId);
        });
        return enrich(store.get(sessionId));
    };

    const controlPaused = async (sessionId: SessionId, input: AgentControlInput): Promise<void> => {
        const snapshot = store.get(sessionId);
        if (snapshot?.state !== 'paused' || snapshot.result === null) {return;}
        const control = snapshot.result.control;
        const runId = runIds.get(sessionId);
        if (runId === undefined || control === undefined) {return;}
        if (interactionCoordinator.hasPendingRun(runId)) {return;}
        if (!store.reopen(sessionId)) {return;}
        try {
            const result = await control.control(input);
            settle(sessionId, deriveState(result), result, null);
        } catch (error) {
            settle(sessionId, 'failed', null, {code: errorCode(error), message: errorMessage(error)});
        }
    };

    const execute = async (sessionId: SessionId, request: AgentRunRequest): Promise<AgentRunResult> => {
        runIds.set(sessionId, crypto.randomUUID());
        const controller = new AbortController();
        controllers.set(sessionId, controller);
        try {
            const result = await abortable(
                options.runner.run(request, {
                    signal: controller.signal,
                    pauseRequested: () => pauseRequests.has(sessionId),
                    onActivity: (event) => {activity.forward(sessionId, event);},
                    bindLiveControl: (control) => {
                        if (controllers.get(sessionId) === controller && store.get(sessionId)?.state === 'running') {
                            liveControls.set(sessionId, control);
                        }
                    },
                }),
                controller.signal,
                () => new SessionCancelledError(sessionId),
            );
            activity.flush(sessionId);
            const state = deriveState(result);
            settle(sessionId, state, result, null);
            return result;
        } catch (error) {
            activity.flush(sessionId);
            if (error instanceof SessionCancelledError) {
                settle(sessionId, 'cancelled', null, {code: error.code, message: error.message});
            } else {
                settle(sessionId, 'failed', null, {code: errorCode(error), message: errorMessage(error)});
            }
            throw error;
        } finally {
            const snapshot = store.get(sessionId);
            if (snapshot?.state !== 'paused') {
                controllers.delete(sessionId);
                liveControls.delete(sessionId);
                pauseRequests.delete(sessionId);
            }
        }
    };

    const runTracked = async (request: AgentRunRequest): Promise<{sessionId: SessionId; result: AgentRunResult}> => {
        const snapshot = store.create(request);
        const acquired = acquireTask(snapshot.sessionId);
        if (!acquired.ok) {
            store.discard(snapshot.sessionId);
            throw new ActivityConflictError('another workspace activity owns the reservation; the task was not started');
        }
        const result = await execute(snapshot.sessionId, request);
        return {sessionId: snapshot.sessionId, result};
    };

    return {
        activity: workspaceActivity,
        ready: continuationCoordinator.ready,
        subscribeActivity: activity.subscribe,
        run: async (request) => (await runTracked(request)).result,
        runTracked,
        start: (request) => {
            const snapshot = store.create(request);
            const acquired = acquireTask(snapshot.sessionId);
            if (!acquired.ok) {
                store.discard(snapshot.sessionId);
                throw new ActivityConflictError('another workspace activity owns the reservation; the task was not started');
            }
            void execute(snapshot.sessionId, request).catch((error) => {
                options.log?.('agent session detached run failed', snapshot.sessionId, error);
            });
            return snapshot;
        },
        pause: (sessionId) => {
            const snapshot = store.get(sessionId);
            if (!snapshot) {return null;}
            if (snapshot.state === 'running' && controllers.has(sessionId)) {
                pauseRequests.add(sessionId);
            }
            return enrich(store.get(sessionId));
        },
        resume: async (sessionId) => {
            const snapshot = store.get(sessionId);
            if (!snapshot) {return null;}
            if (snapshot.state !== 'paused' || snapshot.result?.pausedByUser !== true || !snapshot.resumable) {
                return enrich(snapshot);
            }
            pauseRequests.delete(sessionId);
            return resumeUserPaused(sessionId);
        },
        cancel: (sessionId) => {
            const existing = store.get(sessionId);
            if (!existing) {return null;}
            if (existing.state === 'paused') {
                controllers.get(sessionId)?.abort();
                controllers.delete(sessionId);
                liveControls.delete(sessionId);
                pauseRequests.delete(sessionId);
                interactionCoordinator.cancelPending(sessionId, 'session-cancel');
                store.terminate(sessionId, {
                    state: 'cancelled',
                    error: {code: 'ERR_SESSION_CANCELLED', message: `session ${sessionId} was cancelled`},
                });
                continuationCoordinator.clear(sessionId);
                releaseTask(sessionId);
                return enrich(store.get(sessionId));
            }
            const controller = controllers.get(sessionId);
            if (!controller) {
                return enrich(store.get(sessionId));
            }
            store.settle(sessionId, {
                state: 'cancelled',
                error: {code: 'ERR_SESSION_CANCELLED', message: `session ${sessionId} was cancelled`},
            });
            interactionCoordinator.cancelPending(sessionId, 'session-cancel');
            releaseTask(sessionId);
            pauseRequests.delete(sessionId);
            controller.abort();
            return enrich(store.get(sessionId));
        },
        amend: async (sessionId, text) => {
            const message = text.trim();
            const snapshot = store.get(sessionId);
            const live = liveControls.get(sessionId);
            if (!message || snapshot?.state !== 'running' || !live) {return false;}
            await live.steer(message);
            return true;
        },
        followUp: async (sessionId, text) => {
            const message = text.trim();
            const snapshot = store.get(sessionId);
            const live = liveControls.get(sessionId);
            if (!message || snapshot?.state !== 'running' || !live) {return false;}
            await live.followUp(message);
            return true;
        },
        status: (sessionId) => enrich(store.get(sessionId)),
        list: () => store.list().map((snapshot) => enrich(snapshot)!),
        report: (sessionId) => {
            const report = store.getReport(sessionId);
            return report === null ? null : {sessionId, report};
        },
        prune: (policy) => {
            const before = new Set(store.list().map((snapshot) => snapshot.sessionId));
            const removed = store.prune(policy);
            for (const sessionId of before) {
                if (!store.get(sessionId)) {
                    controllers.delete(sessionId);
                    runIds.delete(sessionId);
                    liveControls.delete(sessionId);
                    pauseRequests.delete(sessionId);
                    interactionCoordinator.deleteSession(sessionId);
                    continuationCoordinator.clear(sessionId);
                    releaseTask(sessionId);
                }
            }
            return removed;
        },
        listInteractions: interactionCoordinator.list,
        getInteraction: interactionCoordinator.get,
        approveInteraction: interactionCoordinator.approve,
        denyInteraction: interactionCoordinator.deny,
        answerInteraction: interactionCoordinator.answer,
        chooseRecoveryInteraction: interactionCoordinator.chooseRecovery,
        beginGuidanceInteraction: interactionCoordinator.beginGuidance,
        returnControlInteraction: interactionCoordinator.returnControl,
        cancelInteraction: interactionCoordinator.cancel,
        expireStale: interactionCoordinator.expireStale,
        sweepOrphans: () => interactionCoordinator.sweepOrphans(continuationCoordinator.readyCompleted()),
    };
};
