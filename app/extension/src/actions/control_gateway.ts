import type {Action} from '@rpa/shared/action';
import type {ActionClient} from '@rpa/shared/client';
import {mkRequestFailedReply} from '@rpa/shared/action';

export const dispatchControlAction = async (action: Action, client: ActionClient): Promise<Action> => {
    if (typeof action.workspaceName === 'string' && action.workspaceName) {
        return mkRequestFailedReply(action.type, action.id, 'ERR_BAD_ARGS', 'control action must not carry workspaceName');
    }
    return await client.sendAction(action);
};
