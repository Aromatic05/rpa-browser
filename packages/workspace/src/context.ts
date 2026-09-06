import type {ExecutorWorkspaceContext} from '@rpa/executor/context';
import type {Workspace} from './contracts';

export const toExecutorWorkspaceContext = (workspace: Workspace): ExecutorWorkspaceContext => ({
    name: workspace.name,
    workflow: workspace.workflow,
    tabs: workspace.tabs,
    browserSession: workspace.browser,
    checkpoint: workspace.executor.checkpoint,
    entityRules: workspace.executor.entityRules,
    mcp: workspace.executor.mcp,
    get state() { return workspace.state; },
    set state(value) { workspace.state = value; },
    get executionOwner() { return workspace.executionOwner; },
    set executionOwner(value) { workspace.executionOwner = value; },
    get executionLease() { return workspace.executionLease; },
    set executionLease(value) { workspace.executionLease = value; },
    get createdAt() { return workspace.createdAt; },
    get updatedAt() { return workspace.updatedAt; },
    set updatedAt(value) { workspace.updatedAt = value; },
});
