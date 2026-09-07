import {ActionError, ERROR_CODES, type Action} from '@rpa/shared/action';

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

export const requireWorkspaceName = (action: Action, type: string): string => {
    const workspaceName = (action.workspaceName || '').trim();
    if (!workspaceName) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, `workspaceName is required for ${type}`);
    }
    return workspaceName;
};
