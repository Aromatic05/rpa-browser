import crypto from 'node:crypto';
import {ActionError, ERROR_CODES, replyAction, type Action} from '@rpa/shared/action';
import {getLogger} from '@rpa/shared/logging';
import {
    assertWorkspaceReplaceable,
    stopWorkspace,
    workspaceSummary,
} from '@rpa/workspace/runtime';
import {
    copyWorkflowOnFs,
    createWorkflowOnFs,
    deleteWorkflowFromFs,
    listWorkflowNames,
    loadWorkflowFromFs,
    renameWorkflowAfterPreparationOnFs,
} from '@rpa/workflow/storage';
import type {WorkspaceRegistry} from './registry';

export type ControlActionResult = {reply: Action; events: Action[]};
export type WorkspaceControlInput = {action: Action; registry: WorkspaceRegistry};

const randomName = () => crypto.randomUUID();

const toWorkflowSummary = (workflowName: string) => {
    try {
        const workflow = loadWorkflowFromFs(workflowName);
        const entryDslName = workflow.entryDslName?.() ?? 'main';
        return {
            workflowName,
            entryDslName,
            runnable: workflow.get(entryDslName, {kind: 'dsl'})?.kind === 'dsl',
        };
    } catch {
        return {workflowName, entryDslName: null, runnable: false};
    }
};

export const handleWorkspaceControlAction = async ({action, registry}: WorkspaceControlInput): Promise<ControlActionResult> => {
    switch (action.type) {
        case 'workspace.list': {
            return {
                reply: replyAction(action, {
                    workspaces: registry.listWorkspaces().map(workspaceSummary),
                    activeWorkspaceName: registry.getActiveWorkspace()?.name ?? null,
                }),
                events: [],
            };
        }
        case 'workspace.create': {
            const payload = (action.payload ?? {}) as {workspaceName?: string};
            const workspaceName = (payload.workspaceName || '').trim() || randomName();
            const workspace = registry.createWorkspace(workspaceName, createWorkflowOnFs(workspaceName));
            return {reply: replyAction(action, {workspaceName: workspace.name, tabName: null}), events: []};
        }
        case 'workspace.setActive': {
            const payload = (action.payload ?? {}) as {workspaceName?: string};
            const targetName = (payload.workspaceName || '').trim();
            if (!targetName) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'workspaceName is required');}
            const target = registry.getWorkspace(targetName);
            if (!target) {throw new ActionError(ERROR_CODES.ERR_NOT_FOUND, `workspace not found: ${targetName}`);}
            registry.setActiveWorkspace(targetName);
            target.browser.emit(action);
            return {reply: replyAction(action, {workspaceName: targetName}), events: []};
        }
        case 'workspace.close': {
            const payload = (action.payload ?? {}) as {workspaceName?: string};
            const targetName = (payload.workspaceName || '').trim();
            if (!targetName) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'workspaceName is required');}
            const target = registry.getWorkspace(targetName);
            if (!target) {throw new ActionError(ERROR_CODES.ERR_NOT_FOUND, `workspace not found: ${targetName}`);}
            assertWorkspaceReplaceable(target, action.type);
            await stopWorkspace(target);
            registry.removeWorkspace(targetName);
            return {reply: replyAction(action, {workspaceName: targetName, closed: true}), events: []};
        }
        case 'workflow.list': {
            return {reply: replyAction(action, {workflows: listWorkflowNames().map(toWorkflowSummary)}), events: []};
        }
        case 'workflow.create': {
            const payload = (action.payload ?? {}) as {workflowName?: string};
            const workflowName = (payload.workflowName || '').trim();
            if (!workflowName) {throw new ActionError(ERROR_CODES.ERR_WORKFLOW_BAD_ARGS, 'workflowName is required');}
            const workspace = registry.createWorkspace(workflowName, createWorkflowOnFs(workflowName));
            return {reply: replyAction(action, {workflowName, workspaceName: workspace.name, created: true}), events: []};
        }
        case 'workflow.open': {
            const payload = (action.payload ?? {}) as {workflowName?: string};
            const workflowName = (payload.workflowName || '').trim();
            if (!workflowName) {throw new ActionError(ERROR_CODES.ERR_WORKFLOW_BAD_ARGS, 'workflowName is required');}
            const workspace = registry.createWorkspace(workflowName, loadWorkflowFromFs(workflowName));
            registry.setActiveWorkspace(workspace.name);
            const event: Action = {
                v: 1,
                id: crypto.randomUUID(),
                type: 'workspace.changed',
                workspaceName: workspace.name,
                payload: {workspaceName: workspace.name, activeWorkspaceName: workspace.name, sourceType: action.type},
                at: Date.now(),
                traceId: action.traceId,
            };
            return {
                reply: replyAction(action, {
                    workflowName,
                    workspaceName: workspace.name,
                    opened: true,
                    browserStarted: workspace.browser.status === 'running',
                }),
                events: [event],
            };
        }
        case 'workflow.rename': {
            const payload = (action.payload ?? {}) as {fromName?: string; toName?: string};
            const fromName = (payload.fromName || '').trim();
            const toName = (payload.toName || '').trim();
            if (!fromName || !toName) {throw new ActionError(ERROR_CODES.ERR_WORKFLOW_BAD_ARGS, 'fromName and toName are required');}
            const current = registry.getWorkspace(fromName);
            if (current) {assertWorkspaceReplaceable(current, action.type);}
            await renameWorkflowAfterPreparationOnFs(fromName, toName, async () => {
                if (current) {await stopWorkspace(current);}
            });
            const workspace = registry.renameWorkspace(fromName, toName, loadWorkflowFromFs(toName));
            return {reply: replyAction(action, {fromName, toName, workspaceName: workspace.name, renamed: true}), events: []};
        }
        case 'workflow.saveAs': {
            const payload = (action.payload ?? {}) as {sourceName?: string; targetName?: string};
            const sourceName = (payload.sourceName || '').trim();
            const targetName = (payload.targetName || '').trim();
            if (!sourceName || !targetName) {throw new ActionError(ERROR_CODES.ERR_WORKFLOW_BAD_ARGS, 'sourceName and targetName are required');}
            if (sourceName === targetName) {throw new ActionError(ERROR_CODES.ERR_WORKFLOW_BAD_ARGS, 'targetName must differ from sourceName');}
            const names = listWorkflowNames();
            if (!names.includes(sourceName)) {throw new ActionError(ERROR_CODES.ERR_NOT_FOUND, `workflow not found: ${sourceName}`);}
            if (names.includes(targetName)) {throw new ActionError(ERROR_CODES.ERR_WORKFLOW_BAD_ARGS, `workflow already exists: ${targetName}`);}
            copyWorkflowOnFs(sourceName, targetName);
            const target = registry.createWorkspace(targetName, loadWorkflowFromFs(targetName));
            registry.setActiveWorkspace(targetName);
            const event: Action = {
                v: 1,
                id: crypto.randomUUID(),
                type: 'workspace.changed',
                payload: {workspaceName: targetName, activeWorkspaceName: targetName},
                at: Date.now(),
                traceId: action.traceId,
            };
            return {reply: replyAction(action, {sourceName, targetName, workspaceName: target.name, savedAs: true}), events: [event]};
        }
        case 'workflow.resetDefault': {
            const current = registry.getWorkspace('default');
            if (current) {
                assertWorkspaceReplaceable(current, action.type);
                await stopWorkspace(current);
            }
            deleteWorkflowFromFs('default');
            registry.removeWorkspace('default');
            const workspace = registry.createWorkspace('default', createWorkflowOnFs('default'));
            registry.setActiveWorkspace('default');
            const event: Action = {
                v: 1,
                id: crypto.randomUUID(),
                type: 'workspace.changed',
                payload: {workspaceName: 'default', activeWorkspaceName: 'default'},
                at: Date.now(),
                traceId: action.traceId,
            };
            return {reply: replyAction(action, {workspace: workspaceSummary(workspace), activeWorkspaceName: 'default', reset: true}), events: [event]};
        }
        case 'log.ext': {
            const payload = (action.payload ?? {}) as {entries?: Array<{scope: string; level: string; ts: number; args: unknown[]}>};
            const entries = Array.isArray(payload.entries) ? payload.entries : [];
            const log = getLogger('ext');
            for (const entry of entries) {
                const level = entry.level === 'debug' || entry.level === 'warning' || entry.level === 'error'
                    ? entry.level
                    : 'info';
                log[level](`[ext:${entry.scope || '?'}]`, ...(Array.isArray(entry.args) ? entry.args : []));
            }
            return {reply: replyAction(action, {accepted: entries.length}), events: []};
        }
        default:
            throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, `unsupported action: ${action.type}`);
    }
};
