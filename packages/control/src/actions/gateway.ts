import crypto from 'node:crypto';
import {
    ActionError,
    ERROR_CODES,
    replyAction,
    toFailedAction,
    unsupportedActionFailure,
    type Action,
} from '@rpa/shared/action';
import type {WorkspaceRegistry} from '../workspace/registry';
import {handleWorkspaceControlAction} from '../workspace/control';

export type ActionGatewayDeps = {
    registry: WorkspaceRegistry;
    emit?: (action: Action) => void;
};

export const routeControlAction = async (deps: ActionGatewayDeps, action: Action): Promise<Action> => {
    if (action.workspaceName) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'control gateway does not accept workspace action');}
    const result = await handleWorkspaceControlAction({action, registry: deps.registry});
    for (const event of result.events) {deps.emit?.(event);}
    return result.reply;
};

const requireWorkspaceName = (action: Action): string => {
    const workspaceName = action.workspaceName?.trim();
    if (!workspaceName) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'workspaceName is required');}
    return workspaceName;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export const routeWorkspaceAction = async (deps: ActionGatewayDeps, action: Action): Promise<Action> => {
    try {
        const workspaceName = requireWorkspaceName(action);
        const workspace = deps.registry.getWorkspace(workspaceName);
        if (!workspace) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, `workspace not found: ${workspaceName}`);}

        if (action.type === 'tab.open') {
            await workspace.executor.browser.start();
            const payload = isRecord(action.payload) ? action.payload : {};
            const requested = typeof payload.createId === 'string' ? payload.createId.trim() : '';
            const createId = requested || crypto.randomUUID();
            workspace.executor.browser.emit({...action, payload: {...payload, createId}});
            return replyAction(action, {workspaceName, createId, source: 'tab.open'});
        }
        if (action.type === 'tab.close') {
            const payload = isRecord(action.payload) ? action.payload : {};
            const tabName = typeof payload.tabName === 'string' ? payload.tabName.trim() : '';
            workspace.executor.browser.emit(action);
            return replyAction(action, {workspaceName, tabName, source: 'tab.close'});
        }

        const result = await workspace.router.handle(action, workspace);
        if (action.type === 'tab.setActive') {workspace.executor.browser.emit(action);}
        for (const event of result.events) {deps.emit?.(event);}
        return result.reply;
    } catch (error) {
        return toFailedAction(action, error);
    }
};

export const unsupportedWorkspaceAction = (action: Action): Action => unsupportedActionFailure(action);
