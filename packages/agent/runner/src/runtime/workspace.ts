import type {ExecutorWorkspaceContext} from '@rpa/executor/context';
import type {RunStepsDeps, RunStepsHostDeps} from './contracts';

export const requireRunStepsWorkspace = (
    deps: RunStepsDeps,
    workspaceName: string,
): ExecutorWorkspaceContext => {
    const workspace = deps.workspace();
    if (workspace.name !== workspaceName) {
        throw new Error(`run steps workspace mismatch: bound=${workspace.name} requested=${workspaceName}`);
    }
    return workspace;
};

export const bindRunStepsWorkspace = (
    host: RunStepsHostDeps,
    workspace: () => ExecutorWorkspaceContext,
): RunStepsDeps => ({
    ...host,
    workspace,
    checkpointProvider: () => {
        const current = workspace();
        return current.checkpoint.getProvider(current.workflow);
    },
    workflowProvider: () => workspace().workflow,
    entityRulesProvider: () => {
        const current = workspace();
        return current.entityRules.getProvider(current.workflow);
    },
});
