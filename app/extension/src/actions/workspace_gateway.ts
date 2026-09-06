import type {Action} from '@rpa/shared/action';
import type {ActionClient} from '@rpa/shared/client';
import {mkRequestFailedReply} from '@rpa/shared/action';

export const dispatchWorkspaceAction = async (action: Action, client: ActionClient): Promise<Action> => {
    if (typeof action.workspaceName !== 'string' || !action.workspaceName) {
        return mkRequestFailedReply(action.type, action.id, 'ERR_BAD_ARGS', 'workspace action requires workspaceName');
    }
    return await client.sendAction(action);
};
