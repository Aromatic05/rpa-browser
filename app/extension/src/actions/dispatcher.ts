import type {Action} from '@rpa/shared/action';
import type {ActionClient} from '@rpa/shared/client';
import {validateActionEnvelope} from '@rpa/shared/action';
import {classifyActionRoute} from '@rpa/shared/action';
import { dispatchControlAction } from './control_gateway.js';
import { dispatchWorkspaceAction } from './workspace_gateway.js';
import {mkActionDispatchFailed, mkRequestFailedReply} from '@rpa/shared/action';

export const dispatchActionRequest = async (incoming: unknown, client: ActionClient): Promise<Action> => {
    const envelope = validateActionEnvelope(incoming);
    if (!envelope.ok) {
        const replyTo = typeof (incoming as { id?: unknown } | null | undefined)?.id === 'string'
            ? (incoming as { id: string }).id
            : undefined;
        return mkActionDispatchFailed(replyTo, envelope.code, envelope.message);
    }

    const action = envelope.action;
    const scope = classifyActionRoute(action);
    if (scope === 'control') {
        return await dispatchControlAction(action, client);
    }
    if (scope === 'workspace') {
        return await dispatchWorkspaceAction(action, client);
    }
    return mkRequestFailedReply(action.type, action.id, 'ERR_BAD_ARGS', `unsupported request action '${action.type}'`);
};
