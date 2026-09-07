/**
 * Cross-runtime Action protocol shared by Agent and Extension.
 * Action is the only wire-level business message; request/reply/event
 * correlation stays in the envelope instead of payload wrappers.
 */
export type WorkspaceName = string;
export type TabName = string;

export type Action<T extends string = string, P = unknown> = {
    v: 1;
    id: string;
    type: T;
    workspaceName?: WorkspaceName;
    payload?: P;
    at?: number;
    traceId?: string;
    replyTo?: string;
};

export type ActionFailurePayload = {
    code: string;
    message: string;
    details?: unknown;
};

export const replyAction = <P>(
    request: Pick<Action, 'id' | 'type' | 'workspaceName' | 'traceId'>,
    payload?: P,
    type = `${request.type}.result`,
): Action<string, P> => ({
    v: 1,
    id: crypto.randomUUID(),
    type,
    workspaceName: request.workspaceName,
    payload,
    at: Date.now(),
    traceId: request.traceId,
    replyTo: request.id,
});

export const failedAction = (
    request: Pick<Action, 'id' | 'type' | 'workspaceName' | 'traceId'>,
    code: string,
    message: string,
    details?: unknown,
    type = `${request.type}.failed`,
): Action<string, ActionFailurePayload> => ({
    v: 1,
    id: crypto.randomUUID(),
    type,
    workspaceName: request.workspaceName,
    payload: details === undefined ? {code, message} : {code, message, details},
    at: Date.now(),
    traceId: request.traceId,
    replyTo: request.id,
});

export const isFailedAction = (action: Action): boolean => action.type.endsWith('.failed');

