import crypto from 'node:crypto';
import type {AgentRunRequest, AgentRunResult} from '../execution/runtime/types';
import type {WorkspaceActivityAcquire} from '../agent/governance/reservation';
import {approvalBarrierProgramIndices} from './interactions';
import type {SessionStorage} from './storage';
import type {SessionId, SessionSnapshot, SessionState} from './types';

export type ContinuationRestoreResult =
    | Readonly<{ok: true; result: AgentRunResult}>
    | Readonly<{ok: false; error: SessionSnapshot['error']}>;

export type ContinuationRestorer = (
    request: AgentRunRequest,
    image: unknown,
) => Promise<ContinuationRestoreResult>;

export type SessionContinuationCoordinator = Readonly<{
    persistSettled: (
        sessionId: SessionId,
        state: Exclude<SessionState, 'running'>,
        result: AgentRunResult | null,
    ) => void;
    clear: (sessionId: SessionId) => void;
    ready: () => Promise<void>;
    readyCompleted: () => boolean;
}>;

export type CreateSessionContinuationCoordinatorOptions = Readonly<{
    storage?: SessionStorage;
    restorer?: ContinuationRestorer;
    log?: (...args: unknown[]) => void;
    listSessions: () => readonly SessionSnapshot[];
    deriveState: (result: AgentRunResult) => Exclude<SessionState, 'running'>;
    acquireTask: (sessionId: SessionId) => WorkspaceActivityAcquire;
    releaseTask: (sessionId: SessionId) => void;
    interruptSession: (sessionId: SessionId, error: SessionSnapshot['error']) => void;
    attachPausedResult: (sessionId: SessionId, result: AgentRunResult) => void;
    registerRun: (sessionId: SessionId, runId: string) => void;
    restoreApprovalInteractions: (sessionId: SessionId, runId: string, result: AgentRunResult) => void;
}>;

const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

const errorCode = (error: unknown): string => {
    if (error instanceof Error) {
        const code = (error as Error & {code?: unknown}).code;
        if (typeof code === 'string') {return code;}
    }
    return 'ERR_SESSION_FAILED';
};

const restoredRequest = (snapshot: SessionSnapshot): AgentRunRequest => ({
    prompt: snapshot.request.prompt,
    ...(snapshot.request.attachments?.length ? {attachments: structuredClone(snapshot.request.attachments)} : {}),
    provider: snapshot.request.provider,
    model: snapshot.request.model,
    ...(snapshot.request.conversationId === undefined ? {} : {conversationId: snapshot.request.conversationId}),
    ...(snapshot.request.conversationTurnId === undefined ? {} : {conversationTurnId: snapshot.request.conversationTurnId}),
    ...(snapshot.request.executionMode === undefined ? {} : {executionMode: snapshot.request.executionMode}),
    ...(snapshot.request.source === undefined ? {} : {source: snapshot.request.source}),
});

export const createSessionContinuationCoordinator = (
    options: CreateSessionContinuationCoordinatorOptions,
): SessionContinuationCoordinator => {
    const clear = (sessionId: SessionId): void => {
        options.storage?.deleteContinuation(sessionId);
    };

    const persistSettled = (
        sessionId: SessionId,
        state: Exclude<SessionState, 'running'>,
        result: AgentRunResult | null,
    ): void => {
        const storage = options.storage;
        if (!storage) {return;}
        storage.deleteContinuation(sessionId);
        const durableApproval = state === 'paused'
            && result !== null
            && result.requestedInteraction === undefined
            && approvalBarrierProgramIndices(result).length > 0;
        if (!durableApproval || !result.continuation?.exportImage) {return;}
        try {
            const image = result.continuation.exportImage();
            if (image !== undefined) {
                storage.saveContinuation(sessionId, JSON.parse(JSON.stringify(image)));
            }
        } catch (error) {
            options.log?.('agent continuation export failed', sessionId, {
                code: errorCode(error),
                message: errorMessage(error),
            });
        }
    };

    let readyPromise: Promise<void> | null = null;
    let completed = options.storage === undefined;

    const restoreAll = async (): Promise<void> => {
        const storage = options.storage;
        const restorer = options.restorer;
        if (!storage || !restorer) {return;}
        const paused = options.listSessions().filter((snapshot) => snapshot.state === 'paused');
        for (const snapshot of paused) {
            const image = storage.loadContinuation(snapshot.sessionId);
            if (image === null) {continue;}
            try {
                const restored = await restorer(restoredRequest(snapshot), image);
                if (!restored.ok) {
                    options.interruptSession(snapshot.sessionId, restored.error);
                    clear(snapshot.sessionId);
                    options.releaseTask(snapshot.sessionId);
                    continue;
                }
                const invalidRestoredResult = options.deriveState(restored.result) !== 'paused'
                    || restored.result.requestedInteraction !== undefined
                    || restored.result.continuation === undefined
                    || restored.result.control === undefined
                    || approvalBarrierProgramIndices(restored.result).length === 0;
                if (invalidRestoredResult) {
                    options.interruptSession(snapshot.sessionId, {
                        code: 'ERR_CONTINUATION_INVALID',
                        message: 'restorer did not return a resumable approval barrier',
                    });
                    clear(snapshot.sessionId);
                    options.releaseTask(snapshot.sessionId);
                    continue;
                }
                const acquired = options.acquireTask(snapshot.sessionId);
                if (!acquired.ok) {
                    options.interruptSession(snapshot.sessionId, {
                        code: 'ERR_ACTIVITY_CONFLICT',
                        message: 'paused continuation conflicts with another workspace activity',
                    });
                    clear(snapshot.sessionId);
                    options.releaseTask(snapshot.sessionId);
                    continue;
                }
                options.attachPausedResult(snapshot.sessionId, restored.result);
                const runId = crypto.randomUUID();
                options.registerRun(snapshot.sessionId, runId);
                options.restoreApprovalInteractions(snapshot.sessionId, runId, restored.result);
            } catch (error) {
                options.interruptSession(snapshot.sessionId, {
                    code: errorCode(error),
                    message: errorMessage(error),
                });
                clear(snapshot.sessionId);
                options.releaseTask(snapshot.sessionId);
            }
        }
    };

    const ready = (): Promise<void> => {
        readyPromise ??= restoreAll().then(() => {
            completed = true;
        });
        return readyPromise;
    };

    return Object.freeze({
        persistSettled,
        clear,
        ready,
        readyCompleted: () => completed,
    });
};
