import type {Action} from './protocol.js';
import {classifyActionType} from './types.js';

export type ActionRouteKind = 'control' | 'workspace' | 'reply' | 'event' | 'invalid';

const hasActionWorkspaceName = (action: Action): boolean =>
    typeof action.workspaceName === 'string' && action.workspaceName.trim().length > 0;

const hasPayloadWorkspaceName = (action: Action): boolean => {
    const payload = action.payload;
    if (!payload || typeof payload !== 'object') {return false;}
    const workspaceName = (payload as Record<string, unknown>).workspaceName;
    return typeof workspaceName === 'string' && workspaceName.trim().length > 0;
};

export const isReplyAction = (action: Action): boolean => classifyActionType(action.type) === 'reply';
export const isEventAction = (action: Action): boolean => classifyActionType(action.type) === 'event';
export const isControlAction = (action: Action): boolean =>
    classifyActionType(action.type) === 'command' && !hasActionWorkspaceName(action);
export const isWorkspaceAction = (action: Action): boolean =>
    classifyActionType(action.type) === 'command' && hasActionWorkspaceName(action);

const CONTROL_COMMANDS = new Set([
    'workspace.list',
    'workspace.create',
    'workspace.setActive',
    'workspace.close',
    'workflow.list',
    'workflow.create',
    'workflow.open',
    'workflow.saveAs',
    'workflow.rename',
    'workflow.resetDefault',
    'log.ext',
]);
const WORKSPACE_PREFIXES = ['tab.', 'record.', 'play.', 'dsl.', 'checkpoint.', 'entity_rules.', 'task.run.', 'mcp.', 'agent.'];

export const classifyActionRoute = (action: Action): ActionRouteKind => {
    if (isReplyAction(action)) {return 'reply';}
    if (isEventAction(action)) {return 'event';}
    if (classifyActionType(action.type) !== 'command') {return 'invalid';}

    const actionWorkspace = hasActionWorkspaceName(action);
    if (actionWorkspace && hasPayloadWorkspaceName(action)) {return 'invalid';}
    if (CONTROL_COMMANDS.has(action.type)) {return 'control';}
    if (WORKSPACE_PREFIXES.some((prefix) => action.type.startsWith(prefix))) {return 'workspace';}
    return actionWorkspace ? 'workspace' : 'control';
};
