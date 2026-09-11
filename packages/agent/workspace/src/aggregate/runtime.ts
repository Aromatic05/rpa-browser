import {ActionError, ERROR_CODES, type Action} from '@rpa/shared/action';
import {createWorkspaceActivityCoordinator} from '@rpa/shared/activity';
import {getLogger} from '@rpa/shared/logging';
import type {RunnerConfig} from '@rpa/shared/config';
import {createRecordControl, type RecordingState, type ReplayOptions} from '@rpa/authoring/recording';
import {createDslControl} from '@rpa/executor/language';
import {createCheckpointControl} from '@rpa/executor/checkpoint';
import {
    bindRunStepsWorkspace,
    createRunnerControl,
    type RunStepsDeps,
    type RunStepsHostDeps,
} from '@rpa/runner/runtime';
import {createRunnerDslStepExecutionPort} from '@rpa/runner/dsl';
import {createMcpControl, createWorkspaceMcpService} from '@rpa/mcp/runtime';
import {createEntityRulesRuntime} from '@rpa/executor/rules';
import {createAnnotatorController} from '@rpa/authoring/annotator';
import {createEntityAuthoringControl} from '@rpa/authoring/entity';
import type {ExecutionBindings} from '@rpa/executor/execution';
import {
    assertWorkspaceExecutionReplaceable,
    requireWorkspaceState as requireExecutorWorkspaceState,
    runWorkspaceExecution,
} from '@rpa/executor/execution';
import type {PortAllocator} from '@rpa/executor/runtime';
import type {Workflow} from '@rpa/workflow/storage';
import type {WorkspaceState} from '@rpa/executor/context';
import type {WorkspaceBrowserSession} from '../browser/session';
import {createTabsControl} from './tab_control';
import {createWorkspaceTabs, type WorkspaceTabs} from './tabs';
import {createWorkspaceRouter} from './router';
import type {WorkspaceAgentFactory} from './agent';
import {toExecutorWorkspaceContext} from './context';
import type {Workspace, WorkspaceAuthoring, WorkspaceExecutor} from './contracts';
export type {Workspace, WorkspaceAuthoring, WorkspaceExecutor} from './contracts';
import {createWorkspaceEntityReveal} from './entity';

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

export {toExecutorWorkspaceContext} from './context';

export const createWorkspace = (deps: CreateWorkspaceDeps): Workspace => {
    const now = Date.now();
    const activity = createWorkspaceActivityCoordinator({workspaceId: deps.name});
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
    const runAnnotatorOperation = <T>(actionType: string, run: () => Promise<T>): Promise<T> => {
        const current = activity.read().activity;
        const ownsAnnotator = current?.kind === 'annotate'
            || (current?.kind === 'agent' && current.humanControl === 'annotate');
        if (!ownsAnnotator || !current) {
            // Direct low-level Annotator API/tests can still use the executor
            // lease without inventing a second high-level Activity.
            return runOwnedWorkspaceExecution(actionType, run);
        }
        return activity.runExclusive(
            current.activityId,
            actionType,
            () => runOwnedWorkspaceExecution(actionType, run),
        );
    };

    const record = createRecordControl({
        recordingState: deps.recordingState,
        activity,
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
    const entityRules = createEntityRulesRuntime();
    const entity = createEntityAuthoringControl({
        annotator: createAnnotatorController({
            runStepsDeps: runStepsDeps,
            runWorkspaceExecution: runAnnotatorOperation,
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
        activity,
        revealEntity: createWorkspaceEntityReveal({
            workspaceName: deps.name,
            tabs,
            runStepsDeps: runStepsDeps,
        }),
    });
    const tabsControl = createTabsControl({
        recordingState: deps.recordingState,
        navDedupeWindowMs: deps.navDedupeWindowMs,
        activity,
    });
    const executor: WorkspaceExecutor = {
        dsl,
        checkpoint,
        entityRules,
        runner,
        mcp,
    };

    const authoring: WorkspaceAuthoring = {
        recording: record,
        entity,
    };

    const router = createWorkspaceRouter({
        tabs: tabsControl,
        recording: authoring.recording,
        dsl,
        checkpoint,
        entity: authoring.entity,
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
        authoring,
        agent: agentBinding.service,
        router,
        state: 'idle',
        executionOwner: null,
        executionLease: null,
        activity,
        createdAt: now,
        updatedAt: now,
    };
    return workspace;
};


export const assertWorkspaceReplaceable = (workspace: Workspace, operation: string): void => {
    const currentActivity = workspace.activity.read().activity;
    if (currentActivity) {
        throw new ActionError(
            ERROR_CODES.ERR_BAD_STATE,
            `${operation} blocked by workspace activity ${currentActivity.kind}:${currentActivity.activityId}`,
        );
    }
    assertWorkspaceExecutionReplaceable(toExecutorWorkspaceContext(workspace), operation);
};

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
    activeTabName: workspace.tabs.getActiveTab()?.runtimeTabId ?? null,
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
