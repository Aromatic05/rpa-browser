export {failedAction, isFailedAction, replyAction} from '../action/protocol.js';
export type {Action, ActionFailurePayload, TabName, WorkspaceName} from '../action/protocol.js';
export {
    ACTION_TYPES,
    REQUEST_ACTION_TYPES,
    classifyActionType,
    deriveFailedActionType,
    isDerivedEventActionType,
    isDispatchActionType,
    isReplyActionType,
    isRequestActionType,
} from '../action/types.js';
export type {ActionMessageKind, RequestActionType} from '../action/types.js';
export {classifyActionRoute, isControlAction, isEventAction, isReplyAction, isWorkspaceAction} from '../action/classify.js';
export type {ActionRouteKind} from '../action/classify.js';
export {parseActionEnvelope, validateActionEnvelope} from '../action/envelope.js';
export type {EnvelopeErr, EnvelopeOk} from '../action/envelope.js';
export {
    ActionError,
    ERROR_CODES,
    errorResult,
    mkActionDispatchFailed,
    mkRequestFailedReply,
    okResult,
    toFailedAction,
    unsupportedActionFailure,
} from '../action/result.js';
export type {ErrorCode, ErrorResult, Result, SuccessResult} from '../action/result.js';

export type {ActionTransportTap} from '../action/trace.js';
