import type {Action} from '@rpa/shared/action';
import type {EntityRuleSelection} from '@rpa/shared/entity';
import {reactive} from 'vue';
import {preparePanelAction, pushPanelLog, type PanelLogEntry} from '../../panel_actions.js';
import {
    AGENT_APPROVAL_ACTOR,
    buildAgentSessionView,
    normalizeAgentInteraction,
    normalizeAgentSession,
    normalizeAgentSessionReport,
    sanitizeForDisplay,
    type AgentInteraction,
    type AgentSessionHandlers,
    type AgentSessionInputs,
    type AgentSessionReportViewState,
    type AgentSessionSummary,
    type AgentSessionViewModel,
    type AgentSessionViewStatus,
} from '../agent_session/model.js';

export type FloatingUIOptions = {
    tabName: string;
    workspaceName: string;
    onAction: (
        type: string,
        payload?: Record<string, unknown>,
        address?: {workspaceName?: string; tabName?: string},
    ) => Promise<Action>;
    onEvent?: (handler: (action: Action) => void) => void;
    onEnterAnnotation?: (profileName?: string) => void;
    onEntityRulePreview?: (selection: EntityRuleSelection | null) => Promise<boolean>;
    onCheckpointEntityRulePreview?: (selection: EntityRuleSelection | null) => Promise<boolean>;
};

export type FloatingUIHandle = {
    unmount: () => void;
    scheduleRefresh: () => void;
    onPageChanged: () => void;
    setPageWorkspace: (workspaceName: string) => void;
    setAnnotatorDebugState: (detail: string) => void;
};

export type ViewKey = 'Conn' | 'WS' | 'Tabs' | 'Rec' | 'Play' | 'Flow' | 'ER' | 'Agent' | 'Log';

export type WorkspaceItem = {workspaceName: string; activeTabName?: string; tabCount: number};
export type TabItem = {tabName: string; url: string; title: string; active: boolean};

export type FloatingPageInfo = {
    url: string;
    title: string;
    buildId: string;
};

export type FloatingView = {
    isOpen: boolean;
    activeView: ViewKey;
    tabName: string;
    activeWorkspaceName: string;
    pageWorkspaceName: string;
    activeTabName: string;
    page: FloatingPageInfo;
    workspaces: WorkspaceItem[];
    tabs: TabItem[];
    workflowName: string;
    targetName: string;
    recordingName: string;
    lastReply: string;
    logs: PanelLogEntry[];
    logLines: string[];
    playEvents: string[];
    replaySource: string;
    savedRecordings: Array<{recordingName: string; stepCount: number}>;
    unsavedStepCount: number;
    dslRaw: string;
    checkpointRaw: string;
    annotatorDebug: unknown;
    annotatorDebugText: string;
    agentSessions: AgentSessionSummary[];
    agentStatus: AgentSessionViewStatus;
    agentSelectedSessionId: string | null;
    agentReport: AgentSessionReportViewState | null;
    agentPendingCancels: Set<string>;
    agentListInFlight: boolean;
    agentReportInFlight: boolean;
    agentInteractions: AgentInteraction[];
    agentInteractionsSessionId: string | null;
    agentInteractionsInFlight: boolean;
    agentInteractionsRequestSessionId: string | null;
    agentInteractionsQueuedSessionId: string | null;
    agentInteractionError: {kind: 'decision' | 'list'; message: string} | null;
    agentPendingDecisions: Set<string>;
    agentDenyReasons: Record<string, string>;
    agentInputs: AgentSessionInputs;
    agent: AgentSessionViewModel;
};

export type FloatingPanelMountTargets = {
    checkpointLaunchers: unknown;
    checkpointSurface: unknown;
    entityRulesLaunchers: unknown;
    entityRulesSurface: unknown;
    pageUrl: () => string;
};

export type FloatingCheckpointMountOptions = {
    launchers: unknown;
    surface: unknown;
    before?: unknown;
    sendAction: (type: string, payload?: Record<string, unknown>) => Promise<Action>;
    onActiveChange?: (active: boolean) => void;
    onEntityRulePreview?: (selection: {
        profileName: string;
        businessTag: string;
        entityKind: 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv';
    } | null) => void | Promise<void>;
};

export type FloatingEntityRulesMountOptions = {
    launchers: unknown;
    surface: unknown;
    before?: unknown;
    pageUrl: () => string;
    sendAction: (type: string, payload?: Record<string, unknown>) => Promise<Action>;
    onCreate: () => void | Promise<void>;
    onEdit: (profileName: string) => void | Promise<void>;
    onPreview: (selection: EntityRuleSelection | null) => Promise<boolean>;
    onActiveChange?: (active: boolean) => void;
};

export type FloatingCheckpointMountHandle = {
    setVisible: (visible: boolean) => void;
    onPageChanged: () => void;
    unmount: () => void;
};

export type FloatingEntityRulesMountHandle = {
    setVisible: (visible: boolean) => void;
    refresh: () => Promise<void>;
    close: () => Promise<void>;
    unmount: () => void;
};

export type FloatingControllerDeps = {
    mountCheckpointRecorderUI: (options: FloatingCheckpointMountOptions) => FloatingCheckpointMountHandle;
    mountEntityRulesBrowserUI: (options: FloatingEntityRulesMountOptions) => FloatingEntityRulesMountHandle;
    confirmPrune?: (message: string) => boolean;
    copyText?: (value: string) => Promise<void>;
    createTab?: () => void;
};

export type FloatingPanelActions = {
    toggleOpen: () => void;
    setActiveView: (view: ViewKey) => void;
    refresh: () => Promise<void>;
    refreshWorkspaces: () => Promise<void>;
    refreshTabs: () => Promise<void>;
    refreshRecordings: () => Promise<void>;
    refreshAgentSessions: () => Promise<void>;
    resetDefault: () => Promise<void>;
    clearOutput: () => void;
    clearLog: () => void;
    copyLast: () => Promise<void>;
    selectWorkspace: (workspaceName: string) => Promise<void>;
    createWorkspace: () => Promise<void>;
    listWorkflows: () => Promise<void>;
    createWorkflow: () => Promise<void>;
    openWorkflow: () => Promise<void>;
    saveAs: () => Promise<void>;
    setActiveTab: (tabName: string) => Promise<void>;
    createTab: () => void;
    closeActiveTab: () => Promise<void>;
    startRecording: () => Promise<void>;
    stopRecording: () => Promise<void>;
    getRecording: () => Promise<void>;
    clearRecording: () => Promise<void>;
    saveRecording: () => Promise<void>;
    listRecordings: () => Promise<void>;
    play: () => Promise<void>;
    stopPlaying: () => Promise<void>;
    flowAction: (type: string, raw: string) => Promise<void>;
    copyDebug: () => Promise<void>;
    clearDebug: () => void;
};

export type FloatingController = FloatingUIHandle & {
    view: FloatingView;
    actions: FloatingPanelActions;
    agentHandlers: AgentSessionHandlers;
    mountSubPanels: (targets: FloatingPanelMountTargets) => void;
    setPageInfo: (page: FloatingPageInfo) => void;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const UUIDorUnsafe = (): string => {
    if (typeof globalThis.crypto.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
    }
    const rand = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
    const now = Date.now().toString(16).padStart(12, '0');
    return `${rand()}-${rand().slice(0, 4)}-4${rand().slice(0, 3)}-a${rand().slice(0, 3)}-${now}${rand().slice(0, 4)}`.slice(0, 36);
};

export const createFloatingController = (
    opts: FloatingUIOptions,
    deps: FloatingControllerDeps,
): FloatingController => {
    const view = reactive({
        isOpen: false,
        activeView: 'Conn',
        tabName: opts.tabName,
        activeWorkspaceName: opts.workspaceName,
        pageWorkspaceName: opts.workspaceName,
        activeTabName: '',
        page: {url: '', title: '', buildId: ''},
        workspaces: [] as WorkspaceItem[],
        tabs: [] as TabItem[],
        workflowName: '',
        targetName: '',
        recordingName: '',
        lastReply: '',
        logs: [] as PanelLogEntry[],
        logLines: [] as string[],
        playEvents: [] as string[],
        replaySource: 'unsaved',
        savedRecordings: [] as Array<{recordingName: string; stepCount: number}>,
        unsavedStepCount: 0,
        dslRaw: '{}',
        checkpointRaw: '{}',
        annotatorDebug: null,
        annotatorDebugText: 'Open the annotator to inspect CanvasDraft, internal keys, bindings and validation results.',
        agentSessions: [] as AgentSessionSummary[],
        agentStatus: {kind: 'idle'},
        agentSelectedSessionId: null as string | null,
        agentReport: null as AgentSessionReportViewState | null,
        agentPendingCancels: new Set<string>(),
        agentListInFlight: false,
        agentReportInFlight: false,
        agentInteractions: [] as AgentInteraction[],
        agentInteractionsSessionId: null as string | null,
        agentInteractionsInFlight: false,
        agentInteractionsRequestSessionId: null as string | null,
        agentInteractionsQueuedSessionId: null as string | null,
        agentInteractionError: null as {kind: 'decision' | 'list'; message: string} | null,
        agentPendingDecisions: new Set<string>(),
        agentDenyReasons: {},
        agentInputs: {
            prompt: '',
            provider: '',
            model: '',
            executionMode: '',
        },
        agent: null as unknown as AgentSessionViewModel,
    }) as FloatingView;
    let agentSessionPollTimer: ReturnType<typeof setTimeout> | null = null;
    let refreshPending = false;
    let destroyed = false;
    let checkpointRecorder: FloatingCheckpointMountHandle | null = null;
    let entityRulesBrowser: FloatingEntityRulesMountHandle | null = null;

    const setOutput = (value: unknown): void => {
        view.lastReply = JSON.stringify(sanitizeForDisplay(value), null, 2);
    };

    const logAction = (kind: PanelLogEntry['kind'], action: Action): void => {
        view.logs = pushPanelLog(view.logs, {at: Date.now(), kind, action});
        view.logLines = view.logs.slice().reverse().map((item) => {
            const payload = item.action.payload && typeof item.action.payload === 'object'
                ? JSON.stringify(sanitizeForDisplay(item.action.payload)).slice(0, 100)
                : '';
            return `[${item.kind}] ${item.action.type} ws=${item.action.workspaceName ?? '-'} replyTo=${item.action.replyTo ?? '-'} payload=${payload}`;
        });
    };

    const clearAgentPoll = (): void => {
        if (agentSessionPollTimer !== null) {
            clearTimeout(agentSessionPollTimer);
            agentSessionPollTimer = null;
        }
    };

    const ensureAgentPoll = (): void => {
        if (agentSessionPollTimer !== null || destroyed) {return;}
        if (!view.agentSessions.some((session) => session.state === 'running')) {return;}
        agentSessionPollTimer = setTimeout(() => {
            agentSessionPollTimer = null;
            void refreshAgentSessions();
        }, 2500);
    };

    const syncAgentView = (): void => {
        view.agent = buildAgentSessionView({
            sessions: view.agentSessions,
            inputs: view.agentInputs,
            handlers: agentHandlers,
            report: view.agentReport,
            status: view.agentStatus,
            selectedSessionId: view.agentSelectedSessionId,
            pendingCancelSessionIds: view.agentPendingCancels,
            pruneMaxCount: 20,
            interactions: view.agentInteractions,
            interactionsSessionId: view.agentInteractionsSessionId,
            interactionsLoading: view.agentInteractionsInFlight,
            pendingDecisionInteractionIds: view.agentPendingDecisions,
            denyReasons: view.agentDenyReasons,
            interactionError: view.agentInteractionError?.message ?? null,
        });
        if (view.activeView === 'Agent') {ensureAgentPoll();}
    };

    const sendPanelActionForWorkspace = async (
        type: string,
        payload: Record<string, unknown> | undefined,
        workspaceName: string | null,
    ): Promise<Action> => {
        const prepared = preparePanelAction(type, payload, workspaceName);
        if ('error' in prepared) {
            setOutput(prepared.error);
            logAction('failed', prepared.error);
            return prepared.error;
        }
        const request: Action = {
            v: 1,
            id: UUIDorUnsafe(),
            type: prepared.type,
            ...(prepared.address?.workspaceName ? {workspaceName: prepared.address.workspaceName} : {}),
            ...(prepared.payload ? {payload: prepared.payload} : {}),
        };
        logAction('request', request);
        const reply = await opts.onAction(prepared.type, prepared.payload, prepared.address);
        logAction(reply.type.endsWith('.failed') ? 'failed' : 'reply', reply);
        setOutput(reply);
        interceptAction(reply, prepared.type);
        return reply;
    };

    const sendPanelAction = async (type: string, payload?: Record<string, unknown>): Promise<Action> =>
        await sendPanelActionForWorkspace(type, payload, view.activeWorkspaceName || null);

    const sendPageWorkspaceAction = async (type: string, payload?: Record<string, unknown>): Promise<Action> =>
        await sendPanelActionForWorkspace(type, payload, view.pageWorkspaceName || null);

    const refreshWorkspaces = async (): Promise<void> => {
        await sendPanelAction('workspace.list', {});
    };

    const refreshTabs = async (): Promise<void> => {
        await sendPanelAction('tab.list', {});
    };

    const refreshRecordings = async (): Promise<void> => {
        await sendPanelAction('record.list', {});
    };

    const refreshAgentSessions = async (): Promise<void> => {
        await sendPanelAction('agent.sessions.list', {});
    };

    const refreshAgentInteractions = async (sessionId: string): Promise<void> => {
        if (view.agentInteractionsInFlight) {
            if (view.agentInteractionsRequestSessionId !== sessionId) {
                view.agentInteractionsQueuedSessionId = sessionId;
            }
            syncAgentView();
            return;
        }
        view.agentInteractionsInFlight = true;
        view.agentInteractionsRequestSessionId = sessionId;
        view.agentInteractionsSessionId = sessionId;
        syncAgentView();
        try {
            await sendPanelAction('agent.interactions.list', {sessionId});
        } finally {
            view.agentInteractionsInFlight = false;
            view.agentInteractionsRequestSessionId = null;
            const queued = view.agentInteractionsQueuedSessionId;
            view.agentInteractionsQueuedSessionId = null;
            syncAgentView();
            if (queued) {
                void refreshAgentInteractions(queued);
            }
        }
    };

    const maybeLoadSelectedPausedInteractions = (): void => {
        const selected = view.agentSelectedSessionId;
        const selectedSession = selected
            ? view.agentSessions.find((session) => session.sessionId === selected)
            : undefined;
        if (selectedSession?.state === 'paused') {
            void refreshAgentInteractions(selectedSession.sessionId);
            return;
        }
        if (!selected) {
            const paused = [...view.agentSessions]
                .filter((session) => session.state === 'paused')
                .sort((a, b) => b.createdAt - a.createdAt);
            if (paused.length > 0) {
                view.agentSelectedSessionId = paused[0].sessionId;
                void refreshAgentInteractions(paused[0].sessionId);
            }
        }
    };

    const parseJsonOrErr = (raw: string): Record<string, unknown> | null => {
        try {
            const parsed = JSON.parse(raw.trim() ? raw : '{}') as unknown;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                setOutput({code: 'ERR_BAD_ARGS', message: 'JSON must be object'});
                return null;
            }
            return parsed as Record<string, unknown>;
        } catch {
            setOutput({code: 'ERR_BAD_ARGS', message: 'Invalid JSON'});
            return null;
        }
    };

    const addPlayEvent = (action: Action): void => {
        const keys = ['play.started', 'play.step.started', 'play.step.finished', 'play.progress', 'play.completed', 'play.failed', 'play.canceled'];
        if (!keys.includes(action.type)) {return;}
        const payload = action.payload && typeof action.payload === 'object' ? action.payload as Record<string, unknown> : {};
        const summary = `${action.type} ${JSON.stringify(sanitizeForDisplay(payload)).slice(0, 120)}`;
        view.playEvents = [...view.playEvents, summary].slice(-20);
    };

    const interceptAction = (action: Action, requestType?: string): void => {
        const payload = action.payload && typeof action.payload === 'object' ? action.payload as Record<string, unknown> : {};
        if (Array.isArray(payload.workspaces)) {
            view.workspaces = payload.workspaces as WorkspaceItem[];
            const activeWs = typeof payload.activeWorkspaceName === 'string' ? payload.activeWorkspaceName : '';
            if (activeWs) {
                view.activeWorkspaceName = activeWs;
            } else if (!view.activeWorkspaceName && view.workspaces.length > 0) {
                view.activeWorkspaceName = view.workspaces[0].workspaceName;
            }
        }
        if (Array.isArray(payload.tabs)) {
            view.tabs = payload.tabs as TabItem[];
            const activeTab = view.tabs.find((tab) => tab.active);
            view.activeTabName = activeTab?.tabName ?? '';
        }
        if (Array.isArray(payload.recordings)) {
            view.savedRecordings = payload.recordings
                .filter((item) => item && typeof item === 'object')
                .map((item) => {
                    const row = item as Record<string, unknown>;
                    return {
                        recordingName: typeof row.recordingName === 'string' ? row.recordingName : '',
                        stepCount: typeof row.stepCount === 'number' && Number.isFinite(row.stepCount) ? row.stepCount : 0,
                    };
                })
                .filter((item) => Boolean(item.recordingName));
        }
        if (payload.unsaved && typeof payload.unsaved === 'object') {
            const unsaved = payload.unsaved as Record<string, unknown>;
            view.unsavedStepCount = typeof unsaved.stepCount === 'number' && Number.isFinite(unsaved.stepCount)
                ? unsaved.stepCount
                : 0;
        }
        if (Array.isArray(payload.sessions)) {
            const incoming = payload.sessions.flatMap((item) => {
                const normalized = normalizeAgentSession(item);
                return normalized ? [normalized] : [];
            });
            const previous = view.agentSessions;
            view.agentSessions = incoming.map((session) => {
                const existing = previous.find((item) => item.sessionId === session.sessionId);
                if (existing && existing.endedAt !== null && session.state === 'running') {
                    return existing;
                }
                return session;
            });
            view.agentStatus = {kind: 'idle'};
            view.agentListInFlight = false;
            maybeLoadSelectedPausedInteractions();
        }
        const snapshot = normalizeAgentSession(payload);
        if (!Array.isArray(payload.sessions) && snapshot) {
            const existing = view.agentSessions.find((session) => session.sessionId === snapshot.sessionId);
            const accepted = existing && existing.endedAt !== null && snapshot.state === 'running' ? existing : snapshot;
            view.agentSessions = [
                ...view.agentSessions.filter((session) => session.sessionId !== accepted.sessionId),
                accepted,
            ];
            if (requestType === 'agent.sessions.cancel') {
                view.agentPendingCancels.delete(snapshot.sessionId);
            }
            maybeLoadSelectedPausedInteractions();
        }
        if (requestType === 'agent.sessions.list' && !Array.isArray(payload.sessions)) {
            view.agentListInFlight = false;
            view.agentStatus = {kind: 'idle'};
        }
        if (requestType === 'agent.sessions.report') {
            const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : view.agentSelectedSessionId ?? '';
            view.agentSelectedSessionId = sessionId || view.agentSelectedSessionId;
            if (action.type.endsWith('.failed')) {
                view.agentReport = {sessionId, status: 'missing'};
            } else {
                const report = normalizeAgentSessionReport(payload.report);
                view.agentReport = report ? {sessionId, status: 'loaded', report} : {sessionId, status: 'missing'};
            }
            view.agentReportInFlight = false;
            view.agentStatus = {kind: 'idle'};
        }
        if (requestType === 'agent.interactions.list') {
            const sessionId = typeof payload.sessionId === 'string' && payload.sessionId
                ? payload.sessionId
                : (view.agentInteractionsRequestSessionId ?? view.agentInteractionsSessionId ?? '');
            if (action.type.endsWith('.failed')) {
                const message = isRecord(payload) && typeof payload.message === 'string' ? payload.message : action.type;
                view.agentInteractions = [];
                view.agentInteractionsSessionId = sessionId || null;
                view.agentInteractionError = {kind: 'list', message: `interactions unavailable: ${message}`};
            } else {
                view.agentInteractions = (Array.isArray(payload.interactions) ? payload.interactions : [])
                    .flatMap((item) => {
                        const normalized = normalizeAgentInteraction(item);
                        return normalized ? [normalized] : [];
                    });
                view.agentInteractionsSessionId = sessionId || null;
                if (view.agentInteractionError?.kind === 'list') {
                    view.agentInteractionError = null;
                }
            }
            view.agentInteractionsInFlight = false;
            view.agentInteractionsRequestSessionId = null;
        }
        if (requestType === 'agent.interactions.approve' || requestType === 'agent.interactions.deny') {
            if (action.type.endsWith('.failed')) {
                const message = isRecord(payload) && typeof payload.message === 'string' ? payload.message : action.type;
                view.agentInteractionError = {kind: 'decision', message};
                void refreshAgentSessions();
                const boundSessionId = view.agentInteractionsSessionId ?? view.agentSelectedSessionId;
                if (boundSessionId) {
                    void refreshAgentInteractions(boundSessionId);
                }
            } else {
                view.agentInteractionError = null;
                const sessionRaw = isRecord(payload.session) ? payload.session : null;
                const decisionSnapshot = sessionRaw ? normalizeAgentSession(sessionRaw) : null;
                if (decisionSnapshot) {
                    const existing = view.agentSessions.find((session) => session.sessionId === decisionSnapshot.sessionId);
                    const accepted = existing && existing.endedAt !== null && decisionSnapshot.state === 'running'
                        ? existing
                        : decisionSnapshot;
                    view.agentSessions = [
                        ...view.agentSessions.filter((session) => session.sessionId !== accepted.sessionId),
                        accepted,
                    ];
                }
                void refreshAgentSessions();
                if (view.agentSelectedSessionId === decisionSnapshot?.sessionId) {
                    void refreshAgentInteractions(decisionSnapshot.sessionId);
                }
            }
        }
        if (action.type.endsWith('.failed')) {
            const message = isRecord(payload) && typeof payload.message === 'string' ? payload.message : action.type;
            if (requestType === 'agent.sessions.list' || requestType === 'agent.sessions.start' || requestType === 'agent.sessions.cancel') {
                view.agentListInFlight = false;
                view.agentStatus = {kind: 'error', message};
            }
        }
        if (requestType === 'workspace.setActive' && !action.type.endsWith('.failed')) {
            const workspaceName = typeof payload.workspaceName === 'string' ? payload.workspaceName : '';
            if (workspaceName) {
                view.activeWorkspaceName = workspaceName;
                const activeWorkspace = view.workspaces.find((workspace) => workspace.workspaceName === workspaceName);
                view.activeTabName = activeWorkspace?.activeTabName ?? '';
            }
            void refreshTabs();
        }
        if (requestType === 'workflow.open' && !action.type.endsWith('.failed')) {
            void refreshWorkspaces();
            void refreshTabs();
            void refreshRecordings();
        }
        if (requestType === 'tab.setActive' && !action.type.endsWith('.failed')) {
            const tabName = typeof payload.tabName === 'string' ? payload.tabName : '';
            if (tabName) {
                view.activeTabName = tabName;
                view.tabs = view.tabs.map((tab) => ({...tab, active: tab.tabName === tabName}));
            }
            void refreshTabs();
        }
        if (requestType === 'record.save' && !action.type.endsWith('.failed')) {
            void refreshRecordings();
        }
        if (requestType === 'workflow.saveAs' && !action.type.endsWith('.failed')) {
            void refreshWorkspaces();
            void refreshTabs();
            void refreshRecordings();
        }
        if (requestType === 'workflow.resetDefault' && !action.type.endsWith('.failed')) {
            void refreshWorkspaces();
            void refreshTabs();
            void refreshRecordings();
        }
        addPlayEvent(action);
        syncAgentView();
    };

    const reportSession = async (sessionId: string): Promise<void> => {
        if (view.agentReportInFlight) {return;}
        view.agentSelectedSessionId = sessionId;
        view.agentReportInFlight = true;
        syncAgentView();
        try {
            await sendPanelAction('agent.sessions.report', {sessionId});
        } finally {
            view.agentReportInFlight = false;
            view.agentStatus = {kind: 'idle'};
            syncAgentView();
        }
    };

    const agentHandlers: AgentSessionHandlers = {
        start: async (inputs) => {
            if (view.agentStatus.kind === 'loading' && view.agentStatus.loading === 'start') {return;}
            const payload: Record<string, unknown> = {
                prompt: inputs.prompt.trim(),
                provider: inputs.provider.trim(),
                model: inputs.model.trim(),
            };
            if (inputs.executionMode) {payload.executionMode = inputs.executionMode;}
            view.agentStatus = {kind: 'loading', loading: 'start'};
            view.agentSelectedSessionId = null;
            view.agentReport = null;
            syncAgentView();
            try {
                await sendPanelAction('agent.sessions.start', payload);
            } finally {
                view.agentStatus = {kind: 'idle'};
                syncAgentView();
            }
        },
        list: async () => {
            if (view.agentListInFlight) {return;}
            view.agentListInFlight = true;
            view.agentStatus = {kind: 'loading', loading: 'list'};
            syncAgentView();
            try {
                await refreshAgentSessions();
            } finally {
                view.agentListInFlight = false;
                view.agentStatus = {kind: 'idle'};
                syncAgentView();
            }
        },
        status: async (sessionId) => {
            await sendPanelAction('agent.sessions.status', {sessionId});
        },
        cancel: async (sessionId) => {
            if (view.agentPendingCancels.has(sessionId)) {return;}
            view.agentPendingCancels.add(sessionId);
            syncAgentView();
            try {
                await sendPanelAction('agent.sessions.cancel', {sessionId});
            } finally {
                view.agentPendingCancels.delete(sessionId);
                view.agentStatus = {kind: 'idle'};
                syncAgentView();
            }
        },
        select: async (sessionId) => {
            view.agentSelectedSessionId = sessionId;
            const session = view.agentSessions.find((item) => item.sessionId === sessionId);
            if (session?.state === 'paused') {
                view.agentReport = null;
                view.agentInteractionError = null;
                syncAgentView();
                await refreshAgentInteractions(sessionId);
                syncAgentView();
                return;
            }
            view.agentInteractions = [];
            view.agentInteractionsSessionId = null;
            view.agentInteractionError = null;
            if (session?.reportAvailable) {
                await reportSession(sessionId);
            } else {
                view.agentReport = null;
                syncAgentView();
            }
        },
        report: reportSession,
        approve: async (input) => {
            if (view.agentPendingDecisions.has(input.interactionId)) {return;}
            view.agentPendingDecisions.add(input.interactionId);
            view.agentInteractionError = null;
            syncAgentView();
            try {
                await sendPanelAction('agent.interactions.approve', {
                    sessionId: input.sessionId,
                    interactionId: input.interactionId,
                    revision: input.revision,
                    approvedBy: AGENT_APPROVAL_ACTOR,
                });
            } finally {
                view.agentPendingDecisions.delete(input.interactionId);
                syncAgentView();
            }
        },
        deny: async (input) => {
            if (view.agentPendingDecisions.has(input.interactionId)) {return;}
            view.agentPendingDecisions.add(input.interactionId);
            view.agentInteractionError = null;
            syncAgentView();
            try {
                await sendPanelAction('agent.interactions.deny', {
                    sessionId: input.sessionId,
                    interactionId: input.interactionId,
                    revision: input.revision,
                    deniedBy: AGENT_APPROVAL_ACTOR,
                    reason: input.reason.trim(),
                });
            } finally {
                view.agentPendingDecisions.delete(input.interactionId);
                syncAgentView();
            }
        },
        prune: async (maxCount) => {
            const message = `Delete all but the most recent ${String(maxCount)} settled sessions? This cannot be undone.`;
            if (deps.confirmPrune && !deps.confirmPrune(message)) {return;}
            await sendPanelAction('agent.sessions.prune', {maxCount});
            await refreshAgentSessions();
        },
        clear: () => {
            view.agentSessions = [];
            view.agentStatus = {kind: 'idle'};
            view.agentSelectedSessionId = null;
            view.agentReport = null;
            view.agentPendingCancels = new Set();
            view.agentListInFlight = false;
            view.agentReportInFlight = false;
            view.agentInteractions = [];
            view.agentInteractionsSessionId = null;
            view.agentInteractionsInFlight = false;
            view.agentInteractionsRequestSessionId = null;
            view.agentInteractionsQueuedSessionId = null;
            view.agentInteractionError = null;
            view.agentPendingDecisions = new Set();
            view.agentDenyReasons = {};
            syncAgentView();
        },
    };

    const actions: FloatingPanelActions = {
        toggleOpen: () => {
            view.isOpen = !view.isOpen;
        },
        setActiveView: (activeView) => {
            view.activeView = activeView;
            syncAgentView();
        },
        refresh: async () => {
            await refreshWorkspaces();
            await refreshTabs();
        },
        refreshWorkspaces,
        refreshTabs,
        refreshRecordings,
        refreshAgentSessions,
        resetDefault: async () => {
            await sendPanelAction('workflow.resetDefault', {});
        },
        clearOutput: () => {
            setOutput({});
        },
        clearLog: () => {
            view.logs = [];
            view.logLines = [];
        },
        copyLast: async () => {
            const last = view.logs.at(-1);
            if (last) {
                await deps.copyText?.(JSON.stringify(last.action));
            }
        },
        selectWorkspace: async (workspaceName) => {
            view.activeWorkspaceName = workspaceName;
            await sendPanelAction('workspace.setActive', {workspaceName});
        },
        createWorkspace: async () => {
            await sendPanelAction('workspace.create', {});
            await refreshWorkspaces();
        },
        listWorkflows: async () => {
            await sendPanelAction('workflow.list', {});
        },
        createWorkflow: async () => {
            await sendPanelAction('workflow.create', {workflowName: view.workflowName.trim()});
        },
        openWorkflow: async () => {
            const reply = await sendPanelAction('workflow.open', {workflowName: view.workflowName.trim()});
            if (!reply.type.endsWith('.failed')) {
                await refreshWorkspaces();
                await refreshTabs();
            }
        },
        saveAs: async () => {
            const reply = await sendPanelAction('workflow.saveAs', {
                sourceName: view.activeWorkspaceName.trim(),
                targetName: view.targetName.trim(),
            });
            if (!reply.type.endsWith('.failed')) {
                await refreshWorkspaces();
                await refreshTabs();
                await refreshRecordings();
            }
        },
        setActiveTab: async (tabName) => {
            await sendPanelAction('tab.setActive', {tabName});
        },
        createTab: () => {
            deps.createTab?.();
        },
        closeActiveTab: async () => {
            if (view.activeTabName) {
                await sendPanelAction('tab.close', {tabName: view.activeTabName});
            }
        },
        startRecording: async () => {
            await sendPanelAction('record.start', {});
        },
        stopRecording: async () => {
            await sendPanelAction('record.stop', {});
        },
        getRecording: async () => {
            await sendPanelAction('record.get', {});
        },
        clearRecording: async () => {
            await sendPanelAction('record.clear', {});
        },
        saveRecording: async () => {
            await sendPanelAction('record.save', {recordingName: view.recordingName.trim(), includeStepResolve: true});
        },
        listRecordings: refreshRecordings,
        play: async () => {
            await sendPanelAction('play.start', view.replaySource === 'unsaved' ? {} : {recordingName: view.replaySource});
        },
        stopPlaying: async () => {
            await sendPanelAction('play.stop', {});
        },
        flowAction: async (type, raw) => {
            const needsJson = type.endsWith('.save') || type.endsWith('.delete') || type.endsWith('.test') || type.endsWith('.run') || type.endsWith('.get');
            const payload = needsJson ? parseJsonOrErr(raw) : {};
            if (payload === null) {return;}
            await sendPanelAction(type, payload);
        },
        copyDebug: async () => {
            await deps.copyText?.(JSON.stringify(view.annotatorDebug, null, 2));
        },
        clearDebug: () => {
            view.annotatorDebug = null;
            view.annotatorDebugText = 'Open the annotator to inspect CanvasDraft, internal keys, bindings and validation results.';
        },
    };

    const mountSubPanels = (targets: FloatingPanelMountTargets): void => {
        if (checkpointRecorder || entityRulesBrowser) {return;}
        entityRulesBrowser = deps.mountEntityRulesBrowserUI({
            launchers: targets.entityRulesLaunchers,
            surface: targets.entityRulesSurface,
            before: null,
            pageUrl: targets.pageUrl,
            sendAction: sendPageWorkspaceAction,
            onCreate: () => opts.onEnterAnnotation?.(),
            onEdit: (profileName) => opts.onEnterAnnotation?.(profileName),
            onPreview: async (selection) => await opts.onEntityRulePreview?.(selection) ?? false,
            onActiveChange: (active) => {
                checkpointRecorder?.setVisible(!active);
            },
        });
        checkpointRecorder = deps.mountCheckpointRecorderUI({
            launchers: targets.checkpointLaunchers,
            surface: targets.checkpointSurface,
            before: null,
            sendAction: sendPageWorkspaceAction,
            onActiveChange: (active) => {
                entityRulesBrowser?.setVisible(!active);
            },
            onEntityRulePreview: async (selection) => {
                await opts.onCheckpointEntityRulePreview?.(selection);
            },
        });
    };

    const onEvent = (action: Action): void => {
        logAction('event', action);
        setOutput(action);
        interceptAction(action);
    };

    opts.onEvent?.(onEvent);
    syncAgentView();
    void refreshWorkspaces();
    void refreshTabs();
    void refreshRecordings();
    void refreshAgentSessions();

    return {
        view,
        actions,
        agentHandlers,
        mountSubPanels,
        setPageInfo: (page) => {
            view.page = page;
        },
        unmount: () => {
            if (destroyed) {return;}
            destroyed = true;
            clearAgentPoll();
            entityRulesBrowser?.unmount();
            checkpointRecorder?.unmount();
            entityRulesBrowser = null;
            checkpointRecorder = null;
        },
        scheduleRefresh: () => {
            if (refreshPending || destroyed) {return;}
            refreshPending = true;
            queueMicrotask(() => {
                refreshPending = false;
                if (destroyed) {return;}
                void refreshWorkspaces();
                void refreshTabs();
                void entityRulesBrowser?.refresh();
            });
        },
        onPageChanged: () => {
            void entityRulesBrowser?.close();
            checkpointRecorder?.onPageChanged();
        },
        setPageWorkspace: (workspaceName) => {
            view.pageWorkspaceName = workspaceName;
        },
        setAnnotatorDebugState: (raw) => {
            try {
                view.annotatorDebug = JSON.parse(raw) as unknown;
                view.annotatorDebugText = JSON.stringify(view.annotatorDebug, null, 2);
            } catch {
                view.annotatorDebug = {parseError: true, raw};
                view.annotatorDebugText = JSON.stringify(view.annotatorDebug, null, 2);
            }
        },
    };
};
