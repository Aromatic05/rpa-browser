import type {Action} from '@rpa/shared/action';
import type {RecordControl} from '@rpa/executor/recording';
import type {DslControl} from '@rpa/executor/language';
import type {CheckpointControl} from '@rpa/executor/checkpoint';
import type {RunnerControl} from '@rpa/executor/runner';
import type {McpControl} from '@rpa/executor/mcp';
import type {EntityRulesRuntime} from '@rpa/executor/rules';
import type {ExecutorActionResult, WorkspaceExecutionLease, WorkspaceState} from '@rpa/executor/context';
import type {WorkspaceService} from '@rpa/executor/runtime';
import type {Workflow} from '@rpa/executor/workflow';
import type {WorkspaceBrowserSession} from './browser/session';
import type {WorkspaceTabs} from './tabs';

export type WorkspaceExecutor = {
    record: RecordControl;
    dsl: DslControl;
    checkpoint: CheckpointControl;
    entityRules: EntityRulesRuntime;
    runner: RunnerControl;
    mcp: McpControl;
};

export type WorkspaceRouterPort = {
    handle(action: Action, workspace: Workspace): Promise<ExecutorActionResult>;
};

export type Workspace = {
    name: string;
    workflow: Workflow;
    tabs: WorkspaceTabs;
    browser: WorkspaceBrowserSession;
    executor: WorkspaceExecutor;
    agent: WorkspaceService;
    router: WorkspaceRouterPort;
    state: WorkspaceState;
    executionOwner: symbol | null;
    executionLease: WorkspaceExecutionLease | null;
    createdAt: number;
    updatedAt: number;
};
