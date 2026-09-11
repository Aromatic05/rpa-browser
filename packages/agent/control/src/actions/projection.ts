import crypto from 'node:crypto';
import {ACTION_TYPES, isFailedAction, type Action} from '@rpa/shared/action';
import type {WorkspaceRegistry} from '../workspace/registry';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const stringField = (value: Record<string, unknown>, key: string): string | null =>
    typeof value[key] === 'string' ? value[key] : null;

const MUTATING_ACTIONS = new Set<string>([
    ACTION_TYPES.WORKSPACE_CREATE,
    ACTION_TYPES.WORKSPACE_SET_ACTIVE,
    ACTION_TYPES.TAB_SET_ACTIVE,
    ACTION_TYPES.TAB_CLOSED,
    ACTION_TYPES.TAB_REASSIGNED,
]);

const STATE_SYNC_ACTIONS = new Set<string>([
    ACTION_TYPES.WORKSPACE_CREATE,
    ACTION_TYPES.TAB_OPENED,
    ACTION_TYPES.TAB_REPORTED,
    ACTION_TYPES.TAB_CLOSE,
    ACTION_TYPES.TAB_CLOSED,
    ACTION_TYPES.TAB_REASSIGNED,
]);

export const createWorkspaceListAction = (registry: WorkspaceRegistry, reason: string): Action => ({
    v: 1,
    id: crypto.randomUUID(),
    type: ACTION_TYPES.WORKSPACE_LIST,
    payload: {
        reason,
        workspaces: registry.listWorkspaces().map((workspace) => ({
            workspaceName: workspace.name,
            activeTabName: workspace.tabs.getActiveTab()?.runtimeTabId ?? null,
            tabCount: workspace.tabs.listTabs().length,
            createdAt: workspace.createdAt,
            updatedAt: workspace.updatedAt,
        })),
        activeWorkspaceName: registry.getActiveWorkspace()?.name ?? null,
    },
    at: Date.now(),
});

export const createActionProjection = (registry: WorkspaceRegistry) => ({
    projectReply(action: Action, reply: Action): readonly Action[] {
        if (isFailedAction(reply)) {return [];}
        const projected: Action[] = [];
        const data = isRecord(reply.payload) ? reply.payload : null;
        const workspaceName = data ? stringField(data, 'workspaceName') : null;
        const tabName = data ? stringField(data, 'tabName') : null;

        if (MUTATING_ACTIONS.has(action.type)) {
            projected.push({
                v: 1,
                id: crypto.randomUUID(),
                type: ACTION_TYPES.WORKSPACE_CHANGED,
                payload: {workspaceName, tabName, sourceType: action.type},
                workspaceName: workspaceName ?? undefined,
                at: Date.now(),
            });
        }
        if (STATE_SYNC_ACTIONS.has(action.type)) {
            const syncWorkspaceName = workspaceName ?? action.workspaceName ?? null;
            projected.push({
                v: 1,
                id: crypto.randomUUID(),
                type: ACTION_TYPES.WORKSPACE_SYNC,
                payload: {reason: `report:${action.type}`, workspaceName: syncWorkspaceName, tabName},
                at: Date.now(),
            });
            projected.push(createWorkspaceListAction(registry, `report:${action.type}`));
        }
        return projected;
    },
    projectBroadcast(action: Action): readonly Action[] {
        if (action.type !== ACTION_TYPES.WORKSPACE_SYNC) {return [];}
        const payload = isRecord(action.payload) ? action.payload : null;
        const reason = payload && typeof payload.reason === 'string' ? payload.reason : 'sync';
        return [createWorkspaceListAction(registry, reason)];
    },
});
