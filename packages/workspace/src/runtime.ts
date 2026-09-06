import type {Action} from '@rpa/shared/action';
import {getLogger} from '@rpa/shared/logging';
import type {RunnerConfig} from '@rpa/shared/config';
import {createRecordControl, type RecordControl, type RecordingState, type ReplayOptions} from '@rpa/executor/recording';
import {createDslControl, type DslControl} from '@rpa/executor/language';
import {createCheckpointControl, type CheckpointControl} from '@rpa/executor/checkpoint';
import {bindRunStepsWorkspace, createRunnerControl, createRunnerDslStepExecutionPort, type RunnerControl, type RunStepsDeps, type RunStepsHostDeps} from '@rpa/executor/runner';
import {createMcpControl, createWorkspaceMcpService, type McpControl} from '@rpa/executor/mcp';
import {createEntityRulesRuntime, type EntityRulesRuntime} from '@rpa/executor/rules';
import {createRunnerAnnotatorController} from '@rpa/executor/annotator';
import type {ExecutionBindings} from '@rpa/executor/execution';
import {
    assertWorkspaceExecutionReplaceable,
    requireWorkspaceState as requireExecutorWorkspaceState,
    runWorkspaceExecution,
} from '@rpa/executor/execution';
import type {PortAllocator, WorkspaceService} from '@rpa/executor/runtime';
import type {Workflow} from '@rpa/executor/workflow';
import type {
    ExecutorWorkspaceContext,
    WorkspaceExecutionLease,
    WorkspaceState,
} from '@rpa/executor/context';
import type {WorkspaceBrowserSession} from './browser/session';
import {createTabsControl} from './tab_control';
import {createWorkspaceTabs, type WorkspaceTabs} from './tabs';
import {createWorkspaceRouter, type WorkspaceRouter} from './router';
import type {WorkspaceAgentFactory} from './agent';
import {createWorkspaceEntityReveal} from './entity';

export type WorkspaceExecutor = {
    record: RecordControl;
    dsl: DslControl;
    checkpoint: CheckpointControl;
    entityRules: EntityRulesRuntime;
    runner: RunnerControl;
    mcp: McpControl;
};

export type Workspace = {
    name: string;
    workflow: Workflow;
    tabs: WorkspaceTabs;
    browser: WorkspaceBrowserSession;
    executor: WorkspaceExecutor;
    agent: WorkspaceService;
    router: WorkspaceRouter;
    state: WorkspaceState;
    executionOwner: symbol | null;
    executionLease: WorkspaceExecutionLease | null;
    createdAt: number;
    updatedAt: number;
};

export type CreateWorkspaceDeps = {
    name: string;
    workflow: Workflow;
    browserSession: WorkspaceBrowserSession;
    runtime: ExecutionBindings;
    recordingState: RecordingState;
    replayOptions: ReplayOptions;
    navDedupeWindowMs: number;
    emit?: (action: Action) => void;
    runStepsHostDeps: RunStepsHostDeps;
    runnerConfig: RunnerConfig;
    portAllocator: PortAllocator;
    agentFactory: WorkspaceAgentFactory;
};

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

export const createWorkspace = (deps: CreateWorkspaceDeps): Workspace => {
    const now = Date.now();
    const pageRegistry = deps.browserSession.pageRegistry;
    const tabs = createWorkspaceTabs({
        awaitPageBinding: (tabName, timeoutMs) => pageRegistry.awaitPageBinding(tabName, {timeoutMs}),
        createPageBinding: (tabName, input) => pageRegistry.createPageBinding(tabName, input),
        touchBinding: pageRegistry.touchBinding,
    });

    let workspace!: Workspace;
    const context = () => toExecutorWorkspaceContext(workspace);
    const runStepsDeps: RunStepsDeps = bindRunStepsWorkspace(deps.runStepsHostDeps, context);
    const runOwnedWorkspaceExecution = <T>(actionType: string, run: () => Promise<T>): Promise<T> =>
        runWorkspaceExecution(context(), actionType, run);

    const record = createRecordControl({
        recordingState: deps.recordingState,
        replayOptions: deps.replayOptions,
        runStepsDeps,
        navDedupeWindowMs: deps.navDedupeWindowMs,
        runtime: deps.runtime,
        pageRegistry,
        emit: deps.emit,
        log: getLogger('action'),
    });
    const dsl = createDslControl({
        createStepExecutionPort: () => createRunnerDslStepExecutionPort({workspaceName: deps.name, deps: runStepsDeps}),
    });
    const checkpoint = createCheckpointControl();
    const entityRules = createEntityRulesRuntime({
        annotator: createRunnerAnnotatorController({
            runStepsDeps: runStepsDeps,
            runWorkspaceExecution: runOwnedWorkspaceExecution,
        }),
    });
    const runner = createRunnerControl({runStepsDeps, runnerConfig: deps.runnerConfig});
    const mcpService = createWorkspaceMcpService({
        workspace: {name: deps.name, tabs},
        portAllocator: deps.portAllocator,
        runStepsDeps: runStepsDeps,
        config: deps.runnerConfig,
        runWorkspaceExecution: runOwnedWorkspaceExecution,
    });
    const mcp = createMcpControl(mcpService);
    const agentBinding = deps.agentFactory({
        workspaceName: deps.name,
        tabs,
        runStepsDeps: runStepsDeps,
        runnerConfig: deps.runnerConfig,
        portAllocator: deps.portAllocator,
        runWorkspaceExecution: runOwnedWorkspaceExecution,
        revealEntity: createWorkspaceEntityReveal({
            workspaceName: deps.name,
            tabs,
            runStepsDeps: runStepsDeps,
        }),
    });
    const tabsControl = createTabsControl({
        recordingState: deps.recordingState,
        navDedupeWindowMs: deps.navDedupeWindowMs,
    });
    const executor: WorkspaceExecutor = {
        record,
        dsl,
        checkpoint,
        entityRules,
        runner,
        mcp,
    };

    const router = createWorkspaceRouter({
        tabs: tabsControl,
        record,
        dsl,
        checkpoint,
        entityRules,
        runner,
        mcp,
        agent: agentBinding.control,
    });
    workspace = {
        name: deps.name,
        workflow: deps.workflow,
        tabs,
        browser: deps.browserSession,
        executor,
        agent: agentBinding.service,
        router,
        state: 'idle',
        executionOwner: null,
        executionLease: null,
        createdAt: now,
        updatedAt: now,
    };
    return workspace;
};


export const assertWorkspaceReplaceable = (workspace: Workspace, operation: string): void =>
    assertWorkspaceExecutionReplaceable(toExecutorWorkspaceContext(workspace), operation);

export const requireWorkspaceState = (workspace: Workspace, expected: WorkspaceState, operation: string): void =>
    requireExecutorWorkspaceState(toExecutorWorkspaceContext(workspace), expected, operation);

export const stopWorkspace = async (workspace: Workspace): Promise<void> => {
    const failures: unknown[] = [];
    const stop = async (operation: () => Promise<unknown>) => {
        try { await operation(); } catch (error) { failures.push(error); }
    };
    await stop(() => workspace.agent.stop());
    await stop(() => workspace.executor.mcp.stop());
    await stop(() => workspace.executor.runner.stop());
    await stop(() => workspace.browser.stop());
    if (failures.length > 0) {
        throw new AggregateError(failures, `workspace ${workspace.name} failed to stop cleanly`);
    }
};

export const workspaceSummary = (workspace: Workspace) => ({
    workspaceName: workspace.name,
    activeTabName: workspace.tabs.getActiveTab()?.name ?? null,
    tabCount: workspace.tabs.listTabs().length,
    browserSession: {
        status: workspace.browser.status,
        wsPort: workspace.browser.wsPort,
        cdpPort: workspace.browser.cdpPort,
        userDataDir: workspace.browser.userDataDir,
    },
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
});
