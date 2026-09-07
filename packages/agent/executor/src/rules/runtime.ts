import type {Workflow} from '@rpa/workflow/storage';
import type {ExecuteEntityRulesInput, EntityRulesExecutionResult, WorkspaceEntityRulesProvider} from './contracts';
import {executeEntityRulesOnPage} from './capture';
import {executeEntityRules} from './matcher';
import {createWorkspaceEntityRulesProvider} from './provider';

export type EntityRulesRuntime = Readonly<{
    getProvider: (workflow: Workflow) => WorkspaceEntityRulesProvider;
    execute: (input: ExecuteEntityRulesInput) => EntityRulesExecutionResult;
    executePage: typeof executeEntityRulesOnPage;
}>;

export const createEntityRulesRuntime = (): EntityRulesRuntime => ({
    getProvider: (workflow) => createWorkspaceEntityRulesProvider(workflow),
    execute: executeEntityRules,
    executePage: executeEntityRulesOnPage,
});
