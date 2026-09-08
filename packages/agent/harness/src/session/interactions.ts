import type {AgentControlInput, AgentRunResult} from '../execution/runtime/types';
import type {
    InteractionId,
    InteractionRecord,
    InteractionService,
    RunId,
} from '../agent/interaction/index';
import type {
    SessionId,
    SessionInteractionPolicy,
    SessionInteractionView,
    SessionSnapshot,
} from './types';

export type InteractionDecisionResult = Readonly<{
    interaction: InteractionRecord;
    session: SessionSnapshot;
}>;

export type SessionInteractionCoordinator = Readonly<{
    enrich: (snapshot: SessionSnapshot | null) => SessionSnapshot | null;
    hasPendingRun: (runId: RunId) => boolean;
    handlePausedResult: (sessionId: SessionId, runId: RunId, result: AgentRunResult) => void;
    restoreApprovalInteractions: (sessionId: SessionId, runId: RunId, result: AgentRunResult) => void;
    cancelPending: (sessionId: SessionId, cancelledBy: string) => void;
    deleteSession: (sessionId: SessionId) => number;
    list: (sessionId: SessionId) => InteractionRecord[] | null;
    get: (sessionId: SessionId, interactionId: InteractionId) => InteractionRecord | null;
    approve: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        approvedBy: string,
    ) => Promise<InteractionDecisionResult | null>;
    deny: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        deniedBy: string,
        reason: string,
        requestedAlternative?: string,
    ) => Promise<InteractionDecisionResult | null>;
    answer: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        answeredBy: string,
        value: unknown,
    ) => Promise<InteractionDecisionResult | null>;
    chooseRecovery: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        chosenBy: string,
        optionId: string,
    ) => Promise<InteractionDecisionResult | null>;
    beginGuidance: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        actor: string,
        mode: 'manual' | 'teach' | 'annotate',
    ) => InteractionDecisionResult | null;
    returnControl: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        actor: string,
        mode: 'manual' | 'teach' | 'annotate',
        savedReference?: string,
    ) => Promise<InteractionDecisionResult | null>;
    cancel: (
        sessionId: SessionId,
        interactionId: InteractionId,
        expectedRevision: number,
        cancelledBy: string,
    ) => InteractionDecisionResult | null;
    expireStale: (sessionId?: SessionId) => number;
    sweepOrphans: (readyCompleted: boolean) => number;
}>;

export type CreateSessionInteractionCoordinatorOptions = Readonly<{
    service: InteractionService;
    now: () => number;
    ttlMs: number;
    policy?: SessionInteractionPolicy;
    readSession: (sessionId: SessionId) => SessionSnapshot | null;
    listSessions: () => readonly SessionSnapshot[];
    readRunId: (sessionId: SessionId) => RunId | undefined;
    resumePaused: (sessionId: SessionId) => Promise<void>;
    controlPaused: (sessionId: SessionId, input: AgentControlInput) => Promise<void>;
    setHumanControl: (sessionId: SessionId, mode: 'manual' | 'teach' | 'annotate' | 'none') => void;
    terminateSession: (
        sessionId: SessionId,
        state: 'cancelled' | 'failed',
        error: Readonly<{code: string; message: string}>,
    ) => void;
}>;

const pausedProgramIndices = (result: AgentRunResult): number[] => {
    if (!result.programs) {return [];}
    const indices: number[] = [];
    for (let index = 0; index < result.programs.length; index += 1) {
        if (result.programs[index]?.status === 'paused') {indices.push(index);}
    }
    return indices;
};

const pendingProgramIndices = (records: ReadonlyArray<InteractionRecord>): Set<number> => {
    const indices = new Set<number>();
    for (const record of records) {
        if (record.status !== 'pending') {continue;}
        const index = record.internal?.programIndex;
        if (index !== undefined) {indices.add(index);}
    }
    return indices;
};

const approvalPayload = (result: AgentRunResult, index: number): InteractionRecord['payload'] => {
    const program = result.programs?.[index];
    const pause = program?.pause;
    const stepName = pause?.stepName;
    return {
        kind: 'approval',
        actionName: stepName ?? `effect ${index}`,
        summary: `program ${index} requests approval before executing${stepName ? ` '${stepName}'` : ' the next effect'}`,
        risk: pause?.risk ?? 'unknown',
    };
};

const isApprovalBarrier = (result: AgentRunResult, index: number): boolean => {
    const pause = result.programs?.[index]?.pause;
    return pause?.reason === 'barrier';
};

export const approvalBarrierProgramIndices = (result: AgentRunResult): number[] =>
    pausedProgramIndices(result).filter((index) => isApprovalBarrier(result, index));

const toView = (record: InteractionRecord): SessionInteractionView => ({
    id: record.id,
    kind: record.kind,
    status: record.status,
    revision: record.revision,
    deadlineAt: record.deadlineAt,
});

export const createSessionInteractionCoordinator = (
    options: CreateSessionInteractionCoordinatorOptions,
): SessionInteractionCoordinator => {
    const interactions = options.service;

    const enrich = (snapshot: SessionSnapshot | null): SessionSnapshot | null => {
        if (snapshot === null) {return null;}
        return Object.freeze({
            ...snapshot,
            interactions: interactions.listBySession(snapshot.sessionId).map(toView),
        });
    };

    const hasPendingRun = (runId: RunId): boolean =>
        interactions.listByRun(runId).some((record) => record.status === 'pending');

    const requestPauseInteractions = (sessionId: SessionId, runId: RunId, result: AgentRunResult): void => {
        const paused = approvalBarrierProgramIndices(result);
        if (paused.length === 0) {return;}
        const already = pendingProgramIndices(interactions.listByRun(runId));
        for (const index of paused) {
            if (already.has(index)) {continue;}
            const createdAt = options.now();
            interactions.request({
                runId,
                sessionId,
                kind: 'approval',
                payload: approvalPayload(result, index),
                deadlineAt: createdAt + options.ttlMs,
                createdAt,
                internal: {programIndex: index},
            });
        }
    };

    const requestControlInteraction = (
        sessionId: SessionId,
        runId: RunId,
        payload: InteractionRecord['payload'],
    ): void => {
        const createdAt = options.now();
        interactions.request({
            runId,
            sessionId,
            kind: payload.kind,
            payload,
            deadlineAt: createdAt + options.ttlMs,
            createdAt,
        });
    };

    const handlePausedResult = (sessionId: SessionId, runId: RunId, result: AgentRunResult): void => {
        if (result.pausedByUser) {return;}
        if (result.requestedInteraction) {
            if (options.policy === 'headless') {
                options.terminateSession(sessionId, 'cancelled', {
                    code: 'ERR_SESSION_INTERACTION_BLOCKED',
                    message: 'model-requested interaction is blocked by headless interaction policy',
                });
                return;
            }
            requestControlInteraction(sessionId, runId, result.requestedInteraction);
            return;
        }
        const approvals = approvalBarrierProgramIndices(result);
        if (approvals.length > 0 && options.policy === 'headless') {
            options.terminateSession(sessionId, 'cancelled', {
                code: 'ERR_SESSION_INTERACTION_BLOCKED',
                message: 'approval-required program effect is blocked by headless interaction policy',
            });
            return;
        }
        requestPauseInteractions(sessionId, runId, result);
    };

    const cancelPending = (sessionId: SessionId, cancelledBy: string): void => {
        for (const record of interactions.listBySession(sessionId)) {
            if (record.status === 'pending') {
                interactions.cancel(record.id, record.revision, cancelledBy);
            }
        }
    };

    const boundInteraction = (sessionId: SessionId, interactionId: InteractionId): InteractionRecord | null => {
        if (options.readSession(sessionId) === null) {return null;}
        const record = interactions.get(interactionId);
        return record?.sessionId === sessionId ? record : null;
    };

    const result = (record: InteractionRecord): InteractionDecisionResult => ({
        interaction: record,
        session: enrich(options.readSession(record.sessionId))!,
    });

    return Object.freeze({
        enrich,
        hasPendingRun,
        handlePausedResult,
        restoreApprovalInteractions: requestPauseInteractions,
        cancelPending,
        deleteSession: (sessionId) => interactions.deleteBySession(sessionId),
        list: (sessionId) => options.readSession(sessionId) === null
            ? null
            : [...interactions.listBySession(sessionId)],
        get: boundInteraction,
        approve: async (sessionId, interactionId, expectedRevision, approvedBy) => {
            const existing = boundInteraction(sessionId, interactionId);
            if (!existing) {return null;}
            const decided = interactions.approve(interactionId, expectedRevision, approvedBy);
            if (decided.revision !== existing.revision && decided.status === 'approved') {
                await options.resumePaused(sessionId);
            }
            return result(decided);
        },
        deny: async (sessionId, interactionId, expectedRevision, deniedBy, reason, requestedAlternative) => {
            const existing = boundInteraction(sessionId, interactionId);
            if (!existing) {return null;}
            const decided = interactions.deny(interactionId, expectedRevision, deniedBy, reason, requestedAlternative);
            if (decided.revision !== existing.revision && decided.status === 'denied') {
                const effectName = decided.payload.kind === 'approval' ? decided.payload.actionName : 'the denied effect';
                await options.controlPaused(sessionId, {
                    kind: 'deny',
                    effectName,
                    reason,
                    ...(requestedAlternative === undefined ? {} : {requestedAlternative}),
                });
            }
            return result(decided);
        },
        answer: async (sessionId, interactionId, expectedRevision, answeredBy, value) => {
            const existing = boundInteraction(sessionId, interactionId);
            if (!existing) {return null;}
            const decided = interactions.answer(interactionId, expectedRevision, answeredBy, value);
            if (decided.revision !== existing.revision && decided.status === 'answered') {
                const question = decided.payload.kind === 'clarification' ? decided.payload.question : '';
                await options.controlPaused(sessionId, {kind: 'clarification-answer', question, answer: value});
            }
            return result(decided);
        },
        chooseRecovery: async (sessionId, interactionId, expectedRevision, chosenBy, optionId) => {
            const existing = boundInteraction(sessionId, interactionId);
            if (!existing) {return null;}
            const decided = interactions.choose(interactionId, expectedRevision, chosenBy, optionId);
            if (decided.revision !== existing.revision && decided.status === 'resolved' && decided.decision?.kind === 'choose') {
                const label = decided.payload.kind === 'recovery_decision'
                    ? decided.payload.options.find((candidate) => candidate.id === optionId)?.label
                    : undefined;
                await options.controlPaused(sessionId, {
                    kind: 'recovery-choice',
                    optionId,
                    optionLabel: label ?? optionId,
                });
            }
            return result(decided);
        },
        beginGuidance: (sessionId, interactionId, expectedRevision, actor, mode) => {
            const existing = boundInteraction(sessionId, interactionId);
            if (!existing) {return null;}
            const decided = interactions.beginGuidance(interactionId, expectedRevision, actor, mode);
            if (decided.revision !== existing.revision && decided.status === 'pending' && decided.stage === 'active') {
                options.setHumanControl(sessionId, mode);
            }
            return result(decided);
        },
        returnControl: async (sessionId, interactionId, expectedRevision, actor, mode, savedReference) => {
            const existing = boundInteraction(sessionId, interactionId);
            if (!existing) {return null;}
            const decided = interactions.returnControl(interactionId, expectedRevision, actor, mode, savedReference);
            if (decided.revision !== existing.revision && decided.status === 'resolved') {
                options.setHumanControl(sessionId, 'none');
                await options.controlPaused(sessionId, {
                    kind: 'takeover-return',
                    ...(savedReference === undefined ? {} : {savedReference}),
                });
            }
            return result(decided);
        },
        cancel: (sessionId, interactionId, expectedRevision, cancelledBy) => {
            const existing = boundInteraction(sessionId, interactionId);
            if (!existing) {return null;}
            const decided = interactions.cancel(interactionId, expectedRevision, cancelledBy);
            if (decided.revision !== existing.revision && decided.status === 'cancelled' && existing.stage === 'active') {
                options.setHumanControl(sessionId, 'none');
            }
            return result(decided);
        },
        expireStale: (sessionId) => {
            const targets = sessionId !== undefined
                ? [sessionId]
                : options.listSessions()
                    .filter((snapshot) => snapshot.state === 'paused')
                    .map((snapshot) => snapshot.sessionId);
            let expired = 0;
            for (const target of targets) {
                if (options.readSession(target)?.state !== 'paused') {continue;}
                const runId = options.readRunId(target);
                if (runId === undefined) {continue;}
                for (const record of interactions.listByRun(runId)) {
                    if (record.status !== 'pending') {continue;}
                    if (options.now() <= record.deadlineAt) {continue;}
                    const decided = interactions.expire(record.id, record.revision);
                    if (decided.status === 'expired') {expired += 1;}
                }
            }
            return expired;
        },
        sweepOrphans: (readyCompleted) => {
            if (!readyCompleted) {return 0;}
            let swept = 0;
            for (const snapshot of options.listSessions()) {
                if (snapshot.state !== 'paused') {continue;}
                if (snapshot.result?.pausedByUser === true && snapshot.resumable) {continue;}
                const runId = options.readRunId(snapshot.sessionId);
                const pendingCount = runId === undefined
                    ? 0
                    : interactions.listByRun(runId).filter((record) => record.status === 'pending').length;
                if (pendingCount > 0) {continue;}
                options.terminateSession(snapshot.sessionId, 'failed', {
                    code: 'ERR_ORPHAN_PAUSE',
                    message: 'task paused without a resolvable interaction and cannot continue',
                });
                swept += 1;
            }
            return swept;
        },
    });
};
