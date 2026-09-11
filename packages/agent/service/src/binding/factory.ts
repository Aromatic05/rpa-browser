import {getLogger} from '@rpa/shared/logging';
import type {AgentServiceBinding, InteractionPolicy, RetentionPolicy} from '@rpa/shared/config';
import type {WorkspaceAgentFactory} from '@rpa/workspace/runtime';
import {getToolHandlers, getToolSpecs, type WorkspaceMcpToolDeps} from '@rpa/mcp/runtime';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import type {KnowledgeEntityRulesPort} from '@rpa/harness/knowledge';
import type {AgentExecutionMode} from '@rpa/harness/execution';
import {createReactAgentRunner} from '@rpa/harness/execution';
import {createProgramFirstAgentRunner} from '@rpa/harness/execution';
import {createAgentExecutionRouter} from '@rpa/harness/execution';
import type {AgentModelRuntime} from '@rpa/harness/model';
import type {AgentModelSettings} from '@rpa/harness/model';
import type {GovernanceController, GovernancePolicy} from '@rpa/harness/governance';
import type {CredentialResolver} from '@rpa/shared/security';
import {createAgentControl} from '../service/control';
import {createWorkspaceAgentService} from '../service/runtime';
import type {AgentServiceSecurityOptions} from '../service/security/contracts';
import {createWorkspaceLibrary} from '@rpa/harness/library';
import {
    createAgentBrowserPlanningControlTools,
    createAgentBrowserReadTools,
    createAgentBrowserTools,
} from '@rpa/harness/tools';
import {createWorkspaceProgramExecutor} from './program_executor';
import {createWorkspaceProgramSaver} from './program_persistence';
import {createWorkspaceProgramLibrary} from './program_library';
import {createDslEntityRulesResolver, createDslResolveResolver} from '@rpa/executor/language';
import {validateDslSource} from '@rpa/executor/language';
import {validateDslCheckpointGraph} from '@rpa/executor/language';
import {createWorkbenchFacade} from '@rpa/workbench/facade';
import {createSavedAutomationRunService} from '@rpa/workbench/run';
import {createWorkbenchEntityService} from '@rpa/workbench/entity';
import {createWorkbenchResourceService} from '@rpa/workbench/resource';
import {projectBrowserEffectPresentation} from '@rpa/harness/execution';
import {createAgentConversationStore} from '@rpa/harness/conversation';

export type WorkspaceAgentFactoryOptions = {
    modelRuntime?: AgentModelRuntime;
    governancePolicy?: GovernancePolicy;
    governanceController?: GovernanceController;
    credentialResolver?: CredentialResolver;
    dataDir?: string;
    security?: AgentServiceSecurityOptions;
    service?: AgentServiceBinding;
    retention?: RetentionPolicy;
    interaction?: InteractionPolicy;
    /** Static defaults retained for embedded/test compositions. */
    productDefaults?: Readonly<{provider: string; model: string; executionMode?: AgentExecutionMode}>;
    /** Shared process-level model setup. Every workspace sees the same dynamic
     * runtime/defaults and product Setup status. */
    productModelSettings?: AgentModelSettings;
};

/**
 * The workspace is created and registered only AFTER this factory returns (see
 * createWorkspace -> Workspace registration), so resolution is deferred to the
 * first knowledge inspect call. The adapter implements ONLY the narrow
 * read-only port the Knowledge seam uses; every method resolves the real,
 * committed workspace Entity Rules provider at call time. No provider status,
 * availability or identity is fabricated here.
 */
const lazyWorkspaceEntityRules = (workspaceName: string, runStepsDeps: RunStepsDeps): KnowledgeEntityRulesPort => {
    const resolveProvider = () => {
        const workspace = runStepsDeps.workspace();
        return workspace.entityRules.getProvider(workspace.workflow);
    };
    return {
        getProfile: (name) => resolveProvider().getProfile(name),
        resolveExports: (name) => resolveProvider().resolveExports(name),
    };
};

export const createWorkspaceAgentFactory = (
    options: WorkspaceAgentFactoryOptions = {},
): WorkspaceAgentFactory => (deps) => {
    const toolDeps: WorkspaceMcpToolDeps = {
        workspace: {name: deps.workspaceName, tabs: deps.tabs},
        runStepsDeps: deps.runStepsDeps,
        config: deps.runnerConfig,
        runWorkspaceExecution: deps.runWorkspaceExecution,
        awaitTabPage: (tabName, timeoutMs) => deps.tabs.awaitTabPage(tabName, timeoutMs),
    };
    const agentToolSpecs = getToolSpecs();
    const agentToolHandlers = getToolHandlers(toolDeps);
    const readWorldRevision = () => {
        const page = deps.tabs.getActiveTab()?.page;
        if (!page) {return null;}
        const entry = deps.runStepsDeps.pageSession.read(page);
        if (!entry) {return null;}
        return {
            pageEpoch: entry.identity.pageEpoch,
            captureRevision: entry.identity.captureRevision,
            freshness: deps.runStepsDeps.pageSession.readFreshness(page, page.url()).status,
        };
    };
    const reactGovernance = options.governancePolicy || options.governanceController
        ? {controller: options.governanceController, policy: options.governancePolicy}
        : undefined;
    const conversationStore = createAgentConversationStore({
        workspace: deps.workspaceName,
        ...(options.dataDir ? {dataDir: options.dataDir} : {}),
    });
    const baselineRunner = createReactAgentRunner({
        tools: createAgentBrowserTools(agentToolSpecs, agentToolHandlers),
        modelRuntime: options.modelRuntime,
        conversationStore,
        readWorldRevision,
        governance: reactGovernance,
    });
    const workspaceLibrary = createWorkspaceLibrary({
        workspaceName: deps.workspaceName,
        deps: deps.runStepsDeps,
    });
    const programExecutor = createWorkspaceProgramExecutor({
        workspaceName: deps.workspaceName,
        deps: deps.runStepsDeps,
        runWorkspaceExecution: deps.runWorkspaceExecution,
        credentialResolver: options.credentialResolver,
    });
    const programSaver = createWorkspaceProgramSaver({
        workspaceName: deps.workspaceName,
        deps: deps.runStepsDeps,
    });
    const programLibrary = createWorkspaceProgramLibrary({
        workspaceName: deps.workspaceName,
        deps: deps.runStepsDeps,
    });
    const programRunner = createProgramFirstAgentRunner({
        readTools: createAgentBrowserReadTools(agentToolSpecs, agentToolHandlers),
        planningControlTools: createAgentBrowserPlanningControlTools(agentToolSpecs, agentToolHandlers),
        executeProgram: programExecutor,
        programLibrary,
        saveProgram: programSaver,
        knowledge: {
            library: workspaceLibrary,
            entityRules: lazyWorkspaceEntityRules(deps.workspaceName, deps.runStepsDeps),
        },
        readWorldRevision,
        modelRuntime: options.modelRuntime,
        conversationStore,
        governancePolicy: options.governancePolicy,
        governanceController: options.governanceController,
    });
    const workbenchEntities = createWorkbenchEntityService({
        resolveKind: (input) => {
            const provider = deps.runStepsDeps.entityRulesProvider?.();
            const index = provider?.resolveExports(input.profileName).index;
            const entity = index?.entities.find((candidate) =>
                candidate.entityKey === input.entityKey && candidate.businessTag === input.businessTag);
            return entity?.kind ?? 'unknown';
        },
        revealEntity: deps.revealEntity,
    });
    const savedAutomationRuns = createSavedAutomationRunService({
        loader: programLibrary,
        executor: programExecutor,
        workspaceName: deps.workspaceName,
        activity: deps.activity,
        ...(options.dataDir ? {dataDir: options.dataDir} : {}),
        semanticAction: (effect) => {
            const presentation = projectBrowserEffectPresentation(effect);
            if (!presentation.entityBinding) {
                return {
                    verb: presentation.verb,
                    ...(presentation.entity ? {
                        entity: {
                            id: effect.stepId,
                            label: presentation.entity,
                            resolvable: false,
                        },
                    } : {}),
                };
            }
            const activeTabName = deps.tabs.getActiveTab()?.runtimeTabId;
            const ref = workbenchEntities.register({
                ...presentation.entityBinding,
                ...(activeTabName ? {tabName: activeTabName} : {}),
            });
            return {
                verb: presentation.verb,
                entity: {
                    id: ref.entityId,
                    kind: ref.kind,
                    label: ref.label,
                    ...(ref.pageOrTab ? {pageOrTab: ref.pageOrTab} : {}),
                    ...(ref.revealTarget ? {revealTarget: ref.revealTarget} : {}),
                    resolvable: ref.resolvable,
                },
            };
        },
    });
    const resolveWorkbenchResources = () => {
        const workspace = deps.runStepsDeps.workspace();
        const entityRulesResolver = createDslEntityRulesResolver(
            workspace.entityRules.getProvider(workspace.workflow),
        );
        const checkpointProvider = workspace.checkpoint.getProvider(workspace.workflow);
        return createWorkbenchResourceService({
            workflow: workspace.workflow,
            ...(options.dataDir ? {dataDir: options.dataDir} : {}),
            validateCheckpointSource: (kind, name, source, stepResolves) => {
                try {
                    const resolveResolver = createDslResolveResolver(
                        workspace.workflow,
                        new Map([[name, {...stepResolves}]]),
                    );
                    const validation = validateDslSource(
                        source,
                        entityRulesResolver,
                        resolveResolver,
                        {allowFailureRoot: kind === 'recovery'},
                    );
                    const graphDiagnostics = validateDslCheckpointGraph(source, checkpointProvider, {
                        validateBody: ({checkpoint, source: bodySource, stepResolves: bodyResolves}) => validateDslSource(
                            bodySource,
                            entityRulesResolver,
                            createDslResolveResolver(
                                workspace.workflow,
                                new Map([[checkpoint.id, bodyResolves]]),
                            ),
                        ).diagnostics,
                    });
                    return {
                        valid: validation.diagnostics.length === 0 && graphDiagnostics.length === 0,
                        diagnostics: [...validation.diagnostics, ...graphDiagnostics].map((diagnostic) => ({
                            code: diagnostic.code,
                            message: diagnostic.message,
                        })),
                    };
                } catch (error) {
                    const typed = error as Error & {code?: unknown};
                    return {
                        valid: false,
                        diagnostics: [{
                            code: typeof typed.code === 'string' ? typed.code : 'ERR_DSL_PARSE',
                            message: error instanceof Error ? error.message : String(error),
                        }],
                    };
                }
            },
        });
    };
    const runner = createAgentExecutionRouter({
        baseline: baselineRunner,
        program: programRunner,
        defaultMode: 'program',
    });
    const service = createWorkspaceAgentService({
        workspaceName: deps.workspaceName,
        activity: deps.activity,
        portAllocator: deps.portAllocator,
        runner,
        dataDir: options.dataDir,
        security: options.security,
        host: options.service?.host,
        agentPath: options.service?.agentPath,
        healthPath: options.service?.healthPath,
        fixedPort: options.service && options.service.port > 0 ? options.service.port : undefined,
        retention: options.retention,
        interaction: options.interaction,
        ...(options.productDefaults === undefined ? {} : {productDefaults: options.productDefaults}),
        ...(options.productModelSettings === undefined ? {} : {productModelSettings: options.productModelSettings}),
        productActivateTaskTab: (tabName) => {
            if (!deps.tabs.hasTab(tabName)) {return false;}
            deps.tabs.setActiveTab(tabName);
            return true;
        },
        workbenchFactory: (manager) => createWorkbenchFacade({
            workspace: deps.workspaceName,
            manager,
            conversationStore,
            dataDir: options.dataDir,
            defaults: options.productDefaults,
            modelSettings: options.productModelSettings,
            ...((options.productModelSettings?.runtime ?? options.modelRuntime)
                ? {modelRuntime: options.productModelSettings?.runtime ?? options.modelRuntime}
                : {}),
            buildReadTools: createAgentBrowserReadTools(agentToolSpecs, agentToolHandlers),
            buildKnowledge: {
                library: workspaceLibrary,
                entityRules: lazyWorkspaceEntityRules(deps.workspaceName, deps.runStepsDeps),
            },
            modelConfigured: () => options.productModelSettings?.status().configured
                ?? Boolean(options.productDefaults?.provider && options.productDefaults.model),
            runService: savedAutomationRuns,
            resolveResourceService: resolveWorkbenchResources,
            entityService: workbenchEntities,
            currentTabName: () => deps.tabs.getActiveTab()?.runtimeTabId,
            activateTaskTab: (tabName) => {
                if (!deps.tabs.hasTab(tabName)) {return false;}
                deps.tabs.setActiveTab(tabName);
                return true;
            },
            resolveProgramServices: () => {
                const workspace = deps.runStepsDeps.workspace();
                return {
                    workflow: workspace.workflow,
                    checkpointProvider: workspace.checkpoint.getProvider(workspace.workflow),
                    entityRulesResolver: createDslEntityRulesResolver(workspace.entityRules.getProvider(workspace.workflow)),
                };
            },
        }),
        productLibrary: () => workspaceLibrary.list(),
        productSaveAutomation: programSaver,
        continuationRestorer: async (request, image) => {
            const restored = await programExecutor.restoreContinuation(image);
            if (!restored.ok) {return restored;}
            return {
                ok: true as const,
                result: await programRunner.restore(request, restored.start),
            };
        },
        log: (...args) => { getLogger('infra').info('[RPA:agent]', ...args); },
    });
    return {
        service,
        control: createAgentControl(service),
    };
};
