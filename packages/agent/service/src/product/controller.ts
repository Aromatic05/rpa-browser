import type {AgentExecutionMode, AgentRunRequest} from '@rpa/harness/execution';
import type {AgentProgramSaver} from '@rpa/harness/execution';
import type {AgentModelSettings} from '@rpa/harness/model';
import type {LibraryAssetSummary} from '@rpa/harness/library';
import type {SessionManager} from '@rpa/harness/session';
import {projectAgentTaskView} from './projection';
import {projectTaskDiagnostics} from './diagnostics';
import {createProductEventLog} from './events/log';
import {createProductEventProjection} from './events/projection';
import {isTerminalSessionState} from './task';
import {librarySummaryFrom} from './library';
import {decodeInteractionToken} from './token';
import type {
    AgentTaskView,
    ProductAnswerInput,
    ProductApproveInput,
    ProductBeginAuthoringInput,
    ProductBeginGuidanceInput,
    ProductChooseRecoveryInput,
    ProductConfigureModelInput,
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

export const PRODUCT_USER_ACTOR = 'product-user';

export class ProductCommandError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

export type ProductControllerOptions = Readonly<{
    manager: SessionManager;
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
    configureModel: (input: ProductConfigureModelInput) => Promise<ProductModelSetupStatus>;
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

const isStandaloneOwner = (owner: string): boolean =>
    owner === 'standalone_teach' || owner === 'standalone_annotate';

export const createProductController = (options: ProductControllerOptions): ProductController => {
    const manager = options.manager;
    const events = createProductEventLog(options.now);
    const eventProjection = createProductEventProjection({manager, events});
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
            throw new ProductCommandError('ERR_STALE', 'the interaction token is invalid or stale; refresh the task and review the updated interaction');
        }
        return decoded;
    };

    const requestWithDefaults = (input: ProductStartTaskInput): AgentRunRequest => {
        const dynamicDefaults = options.modelSettings?.defaults();
        const provider = input.provider ?? dynamicDefaults?.provider ?? options.defaults?.provider;
        const model = input.model ?? dynamicDefaults?.model ?? options.defaults?.model;
        if (!provider || !model) {
            throw new ProductCommandError('ERR_BAD_ARGS', 'provider/model defaults are not configured for the product task composer');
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
        const reservation = manager.activityReservation();
        const staticModelConfigured = Boolean(options.defaults?.provider && options.defaults.model);
        const activeView = reservation.owner === 'task' && reservation.ownerTaskId !== undefined
            ? viewFor(reservation.ownerTaskId)
            : undefined;
        return Object.freeze({
            workspace: options.workspace,
            modelConfigured: options.modelSettings?.status().configured
                ?? staticModelConfigured,
            reservation: {
                owner: reservation.owner,
                ...(reservation.ownerTaskId === undefined ? {} : {ownerTaskId: reservation.ownerTaskId}),
                ...(reservation.teachKind === undefined ? {} : {teachKind: reservation.teachKind}),
                humanControl: reservation.humanControl,
            },
            ...(activeView ? {activeTask: activeView} : {}),
        });
    };

    return {
        workspaceView,
        modelStatus: () => options.modelSettings?.status() ?? Object.freeze({
            configured: Boolean(options.defaults?.provider && options.defaults.model),
            credentialConfigured: false,
            ...(options.defaults?.provider ? {provider: options.defaults.provider} : {}),
            ...(options.defaults?.model ? {model: options.defaults.model} : {}),
        }),
        configureModel: async (input) => {
            if (!options.modelSettings) {
                throw new ProductCommandError('ERR_BAD_STATE', 'runtime model setup is not available');
            }
            try {
                return await options.modelSettings.configure(input);
            } catch (error) {
                throw new ProductCommandError(
                    'ERR_BAD_ARGS',
                    error instanceof Error ? error.message : 'model setup failed',
                );
            }
        },
        startTask: (input) => {
            if (input.prompt.trim().length === 0) {
                throw new ProductCommandError('ERR_BAD_ARGS', 'prompt must not be empty');
            }
            const tabName = input.tabName?.trim();
            if (tabName && options.activateTaskTab && !options.activateTaskTab(tabName)) {
                throw new ProductCommandError('ERR_STALE', 'the page that started this task is no longer available');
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
                throw new ProductCommandError('ERR_BAD_STATE', 'only a running task can be paused');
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
                throw new ProductCommandError('ERR_BAD_STATE', 'task is not a user-paused resumable task');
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
                throw new ProductCommandError('ERR_BAD_STATE', 'only a finished task can be retried');
            }
            const snapshot = manager.start(requestWithDefaults({prompt: previous.request.prompt}));
            sync();
            return viewFor(snapshot.sessionId)!;
        },
        saveAutomation: async (input) => {
            const name = input.name.trim();
            if (!name) {throw new ProductCommandError('ERR_BAD_ARGS', 'automation name must not be empty');}
            if (!options.saveAutomation) {
                throw new ProductCommandError('ERR_BAD_STATE', 'automation saving is not available on this workspace');
            }
            const snapshot = manager.status(input.taskId);
            if (!snapshot) {throw new ProductCommandError('ERR_NOT_FOUND', `task not found: ${input.taskId}`);}
            if (snapshot.state !== 'completed' || snapshot.result === null) {
                throw new ProductCommandError('ERR_BAD_STATE', 'only a completed task can be saved as an automation');
            }
            const program = [...(snapshot.result.programs ?? [])]
                .reverse()
                .find((candidate) => candidate.status === 'completed' && Object.keys(candidate.input).length === 0);
            if (!program) {
                throw new ProductCommandError(
                    'ERR_BAD_STATE',
                    'completed task has no directly runnable zero-input Program to save',
                );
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
                ? {kind: 'standalone_teach' as const, teachKind: input.teachKind}
                : {kind: 'standalone_annotate' as const};
            const acquired = manager.activityAcquire(owner);
            if (!acquired.ok) {
                throw new ProductCommandError(
                    'ERR_ACTIVITY_CONFLICT',
                    'the workspace is already owned by another activity; standalone authoring was not started',
                );
            }
            return workspaceView();
        },
        endAuthoring: () => {
            const current = manager.activityReservation();
            if (isStandaloneOwner(current.owner)) {
                // Reservation release matches on the owner kind; the recorded
                // teachKind is descriptive, not an ownership identity. A
                // Task-owned reservation is never released through here.
                const owner = current.owner === 'standalone_teach'
                    ? {kind: 'standalone_teach' as const, teachKind: 'demonstration' as const}
                    : {kind: 'standalone_annotate' as const};
                manager.activityRelease(owner);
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
                throw new ProductCommandError('ERR_NOT_FOUND', `task not found: ${taskId}`);
            }
            return events.eventsAfter(taskId, afterSeq);
        },
    };
};