import path from 'node:path';
import type {Page} from 'playwright';
import {resolvePaths} from '@rpa/browser/context';
import {createControlServer, registerControlShutdown} from '@rpa/control/channel';
import {
    createActionDispatcher,
    createActionProjection,
    createWorkspaceRegistry,
    type WorkspaceRegistry,
} from '@rpa/control/workspace';
import {createExecutionBindings, type ExecutionBindings} from '@rpa/executor/execution';
import {
    createRecordingSnapshotPort,
    createRecordingState,
    type RecordingState,
} from '@rpa/executor/recording';
import {RunnerPluginHost} from '@rpa/executor/plugin';
import {
    createConsoleStepSink,
    setRunStepsDeps,
    type RunStepsDeps,
} from '@rpa/executor/runner';
import {runControlEval} from '@rpa/executor/runtime';
import {createPortAllocator, type PortAllocator} from '@rpa/executor/runtime';
import {PageSnapshotSessionStore, SnapshotProjectionBaselineStore} from '@rpa/executor/session';
import {FileSink, createLoggingHooks, createNoopHooks} from '@rpa/executor/trace';
import type {Action} from '@rpa/shared/action';
import {getRunnerConfig, type RunnerConfig} from '@rpa/platform/config';
import {initLogger, resolveLogPath} from '@rpa/platform/logging';
import {stopWorkspace, toExecutorWorkspaceContext} from '@rpa/workspace/runtime';
import {composeWorkspaceAgentDependencies, type WorkspaceAgentComposition} from './agent';
import {createWorkspaceFactory} from './workspace_factory';

const TAB_NAME_KEY = '__rpa_tab_name';
const NAV_DEDUPE_WINDOW_MS = 1200;
const REPLAY_OPTIONS = {
    clickDelayMs: 300,
    stepIntervalMs: 900,
    scroll: {minDelta: 220, maxDelta: 520, minSteps: 2, maxSteps: 4},
};

export type RuntimePageHooks = Readonly<{
    onPageBound(page: Page, bindingName: string): void;
    onBindingClosed(bindingName: string): void;
}>;

export type RuntimeHostOptions = Readonly<{
    watchPluginDev?: boolean;
    wsTap?: (stage: string, data: Record<string, unknown>) => void;
    onWorkspaceWsError?: (error: unknown) => void;
    onWorkspaceWsListening?: (workspaceName: string, url: string) => void;
}>;

export type RuntimeHost = Readonly<{
    config: RunnerConfig;
    paths: ReturnType<typeof resolvePaths>;
    runtimeRegistry: ExecutionBindings;
    runStepsDeps: RunStepsDeps;
    recordingState: RecordingState;
    portAllocator: PortAllocator;
    composed: WorkspaceAgentComposition;
    workspaceRegistry: WorkspaceRegistry;
    actionDispatcher: ReturnType<typeof createActionDispatcher>;
    navDedupeWindowMs: number;
    controlEndpoint: () => string;
    emitAction(action: Action): void;
    setPageHooks(hooks: RuntimePageHooks): void;
    startControl(): Promise<void>;
    close(beforeWorkspaceStop?: () => Promise<void> | void): Promise<void>;
    registerShutdown(log: (...args: unknown[]) => void, beforeWorkspaceStop?: () => Promise<void> | void): void;
}>;

export const createRuntimeHost = async (options: RuntimeHostOptions = {}): Promise<RuntimeHost> => {
    const config = getRunnerConfig();
    initLogger(config);
    const paths = resolvePaths();
    const traceSinks = config.observability.traceFileEnabled
        ? [new FileSink(resolveLogPath(config.observability.traceFilePath))]
        : [];
    const runnerPluginHost = new RunnerPluginHost(path.resolve(process.cwd(), '.runner-dist/plugin.mjs'));
    await runnerPluginHost.load();
    if (options.watchPluginDev === true && process.env.NODE_ENV !== 'production') {
        runnerPluginHost.watchDev(path.resolve(process.cwd(), '.runner-dist'));
    }

    let dispatchAction: (action: Action) => Promise<Action> = async () => {
        throw new Error('action dispatcher not initialized');
    };
    let pageHooks: RuntimePageHooks = {
        onPageBound: () => undefined,
        onBindingClosed: () => undefined,
    };

    const pageSession = new PageSnapshotSessionStore();
    const runtimeRegistry = createExecutionBindings({
        traceSinks,
        traceHooks: config.observability.traceConsoleEnabled ? createLoggingHooks() : createNoopHooks(),
        pluginHost: runnerPluginHost,
        dispatchAction: async (action) => await dispatchAction(action),
        onPageMutation: (page) => {pageSession.markDirty(page, 'interaction');},
    });
    const runStepsDeps: RunStepsDeps = {
        runtime: runtimeRegistry,
        pageSession,
        snapshotProjection: new SnapshotProjectionBaselineStore(),
        resolveWorkspace: (workspaceName) => {
            const workspace = workspaceRegistry.getWorkspace(workspaceName);
            if (!workspace) {throw new Error(`workspace not found: ${workspaceName}`);}
            return toExecutorWorkspaceContext(workspace);
        },
        dispatchAction: async (action) => await dispatchAction(action),
        stepSinks: [createConsoleStepSink('[step]')],
        config,
        pluginHost: runnerPluginHost,
    };
    setRunStepsDeps(runStepsDeps);
    const recordingState = createRecordingState({snapshotPort: createRecordingSnapshotPort(runStepsDeps)});
    const portAllocator = createPortAllocator();
    const composed = await composeWorkspaceAgentDependencies(config);

    const workspaceFactory = createWorkspaceFactory({
        tabNameKey: TAB_NAME_KEY,
        extensionPaths: paths.extensionPaths,
        userDataRoot: paths.userDataRoot,
        runtime: runtimeRegistry,
        recordingState,
        replayOptions: REPLAY_OPTIONS,
        navDedupeWindowMs: NAV_DEDUPE_WINDOW_MS,
        emit: (action) => {emitAction(action);},
        runStepsDeps,
        runnerConfig: config,
        portAllocator,
        agentFactory: composed.agentFactory,
        dispatchAction: async (action) => await dispatchAction(action),
        onPageBound: (page, bindingName) => {pageHooks.onPageBound(page, bindingName);},
        onBindingClosed: (bindingName) => {pageHooks.onBindingClosed(bindingName);},
        onWsError: options.onWorkspaceWsError,
        onWsListening: options.onWorkspaceWsListening,
        wsTap: options.wsTap,
        projectReply: (action, reply) => projection.projectReply(action, reply),
        projectBroadcast: (action) => projection.projectBroadcast(action),
    });
    const workspaceRegistry = createWorkspaceRegistry(workspaceFactory);
    const projection = createActionProjection(workspaceRegistry);
    runStepsDeps.resolveEntityRulesProvider = (workspaceName) => {
        const workspace = workspaceRegistry.getWorkspace(workspaceName);
        return workspace ? workspace.executor.entityRules.getProvider(workspace.workflow) : null;
    };

    const actionDispatcher = createActionDispatcher({
        registry: workspaceRegistry,
        emit: (action) => {emitAction(action);},
    });
    dispatchAction = async (action) => await actionDispatcher.dispatch(action);

    const controlEvalWorkspaceResolver = {
        getWorkspace: (workspaceName: string) => {
            const workspace = workspaceRegistry.getWorkspace(workspaceName);
            return workspace ? toExecutorWorkspaceContext(workspace) : null;
        },
    };
    const controlServer = createControlServer({
        evaluate: async (request) => await runControlEval(request, {
            deps: runStepsDeps,
            workspaceRegistry: controlEvalWorkspaceResolver,
            config,
            dispatch: async (action) => await actionDispatcher.dispatch(action),
            resolveWorkspace: (workspaceName) => controlEvalWorkspaceResolver.getWorkspace(workspaceName),
            checkpointProvider: (workspaceName) => {
                const workspace = workspaceRegistry.getWorkspace(workspaceName);
                return workspace?.executor.checkpoint.getProvider(workspace.workflow);
            },
        }),
    });

    const emitAction = (action: Action): void => {
        if (action.workspaceName) {
            workspaceRegistry.getWorkspace(action.workspaceName)?.executor.browser.emit(action);
            return;
        }
        for (const workspace of workspaceRegistry.listWorkspaces()) {
            workspace.executor.browser.emit(action);
        }
    };

    let closePromise: Promise<void> | null = null;
    const close = async (beforeWorkspaceStop?: () => Promise<void> | void): Promise<void> => {
        if (closePromise) {await closePromise; return;}
        closePromise = (async () => {
            const failures: unknown[] = [];
            try {await controlServer.close();} catch (error) {failures.push(error);}
            try {await beforeWorkspaceStop?.();} catch (error) {failures.push(error);}
            const stopped = await Promise.allSettled(
                workspaceRegistry.listWorkspaces().map((workspace) => stopWorkspace(workspace)),
            );
            for (const result of stopped) {
                if (result.status === 'rejected') {failures.push(result.reason);}
            }
            if (failures.length > 0) {throw new AggregateError(failures, 'Agent runtime failed to close cleanly');}
        })();
        await closePromise;
    };

    return {
        config,
        paths,
        runtimeRegistry,
        runStepsDeps,
        recordingState,
        portAllocator,
        composed,
        workspaceRegistry,
        actionDispatcher,
        navDedupeWindowMs: NAV_DEDUPE_WINDOW_MS,
        controlEndpoint: () => controlServer.endpoint,
        emitAction,
        setPageHooks: (hooks) => {pageHooks = hooks;},
        startControl: async () => {await controlServer.start();},
        close,
        registerShutdown: (log, beforeWorkspaceStop) => {
            registerControlShutdown({close: async () => {await close(beforeWorkspaceStop);}}, log);
        },
    };
};
