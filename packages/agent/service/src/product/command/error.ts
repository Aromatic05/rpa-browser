import {ProductFaultError} from '@rpa/shared/product';
import {productError} from '../fault';

const WORKBENCH_PRODUCT_ERRORS: Readonly<Record<string, Readonly<{
    code: string;
    message: string;
    owner: 'product' | 'workspace' | 'chat' | 'program';
}>>> = Object.freeze({
    ERR_NOT_FOUND: {code: 'ERR_NOT_FOUND', message: 'The requested item is no longer available.', owner: 'product'},
    ERR_CHAT_NOT_FOUND: {code: 'ERR_NOT_FOUND', message: 'The Chat is no longer available.', owner: 'chat'},
    ERR_CHAT_TURN_NOT_FOUND: {code: 'ERR_NOT_FOUND', message: 'The Chat turn is no longer available.', owner: 'chat'},
    ERR_CHAT_BRANCH_NOT_FOUND: {code: 'ERR_NOT_FOUND', message: 'The Chat branch is no longer available.', owner: 'chat'},
    ERR_BUILD_PROPOSAL_NOT_FOUND: {code: 'ERR_NOT_FOUND', message: 'The Build proposal is no longer available.', owner: 'program'},
    ERR_CONFLICT: {code: 'ERR_CONFLICT', message: 'The item changed before this action could be applied.', owner: 'product'},
    ERR_CHAT_EXISTS: {code: 'ERR_CONFLICT', message: 'A Chat with that identity already exists.', owner: 'chat'},
    ERR_BUILD_CONFLICT: {code: 'ERR_CONFLICT', message: 'The Script changed before this Build could be applied.', owner: 'program'},
    ERR_BAD_STATE: {code: 'ERR_BAD_STATE', message: 'This action is not available in the current state.', owner: 'product'},
    ERR_CHAT_ACTIVE: {code: 'ERR_BAD_STATE', message: 'This Chat still has an active turn.', owner: 'chat'},
    ERR_CHAT_BRANCH_ACTIVE: {code: 'ERR_BAD_STATE', message: 'This Chat branch is currently active.', owner: 'chat'},
    ERR_ACTIVITY_CONFLICT: {code: 'ERR_ACTIVITY_CONFLICT', message: 'The workspace is already in use by another activity.', owner: 'workspace'},
    ERR_STALE: {code: 'ERR_STALE', message: 'This view is out of date. Refresh and try again.', owner: 'product'},
    ERR_BAD_ARGS: {code: 'ERR_BAD_ARGS', message: 'The requested action is not valid.', owner: 'product'},
    ERR_CHAT_BAD_ARGS: {code: 'ERR_BAD_ARGS', message: 'The Chat action is not valid.', owner: 'chat'},
    ERR_BUILD_BAD_ARGS: {code: 'ERR_BAD_ARGS', message: 'The Build action is not valid.', owner: 'program'},
});

const errorCode = (error: unknown): string | null =>
    error instanceof Error && typeof (error as Error & {code?: unknown}).code === 'string'
        ? (error as Error & {code: string}).code
        : null;

export const classifyWorkbenchProductError = (error: unknown): ProductFaultError | null => {
    if (error instanceof ProductFaultError) {return error;}
    const code = errorCode(error);
    if (!code) {return null;}
    const mapped = WORKBENCH_PRODUCT_ERRORS[code];
    if (!mapped) {return null;}
    return productError(mapped.code, mapped.message, mapped.owner);
};
