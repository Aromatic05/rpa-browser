export {
    assertWorkspaceReplaceable,
    createWorkspace,
    requireWorkspaceState,
    stopWorkspace,
    toExecutorWorkspaceContext,
    workspaceSummary,
} from '../aggregate/runtime';
export type {CreateWorkspaceDeps, Workspace, WorkspaceAuthoring, WorkspaceExecutor} from '../aggregate/runtime';
export type {WorkspaceAgentBinding, WorkspaceAgentFactory, WorkspaceAgentFactoryDeps} from '../aggregate/agent';
export {createWorkspaceEntityReveal} from '../aggregate/entity';
export type {WorkspaceEntityReveal, WorkspaceEntityRevealInput, WorkspaceEntityRevealMode} from '../aggregate/entity';
export {createWorkspaceRouter} from '../aggregate/router';
export type {WorkspaceRouter, WorkspaceRouterDeps} from '../aggregate/router';
