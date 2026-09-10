import type {Action} from '@rpa/shared/action';
import type {WorkspaceActivityCoordinator} from '@rpa/shared/activity';
import type {RecordControl} from '@rpa/authoring/recording';
import type {EntityAuthoringControl} from '@rpa/authoring/entity';
import type {DslControl} from '@rpa/executor/language';
import type {CheckpointControl} from '@rpa/executor/checkpoint';
import type {RunnerControl} from '@rpa/runner/runtime';
import type {McpControl} from '@rpa/mcp/runtime';
import type {EntityRulesRuntime} from '@rpa/executor/rules';
import type {ExecutorActionResult, WorkspaceState} from '@rpa/executor/context';
import type {WorkspaceExecutionLease} from '@rpa/executor/execution';
import type {WorkspaceService} from '@rpa/executor/runtime';
import type {Workflow} from '@rpa/workflow/storage';
import type {WorkspaceBrowserSession} from '../browser/session';
import type {WorkspaceTabs} from './tabs';

export type WorkspaceExecutor = {
    dsl: DslControl;
    checkpoint: CheckpointControl;
    entityRules: EntityRulesRuntime;
    runner: RunnerControl;
    mcp: McpControl;
};

export type WorkspaceAuthoring = {
    recording: RecordControl;
    entity: EntityAuthoringControl;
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
    authoring: WorkspaceAuthoring;
    agent: WorkspaceService;
    router: WorkspaceRouterPort;
    state: WorkspaceState;
    executionOwner: symbol | null;
    executionLease: WorkspaceExecutionLease | null;
    activity: WorkspaceActivityCoordinator;
    createdAt: number;
    updatedAt: number;
};
