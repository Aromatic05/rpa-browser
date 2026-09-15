/**
 * Product controller — the adapter between the real `/agent/product` backend
 * (via a `ProductBackendClient`) and the typed product surfaces. It maintains
 * the sanitized `WorkspaceProductView` (last-known projection is preserved when
 * the service is unreachable), owns the bounded event-cursor sync, and is the
 * only component that maps user intents onto backend commands. Components never
 * see raw request verbs or task/session/run identities.
 */
import type {
    ActivityEvent,
    AgentTaskView,
    AnnotateStage,
    AnnotateView,
    AutomationSaveState,
    BusinessArea,
    CommandPort,
    GuidanceMode,
    LibraryActionState,
    LibrarySummary,
    ProductOperationState,
    TaskControlTransition,
    TeachKind,
    TeachView,
    WorkspaceProductView,
} from "@rpa/ex-workbench/contracts";
import {
    ProductFaultError,
    productFailed,
    productFault,
    productRejected,
    productSucceeded,
    type ProductFault,
    type ProductFaultCategory,
    type ProductFaultOwner,
} from '@rpa/shared/product';
import {
    isTerminalStatus,
    sanitizeActivityEvent,
    sanitizeWorkspaceActivity,
    sanitizeWorkspaceView,
} from "@rpa/ex-workbench/shell";
import {sanitizeTaskView} from "@rpa/ex-workbench/shell";
import {
    type BackendEvent,
    type BackendTaskDiagnostics,
    type BackendTaskView,
    type BackendWorkspaceView,
    type ProductBackendClient,
    type WorkbenchBackendClient,
} from '../shared/product_transport.js';

const localProductFault = (
    code: string,
    category: ProductFaultCategory,
    message: string,
    owner: ProductFaultOwner = 'product',
    retryable = false,
): ProductFault => productFault({
    code,
    category,
    message,
    owner,
    retryable,
    suggestedActions: retryable ? ['retry'] : category === 'credential' ? ['open_settings'] : [],
});

const productFaultFor = (error: unknown, fallback: ProductFault): ProductFault =>
    error instanceof ProductFaultError ? error.fault : fallback;

const isTransportFailure = (error: unknown): boolean =>
    error instanceof ProductFaultError && error.fault.category === 'transport';

/** Coarse recorder state projected by the narrow checkpoint-recorder bridge. */
export type StructuredTeachSnapshot = {
    status: 'idle' | 'recording' | 'review';
    kind: TeachKind;
    stepCount: number;
    stepSummaries: string[];
    businessAreas: BusinessArea[];
    selectedSelector?: string;
};

/** Authoring action outcomes observed from the real recorder/annotator bridges. */
export type AuthoringActionNotice = {
    type: string;
    operation: ProductOperationState<null>;
    payload?: Record<string, unknown>;
    reply?: Record<string, unknown>;
};

export type ProductActionEvent = Readonly<{
    type: string;
    workspaceName?: string;
    payload?: unknown;
}>;

export type ProductAuthoringBridge = {
    beginStructuredTeach: (kind: 'procedure' | 'recovery', selector?: string) => void;
    stopStructuredTeach: () => void;
    saveStructuredTeach: () => Promise<boolean>;
    discardStructuredTeach: () => void;
    readStructuredTeachState: () => Promise<StructuredTeachSnapshot | null>;
    startDemonstration: () => void;
    stopDemonstration: () => void;
    saveDemonstration: (name: string) => Promise<boolean>;
    discardDemonstration: () => void;
    readDemonstrationState: () => Promise<{status: 'idle' | 'recording' | 'review'; stepCount: number} | null>;
    openAnnotator: (profileName?: string) => Promise<boolean>;
    closeAnnotator: () => void;
    /** Ends any linked (Task-owned) teach activity without touching the Task
     *  reservation: cancels an unsaved checkpoint recording and/or demo. */
    endLinkedTeach: () => void;
    runAutomation: (name: string) => Promise<boolean>;
    replayDemonstration: (name: string) => Promise<boolean>;
};

export type ProductControllerOptions = {
    client: ProductBackendClient;
    workspace: string;
    now?: () => number;
    /** Refresh cadence while a task is active (conservative, event-driven). */
    pollIntervalMs?: number;
    /** Slow housekeeping cadence while idle. */
    idlePollIntervalMs?: number;
    /** Backoff between automatic reconnect attempts while offline. */
    offlineRetryMs?: number;
    /** Bounded automatic reconnects before a manual Retry is required. */
    maxAutoReconnects?: number;
    authoring?: ProductAuthoringBridge;
    openModelSettings?: () => void;
    openInteractionConfirmation?: () => void;
};

export type ProductControllerHandle = {
    getView(): WorkspaceProductView;
    subscribe(handler: (view: WorkspaceProductView) => void): () => void;
    commands: CommandPort;
    workbench?: WorkbenchBackendClient;
    taskDiagnostics?: (taskId: string) => Promise<BackendTaskDiagnostics>;
    start(): void;
    stop(): void;
    /** One authoritative sync + event cursor pass. Exposed for tests/integration. */
    refresh(): Promise<void>;
    /** Re-observes durable Library artifacts after an out-of-band Workbench
     *  document commit, then publishes one authoritative workspace view. */
    refreshLibrary(): Promise<void>;
    /** Feeds one real recorder/annotator action outcome observed by the narrow
     *  content bridge into the authoring projection (never invented locally). */
    noteAuthoringAction(notice: AuthoringActionNotice): void;
    /** Truthful annotator canvas open/close signal from the existing session
     *  controller; never used to fabricate recording state. */
    noteAnnotateCanvas(open: boolean): void;
    /** Workbench Chat/Run lifecycles share this controller's single refresh
     *  scheduler even though they are not represented as legacy activeTask. */
    noteWorkbenchActivity(active: boolean): void;
    /** Asynchronous workspace Action events that complete operations whose
     *  start reply is not their terminal outcome (currently Replay). */
    noteActionEvent(action: ProductActionEvent): void;
};

const emptyLibrary = (): WorkspaceProductView['librarySummary'] => ({
    automations: [],
    procedures: [],
    recoveries: [],
    demonstrations: [],
    pageKnowledge: [],
});

const TERMINAL_STATUSES = new Set<string>(['completed', 'failed', 'cancelled', 'interrupted']);

const toHistoryEntry = (view: BackendTaskView): Record<string, unknown> => ({
    taskId: view.taskId,
    outcome: view.status,
    title: view.title,
    endedAt: typeof view.endedAt === 'number' ? view.endedAt : 0,
});

export const createProductController = (options: ProductControllerOptions): ProductControllerHandle => {
    const client = options.client;
    const now = options.now ?? (() => Date.now());
    const pollIntervalMs = options.pollIntervalMs ?? 400;
    const idlePollIntervalMs = options.idlePollIntervalMs ?? 8000;
    const offlineRetryMs = options.offlineRetryMs ?? 5000;
    const maxAutoReconnects = options.maxAutoReconnects ?? 3;

    type StandaloneAuthoring = {
        activity: 'teach' | 'annotate';
        teachKind?: TeachKind;
        recordingConfirmed: boolean;
        savedReference?: string;
        annotateCanvasOpen: boolean;
        annotateStage?: AnnotateStage;
        annotateDirty: boolean;
        annotateSavedSummary?: { profileName: string; entityCount?: number };
        operation?: ProductOperationState<null>;
    };
    type LinkedAuthoring = {
        taskId: string;
        mode: 'teach' | 'annotate';
        toolLaunched: boolean;
        savedReference?: string;
    };

    const state: {
        view: WorkspaceProductView;
        timelines: Map<string, ActivityEvent[]>;
        lastSeq: Map<string, number>;
        tookMode: { taskId: string; mode: GuidanceMode } | null;
        startFault: ProductFault | undefined;
        timer: ReturnType<typeof setTimeout> | null;
        running: boolean;
        failures: number;
        inFlight: boolean;
        refreshPending: boolean;
        authoring: StandaloneAuthoring | null;
        linked: LinkedAuthoring | null;
        library: LibrarySummary | undefined;
        libraryUnavailable: boolean;
        teachSnapshot: StructuredTeachSnapshot | null;
        teachPreview: boolean;
        demoReview: {stepCount: number} | null;
        demoStepCount: number;
        automationSave: AutomationSaveState | undefined;
        currentTaskId: string | undefined;
        taskControl: TaskControlTransition | undefined;
        historyDetail: AgentTaskView | undefined;
        libraryAction: LibraryActionState | undefined;
        workbenchActive: boolean;
    } = {
        view: {
            workspace: options.workspace,
            activity: {revision: 0, kind: 'idle', humanControl: 'none'},
            connection: 'disconnected',
            librarySummary: emptyLibrary(),
            history: [],
            reconnectAttempts: 0,
        },
        timelines: new Map(),
        lastSeq: new Map(),
        tookMode: null,
        startFault: undefined,
        timer: null,
        running: false,
        failures: 0,
        inFlight: false,
        refreshPending: false,
        authoring: null,
        linked: null,
        library: undefined,
        libraryUnavailable: false,
        teachSnapshot: null,
        teachPreview: false,
        demoReview: null,
        demoStepCount: 0,
        automationSave: undefined,
        currentTaskId: undefined,
        taskControl: undefined,
        historyDetail: undefined,
        libraryAction: undefined,
        workbenchActive: false,
    };

    const listeners = new Set<(view: WorkspaceProductView) => void>();
    const emit = (): void => {
        const snapshot = state.view;
        for (const listener of listeners) {
            listener(snapshot);
        }
    };

    const isOffline = (): boolean => state.view.connection !== 'connected';
    const hasActiveWork = (): boolean =>
        state.view.activity.kind !== 'idle'
        || Boolean(state.view.activeTask && !isTerminalStatus(state.view.activeTask.status))
        || state.workbenchActive;

    const setStartFault = (fault: ProductFault): void => {
        state.startFault = fault;
        state.view = { ...state.view, startFault: fault };
        emit();
    };

    const setTaskControl = (transition: TaskControlTransition | undefined): void => {
        state.taskControl = transition;
        state.view = {
            ...state.view,
            taskControl: transition,
        };
        emit();
    };

    const setLibraryAction = (action: LibraryActionState | undefined): void => {
        state.libraryAction = action;
        state.view = {...state.view, libraryAction: action};
        emit();
    };

    const noteReplayTerminalEvent = (action: ProductActionEvent): void => {
        if (action.workspaceName && action.workspaceName !== options.workspace) {return;}
        if (action.type !== 'play.completed' && action.type !== 'play.failed' && action.type !== 'play.canceled') {return;}
        const current = state.libraryAction;
        if (current?.kind !== 'demonstration' || current.operation.status !== 'pending') {return;}
        const payload = action.payload && typeof action.payload === 'object' && !Array.isArray(action.payload)
            ? action.payload as Record<string, unknown>
            : {};
        const source = typeof payload.source === 'string' ? payload.source : '';
        if (source !== current.name) {return;}
        if (action.type === 'play.completed') {
            setLibraryAction({...current, operation: productSucceeded(null)});
            return;
        }
        const message = typeof payload.message === 'string' && payload.message.trim()
            ? payload.message
            : action.type === 'play.canceled'
                ? 'Replay was canceled.'
                : 'Replay failed.';
        const code = typeof payload.code === 'string' && payload.code.trim()
            ? payload.code
            : action.type === 'play.canceled' ? 'ERR_CANCELED' : 'ERR_REPLAY_FAILED';
        const fault = localProductFault(code, 'precondition', message, 'authoring', true);
        setLibraryAction({
            ...current,
            operation: action.type === 'play.canceled' ? productRejected(fault) : productFailed(fault),
        });
    };

    const reconcileTaskControl = (task: AgentTaskView | undefined): TaskControlTransition | undefined => {
        const transition = state.taskControl;
        if (!transition || !task || isTerminalStatus(task.status)) {
            state.taskControl = undefined;
            return undefined;
        }
        if (transition === 'pausing' && task.status !== 'running') {
            state.taskControl = undefined;
            return undefined;
        }
        if (transition === 'resuming' && task.status !== 'paused') {
            state.taskControl = undefined;
            return undefined;
        }
        return transition;
    };

    const startFaultFor = (error: unknown): ProductFault => productFaultFor(
        error,
        localProductFault('ERR_INTERNAL', 'internal', 'The product action could not be completed.'),
    );

    const annotatorUnavailableFault = (): ProductFault => productFault({
        code: 'ERR_ANNOTATOR_UNAVAILABLE',
        category: 'unsupported',
        message: 'The Annotator could not be opened on this page.',
        retryable: false,
        suggestedActions: ['open_target_page'],
        owner: 'authoring',
    });

    const openAnnotator = async (profileName?: string): Promise<boolean> => {
        const authoring = options.authoring;
        if (!authoring) {
            setStartFault(localProductFault(
                'ERR_UNSUPPORTED',
                'unsupported',
                'Authoring tools are not available on this page.',
                'authoring',
            ));
            return false;
        }
        try {
            const opened = await authoring.openAnnotator(profileName);
            if (!opened) {
                setStartFault(annotatorUnavailableFault());
                return false;
            }
            state.startFault = undefined;
            return true;
        } catch (error) {
            setStartFault(startFaultFor(error));
            return false;
        }
    };

    const reopenActiveAnnotator = async (): Promise<void> => {
        const current = state.authoring;
        if (current?.activity !== 'annotate') {return;}
        const opened = await openAnnotator();
        if (state.authoring !== current) {return;}
        if (opened) {current.annotateCanvasOpen = true;}
        await syncOnce();
    };

    const bridge = (): ProductAuthoringBridge | undefined => options.authoring;

    const libraryRetryMs = Math.max(1_000, pollIntervalMs);
    let libraryLoadedOnce = false;
    let libraryRetryAt = 0;

    const resetAuthoringLocal = (): void => {
        state.authoring = null;
        state.teachSnapshot = null;
        state.demoReview = null;
        state.demoStepCount = 0;
    };

    const structuredKind = (kind: TeachKind | undefined): kind is 'procedure' | 'recovery' =>
        kind === 'procedure' || kind === 'recovery';

    const effectiveTeachKind = (authoring: StandaloneAuthoring): TeachKind | undefined =>
        authoring.teachKind
        ?? (state.teachSnapshot && state.teachSnapshot.status !== 'idle' ? state.teachSnapshot.kind : undefined)
        ?? (state.demoReview ? 'demonstration' : undefined);

    const buildTeachView = (): TeachView | undefined => {
        const authoring = state.authoring;
        if (!authoring && state.teachPreview && state.teachSnapshot) {
            const snapshot = state.teachSnapshot;
            return {
                teachKind: snapshot.kind,
                phase: 'setup',
                stepCount: 0,
                businessAreas: snapshot.businessAreas,
                unsavedAsset: false,
            };
        }
        if (authoring?.activity !== 'teach') {
            return undefined;
        }
        const teachKind = effectiveTeachKind(authoring);
        if (!teachKind) {
            return undefined;
        }
        if (structuredKind(teachKind)) {
            const snapshot = state.teachSnapshot;
            const phase: TeachView['phase'] = !snapshot || snapshot.status === 'idle'
                ? 'setup'
                : snapshot.status === 'recording'
                    ? 'recording'
                    : 'review';
            const stepSummaries = snapshot?.stepSummaries ?? [];
            return {
                teachKind,
                phase,
                stepCount: snapshot?.stepCount ?? 0,
                businessAreas: snapshot?.businessAreas ?? [],
                ...(snapshot?.selectedSelector ? {selectedBusinessArea: snapshot.selectedSelector} : {}),
                unsavedAsset: phase === 'recording' || phase === 'review',
                ...(authoring.operation ? {operation: authoring.operation} : {}),
                ...(phase === 'recording' && !authoring.recordingConfirmed ? {interrupted: true} : {}),
                ...(phase === 'review'
                    ? {
                        review: {
                            summary: `${String(snapshot?.stepCount ?? 0)} actions recorded`,
                            stepSummaries,
                            canSave: (snapshot?.stepCount ?? 0) > 0,
                        },
                    }
                    : {}),
            };
        }
        const phase: TeachView['phase'] = state.demoReview
            ? 'review'
            : authoring.recordingConfirmed
                ? 'recording'
                : 'setup';
        const stepCount = state.demoReview?.stepCount ?? state.demoStepCount;
        return {
            teachKind,
            phase,
            stepCount,
            businessAreas: [],
            unsavedAsset: phase === 'recording' || phase === 'review',
            ...(authoring.operation ? {operation: authoring.operation} : {}),
            ...(phase === 'review'
                ? {
                    review: {
                        summary: `${String(stepCount)} actions recorded`,
                        stepSummaries: [],
                        canSave: stepCount > 0,
                    },
                }
                : {}),
        };
    };

    const buildAnnotateView = (): AnnotateView | undefined => {
        const authoring = state.authoring;
        if (authoring?.activity !== 'annotate') {
            return undefined;
        }
        return {
            active: true,
            canvasOpen: authoring.annotateCanvasOpen,
            ...(authoring.annotateStage ? {stage: authoring.annotateStage} : {}),
            dirty: authoring.annotateDirty,
            ...(authoring.operation ? {operation: authoring.operation} : {}),
            ...(authoring.annotateSavedSummary ? {savedSummary: authoring.annotateSavedSummary} : {}),
        };
    };

    const publishAuthoringProjection = (): void => {
        const teach = buildTeachView();
        const annotate = buildAnnotateView();
        state.view = {
            ...state.view,
            authoring: teach || annotate
                ? {...(teach ? {teach} : {}), ...(annotate ? {annotate} : {})}
                : undefined,
        };
        emit();
    };

    const fetchLibrary = async (): Promise<void> => {
        try {
            const raw = await client.librarySummary();
            const merged = sanitizeWorkspaceView({
                workspace: options.workspace,
                activity: {revision: 0, kind: 'idle', humanControl: 'none'},
                librarySummary: raw,
            });
            state.library = merged.librarySummary;
            state.libraryUnavailable = false;
            libraryLoadedOnce = true;
            libraryRetryAt = 0;
        } catch (error) {
            libraryLoadedOnce = false;
            libraryRetryAt = now() + libraryRetryMs;
            if (error instanceof ProductFaultError && error.fault.code === 'ERR_LIBRARY_UNAVAILABLE') {
                state.libraryUnavailable = true;
                return;
            }
            // Connectivity/other failures keep the last-known library untouched.
        }
    };

    const syncTeachSnapshot = async (): Promise<void> => {
        const authoring = state.authoring;
        if (authoring?.activity !== 'teach') {
            state.teachSnapshot = null;
            state.demoReview = null;
            return;
        }
        const kind = authoring.teachKind;
        if (kind === 'demonstration') {
            await syncDemonstrationSnapshot(authoring);
            return;
        }
        try {
            state.teachSnapshot = (await bridge()?.readStructuredTeachState()) ?? null;
        } catch {
            // Keep the last-known recorder snapshot; never invent one.
        }
        if (!kind && (!state.teachSnapshot || state.teachSnapshot.status === 'idle')) {
            await syncDemonstrationSnapshot(authoring);
        }
    };

    const syncDemonstrationSnapshot = async (authoring: StandaloneAuthoring): Promise<void> => {
        try {
            const demo = (await bridge()?.readDemonstrationState()) ?? null;
            if (demo?.status === 'recording') {
                authoring.recordingConfirmed = true;
                state.demoStepCount = demo.stepCount;
                state.demoReview = null;
                return;
            }
            if (demo?.status === 'review' && demo.stepCount > 0) {
                state.demoStepCount = demo.stepCount;
                state.demoReview = { stepCount: demo.stepCount };
                return;
            }
            if (demo?.status === 'review') {
                state.demoStepCount = demo.stepCount;
                state.demoReview = { stepCount: demo.stepCount };
                return;
            }
            if (demo?.status === 'idle') {
                // The runtime reports nothing recorded (or capture is gone):
                // truthfully drop back to setup instead of a fake recording.
                authoring.recordingConfirmed = false;
                state.demoStepCount = 0;
                state.demoReview = null;
            }
        } catch {
            // Same: last-known only.
        }
    };

    /** Releases the standalone reservation for the finished activity. The
     *  outcome decides only whether the Library is re-observed afterwards. */
    const endAuthoringActivity = async (outcome: 'saved' | 'discarded'): Promise<void> => {
        resetAuthoringLocal();
        try {
            await client.endAuthoring(outcome);
            if (outcome === 'saved') {
                await fetchLibrary();
            }
        } catch (error) {
            if (isTransportFailure(error)) {
                applyDisconnected();
                return;
            }
        }
        await syncOnce();
    };

    const handleAuthoringNotice = (notice: AuthoringActionNotice): void => {
        const { type, operation, payload, reply } = notice;
        const authoring = state.authoring;
        const linked = state.linked;
        if (operation.status === 'pending') {
            if (authoring) {
                authoring.operation = operation;
                publishAuthoringProjection();
            }
            return;
        }
        if (operation.status === 'rejected' || operation.status === 'failed') {
            if ((type === 'record.start' || type === 'checkpoint.record.start')
                && authoring?.activity === 'teach') {
                setStartFault(operation.fault);
                void endAuthoringActivity('discarded');
            } else if (authoring) {
                authoring.operation = operation;
                publishAuthoringProjection();
            } else if (linked) {
                setStartFault(operation.fault);
            }
            return;
        }
        if (authoring) {
            authoring.operation = operation;
            publishAuthoringProjection();
        }
        if (state.startFault?.owner === 'authoring') {state.startFault = undefined;}
        if (type === 'checkpoint.record.start' || type === 'record.start') {
            if (authoring?.activity === 'teach') {
                authoring.recordingConfirmed = true;
                if (type === 'record.start') {state.demoStepCount = 0;}
            }
            return;
        }
        if (type === 'checkpoint.record.stop') {
            if (authoring?.activity === 'teach' && structuredKind(authoring.teachKind)) {
                state.demoReview = null;
            }
            return;
        }
        if (type === 'record.stop') {
            if (authoring?.activity === 'teach' && authoring.teachKind === 'demonstration') {
                const stepCount = typeof reply?.stepCount === 'number' ? reply.stepCount : state.demoStepCount;
                state.demoStepCount = stepCount;
                state.demoReview = { stepCount };
            }
            return;
        }
        if (type === 'checkpoint.record.save') {
            const kind = payload?.kind === 'recovery' ? 'recovery' : 'procedure';
            // The real reply is {saved, checkpointId, name, stepCount};
            // checkpointId is the stable artifact identity (the display name is
            // not used for linkage).
            const checkpointId = typeof reply?.checkpointId === 'string' ? reply.checkpointId : undefined;
            const savedReference = checkpointId ? `${kind}:${checkpointId}` : undefined;
            if (authoring?.activity === 'teach') {
                void endAuthoringActivity('saved');
            } else if (linked?.mode === 'teach') {
                linked.savedReference = savedReference;
            }
            return;
        }
        if (type === 'checkpoint.record.cancel') {
            if (authoring?.activity === 'teach') {
                void endAuthoringActivity('discarded');
            }
            return;
        }
        if (type === 'record.save') {
            if (authoring?.activity === 'teach') {
                void endAuthoringActivity('saved');
            } else if (linked?.mode === 'teach') {
                const name = typeof reply?.recordingName === 'string' ? reply.recordingName : undefined;
                linked.savedReference = name ? `demonstration:${name}` : 'demonstration';
            }
            return;
        }
        if (type === 'record.clear') {
            if (authoring?.activity === 'teach') {
                void endAuthoringActivity('discarded');
            }
            return;
        }
        if (type === 'entity_rules.annotator.open') {
            if (authoring?.activity === 'annotate') {
                authoring.annotateCanvasOpen = true;
                authoring.annotateStage = 'scope';
            }
            return;
        }
        if (type === 'entity_rules.annotator.pick') {
            if (authoring?.activity === 'annotate') {
                authoring.annotateStage = 'scope';
                authoring.annotateDirty = true;
            }
            return;
        }
        if (type === 'entity_rules.annotator.recognize') {
            if (authoring?.activity === 'annotate') {
                authoring.annotateStage = 'recognize';
            }
            return;
        }
        if (type === 'entity_rules.annotator.apply') {
            if (authoring?.activity === 'annotate') {
                authoring.annotateStage = 'edit';
                authoring.annotateDirty = true;
            }
            return;
        }
        if (type === 'entity_rules.annotator.check') {
            if (authoring?.activity === 'annotate') {
                authoring.annotateStage = 'review';
            }
            return;
        }
        if (type === 'entity_rules.annotator.save') {
            if (authoring?.activity === 'annotate' || linked?.mode === 'annotate') {
                // Real canvas-v1 protocol: the request carries `canvasDraft`
                // (no `draft`), and the authoritative saved identity is the
                // reply's `profileName`. entityCount only comes from the real
                // canvas draft when present; otherwise it stays unknown.
                const savedProfile = typeof reply?.profileName === 'string' ? reply.profileName : undefined;
                const canvasDraft = isRecord(payload?.canvasDraft) ? payload.canvasDraft : undefined;
                const entityCount = canvasDraft && Array.isArray(canvasDraft.entities)
                    ? canvasDraft.entities.length
                    : undefined;
                if (authoring?.activity === 'annotate') {
                    authoring.annotateDirty = false;
                    if (savedProfile) {
                        authoring.annotateSavedSummary = {
                            profileName: savedProfile,
                            ...(entityCount === undefined ? {} : { entityCount }),
                        };
                        authoring.savedReference = `page_knowledge:${savedProfile}`;
                    }
                    // The standalone canvas action is explicitly “save and
                    // exit”: once the real save succeeds, release the product
                    // reservation immediately. Task-linked annotation keeps
                    // the Task reservation and only returns its saved ref.
                    void endAuthoringActivity('saved');
                }
                if (linked?.mode === 'annotate' && savedProfile) {
                    linked.savedReference = `page_knowledge:${savedProfile}`;
                }
            }
            return;
        }
    };

    const syncActiveTaskEvents = async (rawTask: BackendTaskView): Promise<void> => {
        const taskId = typeof rawTask.taskId === 'string' ? rawTask.taskId : '';
        if (!taskId) {
            return;
        }
        if (!state.timelines.has(taskId) || !state.lastSeq.has(taskId)) {
            try {
                const full = await client.events(taskId, 0);
                state.lastSeq.set(taskId, full.nextSeq);
                state.timelines.set(taskId, sanitizeEvents(full.events));
            } catch {
                state.timelines.set(taskId, []);
                state.lastSeq.set(taskId, typeof rawTask.lastSeq === 'number' ? rawTask.lastSeq : 0);
            }
            return;
        }
        const after = state.lastSeq.get(taskId) ?? 0;
        try {
            const response = await client.events(taskId, after);
            if (response.gap) {
                const rebuilt = await client.events(taskId, 0);
                state.lastSeq.set(taskId, rebuilt.nextSeq);
                state.timelines.set(taskId, sanitizeEvents(rebuilt.events));
                return;
            }
            if (response.events.length > 0) {
                const existing = state.timelines.get(taskId) ?? [];
                state.timelines.set(taskId, [...existing, ...sanitizeEvents(response.events)]);
                state.lastSeq.set(taskId, response.nextSeq);
            }
        } catch {
            // The next full sync refreshes the authoritative task projection.
        }
    };

    const applyTookMode = (task: AgentTaskView): void => {
        const interaction = task.interaction;
        const active = interaction?.kind === 'takeover' && interaction.stage === 'active';
        if (!active) {
            if (state.tookMode?.taskId === task.taskId) {
                state.tookMode = null;
            }
            return;
        }
        if (interaction.activeMode || state.tookMode?.taskId !== task.taskId) {
            return;
        }
        if (interaction.guidanceModes.includes(state.tookMode.mode)) {
            interaction.activeMode = state.tookMode.mode;
        }
    };

    /** Requirement: linked guidance reuses the Task reservation and launches
     *  the existing human tool — it never acquires a second reservation. */
    const launchLinkedTool = (task: AgentTaskView): void => {
        const linked = state.linked;
        if (linked?.taskId !== task.taskId || linked.toolLaunched) {
            return;
        }
        const interaction = task.interaction;
        if (interaction?.kind !== 'takeover' || interaction.stage !== 'active') {
            return;
        }
        const activeMode = interaction.activeMode ?? state.tookMode?.mode;
        if (!activeMode) {
            return;
        }
        linked.toolLaunched = true;
        const authoring = bridge();
        if (!authoring) {
            return;
        }
        if (linked.mode === 'teach' && activeMode === 'teach') {
            const kind = interaction.teachKind === 'demonstration'
                ? 'demonstration'
                : interaction.teachKind === 'recovery'
                    ? 'recovery'
                    : 'procedure';
            if (kind === 'demonstration') {
                authoring.startDemonstration();
            } else {
                authoring.beginStructuredTeach(kind);
            }
            return;
        }
        if (linked.mode === 'annotate' && activeMode === 'annotate') {
            void authoring.openAnnotator();
        }
    };

    const applyConnected = (
        rawWorkspace: BackendWorkspaceView,
        rawActive: Record<string, unknown> | undefined,
        historyRaw: unknown[] | undefined,
    ): void => {
        const taskId = isRecord(rawActive) && typeof rawActive.taskId === 'string' ? rawActive.taskId : undefined;
        const record = {
            workspace: rawWorkspace.workspace,
            modelConfigured: rawWorkspace.modelConfigured,
            activity: rawWorkspace.activity,
            ...(taskId ? { activeTask: rawActive } : {}),
            history: historyRaw ?? [],
            connection: 'connected',
            reconnectAttempts: 0,
            lastKnownAt: now(),
            ...(state.startFault ? { startFault: state.startFault } : {}),
        };
        const sanitized = sanitizeWorkspaceView(record);
        if (sanitized.activeTask) {
            const targetTaskId = taskId ?? sanitized.activeTask.taskId;
            sanitized.activeTask.timeline = state.timelines.get(targetTaskId) ?? [];
            applyTookMode(sanitized.activeTask);
            launchLinkedTool(sanitized.activeTask);
        }
        // The authoring projection is assembled from real bridge snapshots and
        // the canonical WorkspaceActivity; it is never a locally invented owner.
        const teach = buildTeachView();
        const annotate = buildAnnotateView();
        sanitized.authoring = teach || annotate
            ? { ...(teach ? { teach } : {}), ...(annotate ? { annotate } : {}) }
            : undefined;
        sanitized.libraryUnavailable = state.libraryUnavailable || undefined;
        if (state.library) {
            sanitized.librarySummary = state.library;
        }
        if (state.automationSave) {
            sanitized.automationSave = state.automationSave;
        }
        if (state.historyDetail) {
            sanitized.historyDetail = state.historyDetail;
        }
        if (state.libraryAction) {
            sanitized.libraryAction = state.libraryAction;
        }
        const taskControl = reconcileTaskControl(sanitized.activeTask);
        if (taskControl) {
            sanitized.taskControl = taskControl;
        }
        // A workspace-conflict start fault is only truthful while the workspace
        // is still occupied; clear it as soon as the projection returns to idle.
        if (
            state.startFault?.owner === 'workspace'
            && state.startFault.category === 'conflict'
            && sanitized.activity.kind === 'idle'
            && sanitized.activeTask === undefined
        ) {
            state.startFault = undefined;
        }
        if (state.startFault) {
            sanitized.startFault = state.startFault;
        }
        state.failures = 0;
        state.view = sanitized;
        emit();
        scheduleNext();
    };

    const applyDisconnected = (): void => {
        state.failures += 1;
        state.taskControl = undefined;
        state.view = {
            ...state.view,
            taskControl: undefined,
            connection: 'disconnected',
            lastKnownAt: now(),
            reconnectAttempts: state.failures,
        };
        emit();
        scheduleNext();
    };

    const scheduleNext = (): void => {
        if (!state.running) {
            return;
        }
        if (state.timer) {
            clearTimeout(state.timer);
            state.timer = null;
        }
        if (isOffline()) {
            if (state.failures >= maxAutoReconnects) {
                return; // bounded automatic attempts exhausted; manual Retry only
            }
            state.timer = setTimeout(() => { void syncOnce(); }, offlineRetryMs);
            return;
        }
        state.timer = setTimeout(
            () => { void syncOnce(); },
            hasActiveWork() ? pollIntervalMs : idlePollIntervalMs,
        );
    };

    /** Activity-driven adoption: a reloaded surface takes over the backend
     *  Activity truthfully; when the backend no longer owns an authoring
     *  activity, the local activity state is cleared, never carried over. */
    const adoptActivity = (rawActivity: unknown): void => {
        const activity = sanitizeWorkspaceActivity(rawActivity);
        if (activity.kind === 'teach') {
            if (state.authoring?.activity !== 'teach') {
                state.authoring = {
                    activity: 'teach',
                    ...(activity.teachKind ? { teachKind: activity.teachKind } : {}),
                    recordingConfirmed: activity.phase === 'recording',
                    annotateCanvasOpen: false,
                    annotateDirty: false,
                };
            } else {
                if (!state.authoring.teachKind && activity.teachKind) {
                    state.authoring.teachKind = activity.teachKind;
                }
                state.authoring.recordingConfirmed = activity.phase === 'recording';
            }
        } else if (activity.kind === 'annotate') {
            if (state.authoring?.activity !== 'annotate') {
                state.authoring = {
                    activity: 'annotate',
                    recordingConfirmed: false,
                    annotateCanvasOpen: false,
                    annotateDirty: false,
                };
            }
        } else if (state.authoring) {
            resetAuthoringLocal();
        }
        if (activity.kind !== 'agent') {
            state.linked = null;
        }
    };

    const syncOnce = async (): Promise<void> => {
        if (state.inFlight) {
            state.refreshPending = true;
            return;
        }
        state.inFlight = true;
        try {
            const rawWorkspace = await client.workspaceView();
            let rawActive = isRecord(rawWorkspace.activeTask) ? rawWorkspace.activeTask : undefined;
            if (rawActive && typeof rawActive.taskId === 'string') {
                state.currentTaskId = rawActive.taskId;
            } else if (state.currentTaskId) {
                try {
                    rawActive = await client.taskView(state.currentTaskId);
                } catch (error) {
                    if (error instanceof ProductFaultError && error.fault.code === 'ERR_NOT_FOUND') {
                        state.currentTaskId = undefined;
                    }
                }
            }
            if (rawActive) {
                await syncActiveTaskEvents(rawActive);
            }
            adoptActivity(rawWorkspace.activity);
            if (state.authoring?.activity === 'teach') {
                await syncTeachSnapshot();
            }
            if (!libraryLoadedOnce && now() >= libraryRetryAt) {
                await fetchLibrary();
            }
            let historyRaw: unknown[] | undefined;
            // History only changes at terminal boundaries; skip the extra list
            // call while a non-terminal task actively runs.
            const rawStatus = rawActive && typeof rawActive.status === 'string' ? rawActive.status : '';
            const terminal = rawActive ? TERMINAL_STATUSES.has(rawStatus) : false;
            if (!rawActive || terminal) {
                try {
                    const listed = await client.listTasks();
                    historyRaw = listed.history.map(toHistoryEntry);
                } catch {
                    historyRaw = undefined;
                }
            }
            applyConnected(rawWorkspace, rawActive, historyRaw);
        } catch (error) {
            if (isTransportFailure(error)) {
                applyDisconnected();
            } else {
                // Non-connectivity failure: keep the last-known projection
                // unchanged; never fabricate an empty connected view.
                state.view = { ...state.view, lastKnownAt: now() };
                emit();
            }
        } finally {
            state.inFlight = false;
            if (state.refreshPending) {
                state.refreshPending = false;
                void syncOnce();
            }
        }
    };

    const activeInteraction = (): { taskId: string; token: string } | null => {
        const task = state.view.activeTask;
        const interaction = task?.interaction;
        if (!task || !interaction) {
            return null;
        }
        return { taskId: task.taskId, token: interaction.interactionToken };
    };

    const decide = async (run: (target: { taskId: string; token: string }) => Promise<BackendTaskView>): Promise<void> => {
        const target = activeInteraction();
        if (!target) {
            return;
        }
        try {
            await run(target);
            await syncOnce();
        } catch (error) {
            if (isTransportFailure(error)) {
                applyDisconnected();
                return;
            }
            if (error instanceof ProductFaultError && error.fault.category === 'stale') {
                // The token no longer matches the current interaction: refresh the
                // authoritative projection and never auto-retry a stale resolution.
                await syncOnce();
                return;
            }
            await syncOnce().catch(() => undefined);
        }
    };

    const runLibraryAction = (
        kind: LibraryActionState['kind'],
        name: string,
        operation: ((name: string) => Promise<boolean>) | undefined,
    ): void => {
        const cleanName = name.trim();
        if (!cleanName || state.view.connection !== 'connected' || state.view.activity.kind !== 'idle') {return;}
        if (!operation) {
            setLibraryAction({
                kind,
                name: cleanName,
                operation: productRejected(localProductFault(
                    'ERR_UNSUPPORTED',
                    'unsupported',
                    'This action is not available on this page.',
                    kind === 'demonstration' ? 'authoring' : 'run',
                )),
            });
            return;
        }
        setLibraryAction({kind, name: cleanName, operation: {status: 'pending'}});
        void (async () => {
            try {
                const started = await operation(cleanName);
                setLibraryAction(started
                    ? kind === 'demonstration'
                        ? {kind, name: cleanName, operation: {status: 'pending'}}
                        : {kind, name: cleanName, operation: productSucceeded(null)}
                    : {kind, name: cleanName, operation: productFailed(localProductFault(
                        'ERR_OPERATION_NOT_STARTED',
                        'internal',
                        'The action could not be started.',
                        kind === 'demonstration' ? 'authoring' : 'run',
                    ))});
            } catch (error) {
                setLibraryAction({
                    kind,
                    name: cleanName,
                    operation: productFailed(startFaultFor(error)),
                });
            }
            await syncOnce();
        })();
    };

    const commands: CommandPort = {
        startTask: (prompt) => {
            const value = prompt.trim();
            if (value.length === 0) {
                return;
            }
            void (async () => {
                try {
                    const rawTask = await client.startTask(value);
                    const taskId = typeof rawTask.taskId === 'string' ? rawTask.taskId : '';
                    if (taskId) {
                        state.currentTaskId = taskId;
                        state.timelines.set(taskId, []);
                        state.lastSeq.set(
                            taskId,
                            typeof rawTask.lastSeq === 'number' ? rawTask.lastSeq : 0,
                        );
                    }
                    state.startFault = undefined;
                } catch (error) {
                    setStartFault(startFaultFor(error));
                }
                await syncOnce();
            })();
        },
        pauseTask: () => {
            const task = state.view.activeTask;
            if (task?.status !== 'running' || state.taskControl) {return;}
            setTaskControl('pausing');
            void (async () => {
                try {
                    await client.pauseTask(task.taskId);
                } catch (error) {
                    if (isTransportFailure(error)) {
                        applyDisconnected();
                        return;
                    }
                    setTaskControl(undefined);
                }
                await syncOnce();
            })();
        },
        resumeTask: () => {
            const task = state.view.activeTask;
            if (task?.status !== 'paused' || state.taskControl) {return;}
            setTaskControl('resuming');
            void (async () => {
                try {
                    await client.resumeTask(task.taskId);
                } catch (error) {
                    if (isTransportFailure(error)) {
                        applyDisconnected();
                        return;
                    }
                    setTaskControl(undefined);
                }
                await syncOnce();
            })();
        },
        stopTask: () => {
            const task = state.view.activeTask;
            if (!task || isTerminalStatus(task.status) || state.taskControl === 'stopping') {
                return;
            }
            setTaskControl('stopping');
            void (async () => {
                try {
                    await client.stopTask(task.taskId);
                } catch (error) {
                    if (isTransportFailure(error)) {
                        applyDisconnected();
                        return;
                    }
                    setTaskControl(undefined);
                }
                await syncOnce();
            })();
        },
        retryTask: (taskId) => {
            if (!taskId || state.view.activity.kind !== 'idle') {return;}
            state.historyDetail = undefined;
            void (async () => {
                try {
                    const rawTask = await client.retryTask(taskId);
                    const newTaskId = typeof rawTask.taskId === 'string' ? rawTask.taskId : '';
                    if (newTaskId) {
                        state.currentTaskId = newTaskId;
                        state.timelines.set(newTaskId, []);
                        state.lastSeq.set(newTaskId, typeof rawTask.lastSeq === 'number' ? rawTask.lastSeq : 0);
                    }
                    state.startFault = undefined;
                } catch (error) {
                    setStartFault(startFaultFor(error));
                }
                await syncOnce();
            })();
        },
        openHistoryTask: (taskId) => {
            void (async () => {
                try {
                    const detail = sanitizeTaskView(await client.taskView(taskId));
                    if (detail && isTerminalStatus(detail.status)) {
                        state.historyDetail = detail;
                        state.view = {...state.view, historyDetail: detail};
                        emit();
                    }
                } catch {
                    state.historyDetail = undefined;
                }
            })();
        },
        closeHistoryTask: () => {
            state.historyDetail = undefined;
            state.view = {...state.view, historyDetail: undefined};
            emit();
        },
        approve: () => {
            void decide(({ taskId, token }) => client.approve(taskId, token));
        },
        deny: (reason, requestedAlternative) => {
            if (!reason.trim()) {
                return; // deny requires a reason (enforced by the surface too)
            }
            void decide(({ taskId, token }) =>
                client.deny(taskId, token, reason.trim(), requestedAlternative?.trim()),
            );
        },
        answerClarification: (value) => {
            void decide(({ taskId, token }) => client.answer(taskId, token, value));
        },
        chooseRecovery: (optionId) => {
            void decide(({ taskId, token }) => client.chooseRecovery(taskId, token, optionId));
        },
        beginHumanGuidance: (mode) => {
            const target = activeInteraction();
            if (!target) {
                return;
            }
            state.tookMode = { taskId: target.taskId, mode };
            if (mode === 'teach' || mode === 'annotate') {
                // Linked guidance reuses the Task reservation; it never begins
                // a standalone authoring activity.
                state.linked = { taskId: target.taskId, mode, toolLaunched: false };
            }
            void decide(({ taskId, token }) => client.beginGuidance(taskId, token, mode));
        },
        returnControl: () => {
            const task = state.view.activeTask;
            const interaction = task?.interaction;
            if (interaction?.kind !== 'takeover') {
                return;
            }
            const mode = interaction.activeMode ?? 'manual';
            void decide(async ({ taskId, token }) => {
                const linked = state.linked;
                const authoring = options.authoring;
                if (linked?.taskId === taskId && authoring) {
                    if (linked.mode === 'teach') {
                        authoring.endLinkedTeach();
                    } else {
                        authoring.closeAnnotator();
                    }
                }
                const savedReference = linked?.taskId === taskId ? linked.savedReference : undefined;
                const updated = await client.returnControl(taskId, token, mode, savedReference);
                state.tookMode = null;
                state.linked = null;
                return updated;
            });
        },
        reconnect: () => {
            state.failures = 0;
            void syncOnce();
        },
        openTeach: () => {
            void (async () => {
                state.teachPreview = true;
                try {
                    const snapshot = await bridge()?.readStructuredTeachState();
                    if (snapshot) {state.teachSnapshot = snapshot;}
                } catch {
                    // The surface simply shows no areas; nothing is invented.
                }
                await syncOnce();
            })();
        },
        openAnnotate: () => {
            const authoring = state.authoring;
            if (authoring?.activity === 'annotate') {
                void reopenActiveAnnotator();
                return;
            }
            void beginStandalone({ activity: 'annotate' });
        },
        closeAnnotate: () => {
            if (state.authoring?.activity !== 'annotate') {
                return;
            }
            void (async () => {
                options.authoring?.closeAnnotator();
                await endAuthoringActivity(state.authoring?.savedReference ? 'saved' : 'discarded');
            })();
        },
        openCurrentActivity: () => {
            const authoring = state.authoring;
            if (authoring?.activity === 'annotate' && !authoring.annotateCanvasOpen) {
                void reopenActiveAnnotator();
            }
        },
        startTeach: (kind, businessArea) => {
            void beginStandalone(
                kind === 'demonstration'
                    ? { activity: 'teach', teachKind: 'demonstration' }
                    : { activity: 'teach', teachKind: kind },
                kind === 'demonstration' ? undefined : businessArea,
            );
        },
        stopTeach: () => {
            const authoring = state.authoring;
            if (authoring?.activity !== 'teach') {
                return;
            }
            if (structuredKind(authoring.teachKind ?? state.teachSnapshot?.kind)) {
                options.authoring?.stopStructuredTeach();
            } else {
                options.authoring?.stopDemonstration();
            }
            void syncOnce();
        },
        saveTeach: (name) => {
            const authoring = state.authoring;
            if (authoring?.activity !== 'teach') {
                return;
            }
            void (async () => {
                const bridge = options.authoring;
                if (!bridge) {return;}
                let saved: boolean;
                if (structuredKind(authoring.teachKind ?? state.teachSnapshot?.kind)) {
                    saved = await bridge.saveStructuredTeach();
                } else {
                    const recordingName = name?.trim() ?? '';
                    if (!recordingName) {return;}
                    saved = await bridge.saveDemonstration(recordingName);
                }
                if (saved) {
                    await endAuthoringActivity('saved');
                } else {
                    await syncOnce();
                }
            })();
        },
        discardTeach: () => {
            const authoring = state.authoring;
            if (authoring?.activity !== 'teach') {
                return;
            }
            const structured = structuredKind(authoring.teachKind ?? state.teachSnapshot?.kind);
            const unsaved = state.view.authoring?.teach?.unsavedAsset === true;
            if (structured) {
                options.authoring?.discardStructuredTeach();
            } else {
                options.authoring?.discardDemonstration();
            }
            if (!unsaved) {
                // Nothing was recorded (setup phase): the tool's cancel is a
                // no-op on the backend, so release the reservation directly.
                void endAuthoringActivity('discarded');
                return;
            }
            void syncOnce();
        },
        newTask: () => {
            state.automationSave = undefined;
            state.currentTaskId = undefined;
            state.historyDetail = undefined;
            state.startFault = undefined;
            state.view = {
                ...state.view,
                activeTask: undefined,
                historyDetail: undefined,
                automationSave: undefined,
                startFault: undefined,
            };
            emit();
        },
        saveAutomation: (name) => {
            const task = state.view.activeTask;
            const cleanName = name.trim();
            if (task?.status !== 'completed' || task.result?.saveEligible !== true || !cleanName) {return;}
            state.automationSave = {name: cleanName, operation: {status: 'pending'}};
            state.view = {...state.view, automationSave: state.automationSave};
            emit();
            void (async () => {
                try {
                    const saved = await client.saveAutomation(task.taskId, cleanName);
                    state.automationSave = saved.saved
                        ? {name: saved.name, operation: productSucceeded({name: saved.name})}
                        : {name: saved.name, operation: productRejected(localProductFault(
                            'ERR_CONFLICT',
                            'conflict',
                            'An Automation with this name already exists.',
                            'program',
                        ))};
                    if (saved.saved) {await fetchLibrary();}
                } catch (error) {
                    state.automationSave = {
                        name: cleanName,
                        operation: productFailed(startFaultFor(error)),
                    };
                }
                await syncOnce();
            })();
        },
        runAutomation: (name) => {
            runLibraryAction('automation', name, options.authoring?.runAutomation);
        },
        replayDemonstration: (name) => {
            runLibraryAction('demonstration', name, options.authoring?.replayDemonstration);
        },
        editPageKnowledge: (ref) => {
            void beginStandalone({ activity: 'annotate' }, undefined, ref.profileName);
        },
        openModelSettings: () => {options.openModelSettings?.();},
        openInteractionConfirmation: () => {options.openInteractionConfirmation?.();},
    };

    /** Begins a standalone authoring activity: the backend Activity first,
     *  then the existing human tool. Conflicts are surfaced, never queued. */
    const beginStandalone = async (
        input: {activity: 'annotate'} | {activity: 'teach'; teachKind: TeachKind},
        selector?: string,
        profileName?: string,
    ): Promise<void> => {
        if (state.view.activity.kind !== 'idle' || state.authoring) {
            setStartFault(localProductFault(
                'ERR_ACTIVITY_CONFLICT',
                'conflict',
                'The workspace is already in use by another activity.',
                'workspace',
                true,
            ));
            return;
        }
        const authoring = options.authoring;
        if (!authoring) {
            setStartFault(localProductFault(
                'ERR_UNSUPPORTED',
                'unsupported',
                'Authoring tools are not available on this page.',
                'authoring',
            ));
            return;
        }
        try {
            await client.beginAuthoring(input);
        } catch (error) {
            setStartFault(startFaultFor(error));
            await syncOnce();
            return;
        }
        state.startFault = undefined;
        state.authoring = input.activity === 'teach'
            ? {
                activity: 'teach',
                teachKind: input.teachKind,
                // Nothing is "recording" until the real record.start succeeds;
                // the observed backend Activity/recorder snapshot flips this flag.
                recordingConfirmed: false,
                annotateCanvasOpen: false,
                annotateDirty: false,
            }
            : { activity: 'annotate', recordingConfirmed: false, annotateCanvasOpen: false, annotateDirty: false };
        if (input.activity === 'teach') {
            try {
                if (input.teachKind === 'demonstration') {
                    authoring.startDemonstration();
                } else {
                    authoring.beginStructuredTeach(input.teachKind, selector);
                }
            } catch (error) {
                setStartFault(startFaultFor(error));
                await endAuthoringActivity('discarded');
                return;
            }
            await syncOnce();
            return;
        }
        const opened = await openAnnotator(profileName);
        if (!opened) {
            await endAuthoringActivity('discarded');
            return;
        }
        state.authoring.annotateCanvasOpen = true;
        await syncOnce();
    };

    const start = (): void => {
        if (state.running) {
            return;
        }
        state.running = true;
        void syncOnce();
    };

    const stop = (): void => {
        state.running = false;
        if (state.timer) {
            clearTimeout(state.timer);
            state.timer = null;
        }
        listeners.clear();
    };

    const taskDiagnostics = client.taskDiagnostics?.bind(client);
    return {
        getView: () => state.view,
        subscribe: (handler) => {
            listeners.add(handler);
            return () => {
                listeners.delete(handler);
            };
        },
        commands,
        ...(client.workbench ? {workbench: client.workbench} : {}),
        ...(taskDiagnostics ? {taskDiagnostics} : {}),
        start,
        stop,
        refresh: syncOnce,
        refreshLibrary: async () => {
            await fetchLibrary();
            await syncOnce();
        },
        noteAuthoringAction: (notice) => {
            handleAuthoringNotice(notice);
            void syncOnce();
        },
        noteAnnotateCanvas: (open) => {
            const authoring = state.authoring;
            if (authoring?.activity === 'annotate') {
                authoring.annotateCanvasOpen = open;
                if (!open) {
                    authoring.annotateStage = undefined;
                }
            }
            void syncOnce();
        },
        noteWorkbenchActivity: (active) => {
            if (state.workbenchActive === active) {return;}
            state.workbenchActive = active;
            scheduleNext();
        },
        noteActionEvent: noteReplayTerminalEvent,
    };
};

const sanitizeEvents = (events: readonly BackendEvent[]): ActivityEvent[] => {
    const sanitized: ActivityEvent[] = [];
    for (const event of events) {
        const item = sanitizeActivityEvent(event);
        if (item) {
            sanitized.push(item);
        }
    }
    return sanitized;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
