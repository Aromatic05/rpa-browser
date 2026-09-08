import {ProductCommandError} from '../controller';

const WORKBENCH_PRODUCT_CODES: Readonly<Record<string, string>> = Object.freeze({
    ERR_NOT_FOUND: 'ERR_NOT_FOUND',
    ERR_CHAT_NOT_FOUND: 'ERR_NOT_FOUND',
    ERR_CHAT_TURN_NOT_FOUND: 'ERR_NOT_FOUND',
    ERR_CHAT_BRANCH_NOT_FOUND: 'ERR_NOT_FOUND',
    ERR_BUILD_PROPOSAL_NOT_FOUND: 'ERR_NOT_FOUND',
    ERR_CONFLICT: 'ERR_CONFLICT',
    ERR_CHAT_EXISTS: 'ERR_CONFLICT',
    ERR_BUILD_CONFLICT: 'ERR_CONFLICT',
    ERR_BAD_STATE: 'ERR_BAD_STATE',
    ERR_CHAT_ACTIVE: 'ERR_BAD_STATE',
    ERR_CHAT_BRANCH_ACTIVE: 'ERR_BAD_STATE',
    ERR_ACTIVITY_CONFLICT: 'ERR_ACTIVITY_CONFLICT',
    ERR_STALE: 'ERR_STALE',
    ERR_BAD_ARGS: 'ERR_BAD_ARGS',
    ERR_CHAT_BAD_ARGS: 'ERR_BAD_ARGS',
    ERR_BUILD_BAD_ARGS: 'ERR_BAD_ARGS',
});

const errorCode = (error: unknown): string | null =>
    error instanceof Error && typeof (error as Error & {code?: unknown}).code === 'string'
        ? (error as Error & {code: string}).code
        : null;

export const classifyWorkbenchProductError = (error: unknown): ProductCommandError | null => {
    if (error instanceof ProductCommandError) {return error;}
    const code = errorCode(error);
    if (!code) {return null;}
    const productCode = WORKBENCH_PRODUCT_CODES[code];
    if (!productCode) {return null;}
    return new ProductCommandError(productCode, error instanceof Error ? error.message : String(error));
};
