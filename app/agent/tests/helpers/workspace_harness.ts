import type { Page } from 'playwright';
import {createWorkspaceRegistry, type WorkspaceRegistry} from '@rpa/control/workspace';
import {createWorkspace, toExecutorWorkspaceContext, type Workspace} from '@rpa/workspace/runtime';
import {createRecordingState, type RecordingState} from '@rpa/authoring/recording';
import {createRecordingSnapshotPort} from '@rpa/authoring/capture';
import {SnapshotProjectionBaselineStore} from '@rpa/runner/session';
import {PageSnapshotSessionStore} from '@rpa/executor/session';
import type {PageSnapshotSessionPort} from '@rpa/executor/session';
import {
    bindRunStepsWorkspace,
    type RunStepsDeps,
    type RunStepsHostDeps,
} from '@rpa/runner/runtime';
import { getRunnerConfig } from '@rpa/shared/config';
import type {Action} from '@rpa/shared/action';
import {createPortAllocator} from '@rpa/executor/runtime';
import {createExecutionBindings} from '@rpa/executor/execution';
import type { PageRegistry } from '@rpa/workspace/browser';
import type {WorkspaceBrowserSession} from '@rpa/workspace/browser';
import type {AgentModelRuntime} from '@rpa/harness/model';
import {createWorkspaceAgentFactory, type WorkspaceAgentFactoryOptions} from '@rpa/service/binding';

export type WorkspaceHarnessOptions = {
    recordingState?: RecordingState;
    getPage?: (tabName: string, startUrl?: string) => Promise<Page>;
    emit?: (action: Action) => void;
    runStepsHostDeps?: RunStepsHostDeps;
    pageRegistry?: PageRegistry;
    agentModelRuntime?: AgentModelRuntime;
    agentFactoryOptions?: WorkspaceAgentFactoryOptions;
    pluginHost?: RunStepsDeps['pluginHost'];
    onPageMutation?: (page: Page, pageSession: PageSnapshotSessionPort<Page>) => void;
};

export const createWorkspaceHarness = (options: WorkspaceHarnessOptions = {}) => {
    const getPage = options.getPage || (async (_tabName, startUrl) => ({
        url: () => startUrl || 'about:blank',
        isClosed: () => false,
        close: async () => undefined,
        on: () => undefined,
        addInitScript: async () => undefined,
        exposeBinding: async () => undefined,
        evaluate: async () => undefined,
        waitForTimeout: async () => undefined,
        mainFrame: () => ({ url: () => startUrl || 'about:blank' }),
        frames: () => [],
        context: () => ({}) as any,
    } as unknown as Page));
    const testPageRegistry: PageRegistry = options.pageRegistry || {
        createPage: async () => await getPage('', 'about:blank'),
        bindPage: async () => null,
        awaitPageBinding: async (bindingName) => await getPage(bindingName, 'about:blank'),
        createPageBinding: async (bindingName, input) => await getPage(bindingName, input?.startUrl),
        touchBinding: () => true,
        listStaleBindings: () => [],
        closePage: async () => undefined,
        debugPageBindings: async (bindingName) => ({
            bindingName,
            knownBindings: [],
            knownPagesSummary: [],
            pendingClaims: [],
        }),
        createPendingBindingClaim: () => undefined,
        claimPendingBinding: async () => false,
    };
    const pageSession = new PageSnapshotSessionStore();
    const runtime = createExecutionBindings({
        pageRegistry: testPageRegistry,
        onPageMutation: options.onPageMutation
            ? (page) => options.onPageMutation!(page, pageSession)
            : undefined,
    });
    const runStepsHostDeps: RunStepsHostDeps = options.runStepsHostDeps || {
        runtime,
        pageSession,
        snapshotProjection: new SnapshotProjectionBaselineStore(),
        stepSinks: [],
        config: getRunnerConfig(),
        pluginHost: (options.pluginHost ?? {
            getExecutors: () => ({}),
        }) as RunStepsHostDeps['pluginHost'],
        dispatchAction: async (action: Action) => ({
            ...action,
            id: `${action.id}-reply`,
            type: `${action.type}.result`,
            replyTo: action.id,
        }),
    };
    let registry!: WorkspaceRegistry;
    const recordingState = options.recordingState || createRecordingState({
        snapshotPort: createRecordingSnapshotPort({
            pageSession: runStepsHostDeps.pageSession,
            config: runStepsHostDeps.config,
            resolveEntityRulesProvider: (workspaceName: string) => {
                const workspace = registry?.getWorkspace(workspaceName);
                return workspace ? workspace.executor.entityRules.getProvider(workspace.workflow) : null;
            },
        }),
    });
    const portAllocator = createPortAllocator(20000);
    const agentFactory = createWorkspaceAgentFactory({
        modelRuntime: options.agentModelRuntime,
        ...options.agentFactoryOptions,
    });
    registry = createWorkspaceRegistry((workspaceName, workflow) => {
        let workspace: Workspace | null = null;
        const session: WorkspaceBrowserSession = {
            workspaceName,
            userDataDir: `/tmp/rpa-browser-tests/workspaces/${workspaceName}`,
            wsPort: null,
            cdpPort: null,
            status: 'stopped',
            pageRegistry: testPageRegistry,
            start: async () => { session.status = 'running'; },
            stop: async () => { session.status = 'stopped'; workspace?.tabs.reset(); },
            emit: () => undefined,
        };
        workspace = createWorkspace({
            name: workspaceName,
            workflow,
            browserSession: session,
            runtime: runStepsHostDeps.runtime,
            recordingState,
            replayOptions: {clickDelayMs: 1, stepIntervalMs: 1, scroll: {minDelta: 1, maxDelta: 2, minSteps: 1, maxSteps: 2}},
            navDedupeWindowMs: 1200,
            emit: options.emit,
            runStepsHostDeps,
            runnerConfig: getRunnerConfig(),
            portAllocator,
            agentFactory,
        });
        return workspace;
    });
    const runStepsDepsFor = (workspaceName: string): RunStepsDeps => bindRunStepsWorkspace(
        runStepsHostDeps,
        () => {
            const workspace = registry.getWorkspace(workspaceName);
            if (!workspace) {throw new Error(`workspace not found: ${workspaceName}`);}
            return toExecutorWorkspaceContext(workspace);
        },
    );

    return {registry, recordingState, runStepsHostDeps, runStepsDepsFor};
};
