import {failedAction, type Action} from './protocol.js';
import {deriveFailedActionType} from './types.js';

export const ERROR_CODES = {
    ERR_TIMEOUT: 'ERR_TIMEOUT',
    ERR_NOT_FOUND: 'ERR_NOT_FOUND',
    ERR_STALE: 'ERR_STALE',
    ERR_UNSUPPORTED: 'ERR_UNSUPPORTED',
    ERR_NOT_IMPLEMENTED: 'ERR_NOT_IMPLEMENTED',
    ERR_ASSERTION_FAILED: 'ERR_ASSERTION_FAILED',
    ERR_DIALOG_BLOCKED: 'ERR_DIALOG_BLOCKED',
    ERR_POPUP_BLOCKED: 'ERR_POPUP_BLOCKED',
    ERR_INTERNAL: 'ERR_INTERNAL',
    ERR_BAD_ARGS: 'ERR_BAD_ARGS',
    ERR_BAD_STATE: 'ERR_BAD_STATE',
    ERR_CONFLICT: 'ERR_CONFLICT',
    ERR_RECORDING_EMPTY: 'ERR_RECORDING_EMPTY',
    ERR_RECORDING_NOT_FOUND: 'ERR_RECORDING_NOT_FOUND',
    ERR_WORKFLOW_BAD_ARGS: 'ERR_WORKFLOW_BAD_ARGS',
    ERR_WORKSPACE_SNAPSHOT_NOT_FOUND: 'ERR_WORKSPACE_SNAPSHOT_NOT_FOUND',
    ERR_PAGE_BINDING_TIMEOUT: 'ERR_PAGE_BINDING_TIMEOUT',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export class ActionError extends Error {
    code: ErrorCode;
    details?: unknown;

    constructor(code: ErrorCode, message: string, details?: unknown) {
        super(message);
        this.code = code;
        this.details = details;
    }
}

export const toFailedAction = (request: Action, error: unknown): Action => {
    if (error instanceof ActionError) {return failedAction(request, error.code, error.message, error.details);}
    if (error instanceof Error) {
        const coded = error as Error & {code?: unknown; diagnostics?: unknown};
        if (typeof coded.code === 'string') {
            return failedAction(request, coded.code, error.message, coded.diagnostics === undefined ? undefined : {diagnostics: coded.diagnostics});
        }
        if (error.name === 'TimeoutError') {return failedAction(request, ERROR_CODES.ERR_TIMEOUT, error.message);}
        return failedAction(request, ERROR_CODES.ERR_INTERNAL, error.message);
    }
    return failedAction(request, ERROR_CODES.ERR_INTERNAL, String(error));
};

export const unsupportedActionFailure = (request: Action): Action =>
    failedAction(request, ERROR_CODES.ERR_UNSUPPORTED, `unsupported action: ${request.type}`);

export const mkActionDispatchFailed = (replyTo: string | undefined, code: string, message: string): Action => ({
    v: 1,
    id: crypto.randomUUID(),
    type: 'action.dispatch.failed',
    replyTo,
    payload: {code, message},
    at: Date.now(),
});

export const mkRequestFailedReply = (
    requestType: string,
    requestId: string | undefined,
    code: string,
    message: string,
): Action => failedAction(
    {id: requestId ?? crypto.randomUUID(), type: requestType},
    code,
    message,
    undefined,
    deriveFailedActionType(requestType),
);

export type ErrorResult = {
    ok: false;
    requestId?: string;
    tabName?: string;
    error: {code: ErrorCode; message: string; details?: unknown};
};
export type SuccessResult<T = unknown> = {ok: true; requestId?: string; tabName?: string; data: T};
export type Result<T = unknown> = SuccessResult<T> | ErrorResult;

export const okResult = <T>(...args: [data: T] | [tabName: string, data: T, requestId?: string]): SuccessResult<T> => {
    if (args.length === 1) {return {ok: true, data: args[0]};}
    return {ok: true, tabName: args[0], data: args[1], requestId: args[2]};
};
export const errorResult = (
    ...args:
        | [code: ErrorCode, message: string, details?: unknown]
        | [tabName: string, code: ErrorCode, message: string, requestId?: string, details?: unknown]
): ErrorResult => {
    if (args.length <= 3) {
        const [code, message, details] = args as [ErrorCode, string, unknown?];
        return {ok: false, error: {code, message, details}};
    }
    const [tabName, code, message, requestId, details] = args as [string, ErrorCode, string, string?, unknown?];
    return {ok: false, tabName, requestId, error: {code, message, details}};
};
