import type {AgentExecutionMode, AgentRunRequest} from '@rpa/harness/execution';
import type {AgentProgramSaver} from '@rpa/harness/execution';
import type {AgentModelSettings} from '@rpa/harness/model';
import type {LibraryAssetSummary} from '@rpa/harness/library';
import {isTerminalSessionState, type SessionManager} from '@rpa/harness/session';
import type {WorkspaceActivityCoordinator} from '@rpa/shared/activity';
import {ProductFaultError} from '@rpa/shared/product';
import {projectAgentTaskView} from './projection';
import {projectTaskDiagnostics} from './diagnostics';
import {createProductEventLog} from './events/log';
import {createProductEventProjection} from './events/projection';
import {librarySummaryFrom} from './library';
import {decodeInteractionToken} from './token';
import {planExcel, type ExcelPlan, type ExcelRequest} from './excel_plan';
import type {
    AgentTaskView,
    ProductAnswerInput,
    ProductApproveInput,
    ProductBeginAuthoringInput,
    ProductBeginGuidanceInput,
    ProductChooseRecoveryInput,
    ProductConfigureModelInput,
    ProductModelTestResult,
    ProductTestModelInput,
    ProductDenyInput,
    ProductEndAuthoringInput,
    ProductEventsResponse,
    ProductPauseTaskInput,
    ProductRetryTaskInput,
    ProductModelSetupStatus,
    ProductResumeTaskInput,
    ProductReturnControlInput,
    ProductSaveAutomationInput,
    ProductSaveAutomationResult,
    ProductStartTaskInput,
    ProductStopTaskInput,
    ProductTaskDiagnostics,
    WorkspaceLibrarySummary,
    WorkspaceProductView,
} from './types';
import {productError} from './fault';

export const PRODUCT_USER_ACTOR = 'product-user';

export type ProductControllerOptions = Readonly<{
    manager: SessionManager;
    activity?: WorkspaceActivityCoordinator;
    workspace: string;
    defaults?: Readonly<{provider: string; model: string; executionMode?: AgentExecutionMode}>;
    modelSettings?: AgentModelSettings;
    /** Pins a newly started product task to the page that originated it. */
    activateTaskTab?: (tabName: string) => boolean;
    /** Real committed Library summaries; projected through the bounded product
     *  adapter. When absent, the Library endpoint truthfully reports unavailable. */
    library?: () => Promise<ReadonlyArray<LibraryAssetSummary>>;
    saveAutomation?: AgentProgramSaver;
    now?: () => number;
}>;

export type ProductTaskList = Readonly<{
    active: ReadonlyArray<AgentTaskView>;
    history: ReadonlyArray<AgentTaskView>;
}>;

export type ProductController = Readonly<{
    workspaceView: () => WorkspaceProductView;
    modelStatus: () => ProductModelSetupStatus;
    planExcel: (input: ExcelRequest) => Promise<ExcelPlan>;
    configureModel: (input: ProductConfigureModelInput) => Promise<ProductModelSetupStatus>;
    testModel: (input: ProductTestModelInput) => Promise<ProductModelTestResult>;
    startTask: (input: ProductStartTaskInput) => AgentTaskView;
    taskView: (taskId: string) => AgentTaskView | null;
    taskDiagnostics: (taskId: string) => ProductTaskDiagnostics | null;
    listTasks: () => ProductTaskList;
    pauseTask: (input: ProductPauseTaskInput) => AgentTaskView | null;
    resumeTask: (input: ProductResumeTaskInput) => Promise<AgentTaskView | null>;
    stopTask: (input: ProductStopTaskInput) => AgentTaskView | null;
    retryTask: (input: ProductRetryTaskInput) => AgentTaskView | null;
    saveAutomation: (input: ProductSaveAutomationInput) => Promise<ProductSaveAutomationResult>;
    approveTask: (input: ProductApproveInput) => Promise<AgentTaskView | null>;
    denyTask: (input: ProductDenyInput) => Promise<AgentTaskView | null>;
    answerTask: (input: ProductAnswerInput) => Promise<AgentTaskView | null>;
    chooseRecoveryTask: (input: ProductChooseRecoveryInput) => Promise<AgentTaskView | null>;
    beginGuidanceTask: (input: ProductBeginGuidanceInput) => AgentTaskView | null;
    returnControlTask: (input: ProductReturnControlInput) => Promise<AgentTaskView | null>;
    beginAuthoring: (input: ProductBeginAuthoringInput) => WorkspaceProductView;
    endAuthoring: (input: ProductEndAuthoringInput) => WorkspaceProductView;
    librarySummary: () => Promise<WorkspaceLibrarySummary | null>;
    events: (taskId: string, afterSeq: number) => ProductEventsResponse;
}>;

export const createProductController = (options: ProductControllerOptions): ProductController => {
    const manager = options.manager;
    const workspaceActivity = options.activity ?? manager.activity;
    const events = createProductEventLog(options.now);
    const eventProjection = createProductEventProjection({manager, activity: workspaceActivity, events});
    const sync = eventProjection.sync;

    const viewFor = (taskId: string): AgentTaskView | null => {
        const snapshot = manager.status(taskId);
        if (snapshot === null) {return null;}
        const interactions = manager.listInteractions(taskId) ?? [];
        const saveEligible = options.saveAutomation !== undefined
            && snapshot.state === 'completed'
            && (snapshot.result?.programs ?? []).some((program) =>
                program.status === 'completed' && Object.keys(program.input).length === 0);
        return projectAgentTaskView({
            taskId,
            snapshot,
            interactions,
            lastSeq: events.lastSeq(taskId),
            saveEligible,
        });
    };

    const requireToken = (token: string): {interactionId: string; revision: number} => {
        const decoded = decodeInteractionToken(token);
        if (!decoded) {
            throw productError('ERR_STALE', 'The interaction is out of date. Refresh the task and review the current request.');
        }
        return decoded;
    };

    const requestWithDefaults = (input: ProductStartTaskInput): AgentRunRequest => {
        const dynamicDefaults = options.modelSettings?.defaults();
        const provider = input.provider ?? dynamicDefaults?.provider ?? options.defaults?.provider;
        const model = input.model ?? dynamicDefaults?.model ?? options.defaults?.model;
        if (!provider || !model) {
            throw productError('ERR_BAD_ARGS', 'Model settings are required before starting a task.', 'model');
        }
        return {
            prompt: input.prompt.trim(),
            provider,
            model,
            ...(input.executionMode !== undefined
                ? {executionMode: input.executionMode}
                : options.defaults?.executionMode === undefined
                    ? {}
                    : {executionMode: options.defaults.executionMode}),
        };
    };

    const workspaceView = (): WorkspaceProductView => {
        sync();
        const activitySnapshot = workspaceActivity.read();
        const current = activitySnapshot.activity;
        const activityKind: WorkspaceProductView['activity']['kind'] = current?.kind ?? 'idle';
        const staticModelConfigured = Boolean(options.defaults?.provider && options.defaults.model);
        const activeView = current?.kind === 'agent' && current.ownerId !== undefined
            ? viewFor(current.ownerId)
            : undefined;
        return Object.freeze({
            workspace: options.workspace,
            modelConfigured: options.modelSettings?.status().configured
                ?? staticModelConfigured,
            activity: {
                revision: activitySnapshot.revision,
                kind: activityKind,
                ...(current?.phase === undefined ? {} : {phase: current.phase}),
                ...(current?.kind === 'agent' && current.ownerId !== undefined ? {ownerTaskId: current.ownerId} : {}),
                ...(current?.teachKind === undefined ? {} : {teachKind: current.teachKind as 'procedure' | 'recovery' | 'demonstration'}),
                humanControl: current?.humanControl ?? 'none',
            },
            ...(activeView ? {activeTask: activeView} : {}),
        });
    };

    return {
        workspaceView,
        planExcel: (input) => planExcel(options.modelSettings, input),
        modelStatus: () => options.modelSettings?.status() ?? Object.freeze({
            configured: Boolean(options.defaults?.provider && options.defaults.model),
            credentialConfigured: false,
            credentialHealth: 'missing' as const,
            invocationHealth: 'unknown' as const,
            ...(options.defaults?.provider ? {provider: options.defaults.provider} : {}),
            ...(options.defaults?.model ? {model: options.defaults.model} : {}),
        }),
        configureModel: async (input) => {
            if (!options.modelSettings) {
                throw productError('ERR_BAD_STATE', 'Model settings are not available in this workspace.', 'model');
            }
            try {
                return await options.modelSettings.configure(input);
            } catch (error) {
                if (error instanceof ProductFaultError) {throw error;}
                throw productError('ERR_BAD_ARGS', 'Model settings could not be saved.', 'model');
            }
        },
        testModel: async (input) => {
            if (!options.modelSettings) {
                throw productError('ERR_BAD_STATE', 'Model settings are not available in this workspace.', 'model');
            }
            try {
                return await options.modelSettings.test(input);
            } catch (error) {
                if (error instanceof ProductFaultError) {throw error;}
                throw productError('ERR_BAD_ARGS', error instanceof Error ? error.message : 'Model connection could not be tested.', 'model');
            }
        },
        startTask: (input) => {
            if (input.prompt.trim().length === 0) {
                throw productError('ERR_BAD_ARGS', 'Enter a task before starting it.');
            }
            const tabName = input.tabName?.trim();
            if (tabName && options.activateTaskTab && !options.activateTaskTab(tabName)) {
                throw productError('ERR_STALE', 'The page that started this task is no longer available.', 'workspace', {
                    suggestedActions: ['refresh'],
                });
            }
            const snapshot = manager.start(requestWithDefaults(input));
            sync();
            return viewFor(snapshot.sessionId)!;
        },
        taskView: (taskId) => {
            sync();
            return viewFor(taskId);
        },
        taskDiagnostics: (taskId) => {
            sync();
            const snapshot = manager.status(taskId);
            if (snapshot === null) {return null;}
            return projectTaskDiagnostics(snapshot, manager.report(taskId)?.report ?? null);
        },
        listTasks: () => {
            sync();
            const active: AgentTaskView[] = [];
            const history: AgentTaskView[] = [];
            for (const snapshot of manager.list()) {
                const view = viewFor(snapshot.sessionId);
                if (!view) {continue;}
                if (snapshot.state === 'running' || snapshot.state === 'paused') {
                    active.push(view);
                } else if (isTerminalSessionState(snapshot.state)) {
                    history.push(view);
                }
            }
            history.sort((left, right) => (right.endedAt ?? 0) - (left.endedAt ?? 0));
            return Object.freeze({active: Object.freeze(active), history: Object.freeze(history)});
        },
        pauseTask: (input) => {
            sync();
            const snapshot = manager.status(input.taskId);
            if (!snapshot) {return null;}
            if (snapshot.state !== 'running') {
                throw productError('ERR_BAD_STATE', 'Only a running task can be paused.');
            }
            manager.pause(input.taskId);
            sync();
            return viewFor(input.taskId);
        },
        resumeTask: async (input) => {
            sync();
            const snapshot = manager.status(input.taskId);
            if (!snapshot) {return null;}
            if (snapshot.state !== 'paused' || snapshot.result?.pausedByUser !== true || !snapshot.resumable) {
                throw productError('ERR_BAD_STATE', 'This task is not currently resumable.');
            }
            await manager.resume(input.taskId);
            sync();
            return viewFor(input.taskId);
        },
        stopTask: (input) => {
            sync();
            const snapshot = manager.cancel(input.taskId);
            if (!snapshot) {return null;}
            sync();
            return viewFor(input.taskId);
        },
        retryTask: (input) => {
            sync();
            const previous = manager.status(input.taskId);
            if (!previous) {return null;}
            if (!isTerminalSessionState(previous.state)) {
                throw productError('ERR_BAD_STATE', 'Only a finished task can be retried.');
            }
            const snapshot = manager.start(requestWithDefaults({prompt: previous.request.prompt}));
            sync();
            return viewFor(snapshot.sessionId)!;
        },
        saveAutomation: async (input) => {
            const name = input.name.trim();
            if (!name) {throw productError('ERR_BAD_ARGS', 'Enter a name for the Automation.');}
            if (!options.saveAutomation) {
                throw productError('ERR_BAD_STATE', 'Saving an Automation is not available in this workspace.', 'workspace');
            }
            const snapshot = manager.status(input.taskId);
            if (!snapshot) {throw productError('ERR_NOT_FOUND', 'The task is no longer available.');}
            if (snapshot.state !== 'completed' || snapshot.result === null) {
                throw productError('ERR_BAD_STATE', 'Only a completed task can be saved as an Automation.');
            }
            const program = [...(snapshot.result.programs ?? [])]
                .reverse()
                .find((candidate) => candidate.status === 'completed' && Object.keys(candidate.input).length === 0);
            if (!program) {
                throw productError('ERR_BAD_STATE', 'This task has no directly runnable zero-input Program to save.', 'program');
            }
            const saved = await options.saveAutomation({
                name,
                source: program.materializedSource ?? program.source,
            });
            if (saved.status === 'conflict') {
                return Object.freeze({saved: false, name, reason: 'conflict' as const});
            }
            return Object.freeze({saved: true, name: saved.name});
        },
        approveTask: async (input) => {
            const token = requireToken(input.interactionToken);
            const decided = await manager.approveInteraction(input.taskId, token.interactionId, token.revision, PRODUCT_USER_ACTOR);
            if (!decided) {return null;}
            sync();
            return viewFor(input.taskId);
        },
        denyTask: async (input) => {
            const token = requireToken(input.interactionToken);
            const decided = await manager.denyInteraction(
                input.taskId,
                token.interactionId,
                token.revision,
                PRODUCT_USER_ACTOR,
                input.reason.trim(),
                input.requestedAlternative?.trim(),
            );
            if (!decided) {return null;}
            sync();
            return viewFor(input.taskId);
        },
        answerTask: async (input) => {
            const token = requireToken(input.interactionToken);
            const decided = await manager.answerInteraction(input.taskId, token.interactionId, token.revision, PRODUCT_USER_ACTOR, input.value);
            if (!decided) {return null;}
            sync();
            return viewFor(input.taskId);
        },
        chooseRecoveryTask: async (input) => {
            const token = requireToken(input.interactionToken);
            const decided = await manager.chooseRecoveryInteraction(input.taskId, token.interactionId, token.revision, PRODUCT_USER_ACTOR, input.optionId);
            if (!decided) {return null;}
            sync();
            return viewFor(input.taskId);
        },
        beginGuidanceTask: (input) => {
            const token = requireToken(input.interactionToken);
            const decided = manager.beginGuidanceInteraction(input.taskId, token.interactionId, token.revision, PRODUCT_USER_ACTOR, input.mode);
            if (!decided) {return null;}
            sync();
            return viewFor(input.taskId);
        },
        returnControlTask: async (input) => {
            const token = requireToken(input.interactionToken);
            const decided = await manager.returnControlInteraction(
                input.taskId,
                token.interactionId,
                token.revision,
                PRODUCT_USER_ACTOR,
                input.mode,
                input.savedReference,
            );
            if (!decided) {return null;}
            sync();
            return viewFor(input.taskId);
        },
        beginAuthoring: (input) => {
            const owner = input.activity === 'teach'
                ? {kind: 'teach' as const, teachKind: input.teachKind, phase: 'setup' as const}
                : {kind: 'annotate' as const, phase: 'active' as const};
            const acquired = workspaceActivity.acquire(owner);
            if (!acquired.ok) {
                throw productError(
                    'ERR_ACTIVITY_CONFLICT',
                    'The workspace is already in use by another activity.',
                    'workspace',
                );
            }
            return workspaceView();
        },
        endAuthoring: () => {
            const current = workspaceActivity.read().activity;
            if (current?.kind === 'teach' || current?.kind === 'annotate') {
                workspaceActivity.release(current.activityId);
            }
            return workspaceView();
        },
        librarySummary: async () => {
            if (!options.library) {return null;}
            return librarySummaryFrom(await options.library());
        },
        events: (taskId, afterSeq) => {
            sync();
            if (manager.status(taskId) === null) {
                throw productError('ERR_NOT_FOUND', 'The task is no longer available.');
            }
            return events.eventsAfter(taskId, afterSeq);
        },
    };
};