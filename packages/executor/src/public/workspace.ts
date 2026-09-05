export type {
    WorkspaceAgentFactory,
    WorkspaceAgentFactoryDeps,
} from '../runtime/workspace/agent';
export {
    acquireWorkspaceExecution,
    assertWorkspaceExecutionReplaceable,
    getWorkspaceExecutionLease,
    pauseWorkspaceExecution,
    resumeWorkspaceExecution,
    runWorkspaceExecution,
    workspaceExecutionOwnerKind,
} from '../runtime/workspace/execution_coordinator';
export type {
    WorkspaceExecutionLease,
} from '../runtime/workspace/execution_coordinator';
export {
    createWorkspaceRegistry,
} from '../runtime/workspace/registry';
export type {
    WorkspaceRegistry,
} from '../runtime/workspace/registry';
export {
    createWorkspaceRouter,
} from '../runtime/workspace/router';
export type {
    WorkspaceRouterDeps,
    WorkspaceRouterInput,
} from '../runtime/workspace/router';
export {
    createTabsControl,
    createWorkspaceTabs,
} from '../runtime/workspace/tabs';
export type {
    WorkspaceTabs,
} from '../runtime/workspace/tabs';
export type {
    RuntimeWorkspace,
} from '../runtime/workspace/workspace';
