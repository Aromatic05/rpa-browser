import {
    assertWorkspaceReplaceable,
    type Workspace,
} from '@rpa/workspace/runtime';
import type {Workflow} from '@rpa/workspace/workflow';

export type WorkspaceFactory = (workspaceName: string, workflow: Workflow) => Workspace;

export type WorkspaceRegistry = {
    createWorkspace(workspaceName: string, workflow: Workflow): Workspace;
    hasWorkspace(workspaceName: string): boolean;
    getWorkspace(workspaceName: string): Workspace | null;
    listWorkspaces(): Workspace[];
    removeWorkspace(workspaceName: string): Workspace | null;
    renameWorkspace(fromName: string, toName: string, workflow: Workflow): Workspace;
    setActiveWorkspace(workspaceName: string): void;
    getActiveWorkspace(): Workspace | null;
    onChange(listener: () => void): () => void;
};

export const createWorkspaceRegistry = (createWorkspaceRuntime: WorkspaceFactory): WorkspaceRegistry => {
    const workspaces = new Map<string, Workspace>();
    const listeners = new Set<() => void>();
    let activeWorkspaceName: string | null = null;

    const notify = () => {
        for (const listener of listeners) {listener();}
    };

    const createWorkspace = (workspaceName: string, workflow: Workflow): Workspace => {
        if (workflow.name !== workspaceName) {
            throw new Error(`workspace/workflow name mismatch: workspace=${workspaceName} workflow=${workflow.name}`);
        }
        const existing = workspaces.get(workspaceName);
        if (existing) {return existing;}
        const workspace = createWorkspaceRuntime(workspaceName, workflow);
        if (workspace.name !== workspaceName || workspace.workflow.name !== workspaceName) {
            throw new Error(`workspace factory identity mismatch: requested=${workspaceName} actual=${workspace.name}/${workspace.workflow.name}`);
        }
        workspaces.set(workspaceName, workspace);
        if (activeWorkspaceName === null) {activeWorkspaceName = workspaceName;}
        notify();
        return workspace;
    };

    const registry: WorkspaceRegistry = {
        createWorkspace,
        hasWorkspace: (workspaceName) => workspaces.has(workspaceName),
        getWorkspace: (workspaceName) => workspaces.get(workspaceName) ?? null,
        listWorkspaces: () => [...workspaces.values()],
        removeWorkspace: (workspaceName) => {
            const workspace = workspaces.get(workspaceName) ?? null;
            if (!workspace) {return null;}
            assertWorkspaceReplaceable(workspace, 'workspace.remove');
            workspaces.delete(workspaceName);
            if (activeWorkspaceName === workspaceName) {
                activeWorkspaceName = workspaces.keys().next().value ?? null;
            }
            notify();
            return workspace;
        },
        renameWorkspace: (fromName, toName, workflow) => {
            if (workflow.name !== toName) {
                throw new Error(`workspace/workflow name mismatch after rename: workspace=${toName} workflow=${workflow.name}`);
            }
            const existing = workspaces.get(fromName);
            if (!existing) {return createWorkspace(toName, workflow);}
            if (workspaces.has(toName)) {throw new Error(`workspace already exists: ${toName}`);}
            assertWorkspaceReplaceable(existing, 'workspace.rename');
            const wasActive = activeWorkspaceName === fromName;
            workspaces.delete(fromName);
            const renamed = createWorkspaceRuntime(toName, workflow);
            workspaces.set(toName, renamed);
            if (wasActive) {activeWorkspaceName = toName;}
            notify();
            return renamed;
        },
        setActiveWorkspace: (workspaceName) => {
            if (!workspaces.has(workspaceName) || activeWorkspaceName === workspaceName) {return;}
            activeWorkspaceName = workspaceName;
            notify();
        },
        getActiveWorkspace: () => activeWorkspaceName === null ? null : workspaces.get(activeWorkspaceName) ?? null,
        onChange: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
    return registry;
};
