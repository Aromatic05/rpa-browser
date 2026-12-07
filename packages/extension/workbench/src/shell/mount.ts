/**
 * Workbench shell (AgentProductUI §2): a fixed, right-docked, resizable and
 * collapsible panel over the Browser World. The shell has exactly three
 * layers — document tabs on top, the active document in the middle, and the
 * shared Agent Composer pinned at the bottom (W2). There is no Welcome/Home/
 * Library/Result page router anymore (W3); everything is a document tab or a
 * temporary overlay (palette, authoring, developer).
 *
 * Projection-driven: `setView` re-renders from the sanitized
 * `WorkspaceProductView`; user actions go through the typed `CommandPort`
 * compat adapter so no raw RPC name ever reaches a component.
 */
import {
    button,
    createUiState,
    el,
    hint,
    muted,
    productIcon,
    sectionTitle,
    statusLine,
    type UiState,
} from "../ui/common";
import { createComposer, type ComposerContext, type ComposerMode, type ComposerView } from './composer.js';
import {fileAttachment, pastedTextAttachment} from './attachments.js';
import {
    createMemoryWorkbenchAttachmentStagingStore,
    type WorkbenchAttachmentStagingStore,
    type WorkbenchStagedAttachmentReference,
} from './attachmentStaging.js';
import {createPaletteView, type PaletteContext, type PaletteView} from './palette.js';
import {createTabBarView, type TabBarContext, type TabBarView} from './tabs.js';
import type {
    DocumentContext,
    DocumentView,
    WorkbenchActions,
    WorkbenchChatMutationOperation,
    WorkbenchPageFactories,
    WorkbenchResourceState,
    WorkbenchRunMutationOperation,
    WorkbenchRunMutationState,
} from './context.js';
import type {SourceEditorCommand, SourceEditorInputElement} from './sourceEditor.js';
import type { CommandPort, WorkspaceProductView } from "../contracts/product";
import {
    CHAT_DOCUMENT_ID,
    closeDocument,
    createDocumentsState,
    applyTabPreferences,
    findDocument,
    openDocument,
    rememberActiveChat,
    rememberOpenedTab,
    rememberTabPin,
    rememberTabRename,
    rememberTabReorder,
    reidentifyResourceDocument,
    reorderDocument,
    removeDocuments,
    resourceDocumentId,
    runDocumentId,
    SCRIPT_DOCUMENT_ID,
    setScriptDirty,
    togglePinned,
    updateDocument,
    type ResourceKind,
    type WorkbenchDocument,
    type WorkbenchDocumentsState,
    type WorkbenchTabPreferences,
} from './documents.js';
import {
    isProgramDirty,
    unavailableProgramDocuments,
    type ProgramDocumentService,
    type ProgramDocumentState,
} from './programDocument.js';
import {createScriptDocumentController} from './scriptDocumentController.js';
import {createResourceDocumentController} from './resourceDocumentController.js';
import { interactionWaitingKind, isTerminalStatus } from './projection.js';
import {projectChatTurnMachine} from './chatMachine.js';
import {
    createWorkbenchChatController,
    type ChatRequestResult,
    type ChatControlOperation,
} from './chatController.js';
import {
    isWorkbenchRunTerminal,
    type WorkbenchAutomationRun,
    type WorkbenchChatAttachmentPayload,
    type WorkbenchChatDocument,
    type WorkbenchChatSummary,
    type WorkbenchDocumentService,
    type WorkbenchResourceDocument,
    type WorkbenchRunControlResult,
    type WorkbenchRunSummary,
    type WorkbenchSnapshot,
} from './workbenchDocuments.js';
import {ProductFaultError} from '@rpa/shared/product';
import {runExecutionTitle} from './runIdentity.js';
import { productStyles } from "../ui/styles";
import {handleActiveContextMenuKeyDown} from '../ui/contextMenu.js';
import type { RpaLanguageService } from "../contracts/language";
import {
    WORKBENCH_DEFAULT_WIDTH,
    WORKBENCH_MIN_WIDTH,
    clampWorkbenchWidth,
    createWorkbenchPresentationController,
    forgetPresentationChatDrafts,
    rememberPresentationAttachmentDraft,
    rememberPresentationComposerMode,
    rememberPresentationDocument,
    rememberPresentationDraft,
    rememberPresentationWidth,
    withPresentationTabs,
    type WorkbenchPresentationMutation,
    type WorkbenchPresentationStore,
} from './presentation.js';
import {
    WORKBENCH_KEYBINDING_DEFINITIONS,
    createWorkbenchKeybindingController,
    formatKeybinding,
    keybindingFromKeyboardEvent,
    matchesKeybinding,
    type WorkbenchKeybindingCommandId,
    type WorkbenchKeybindingStore,
    type WorkbenchKeybindings,
} from './keybindings.js';

import {
    MODEL_PRESETS,
    detectModelPresetId,
    findModelPreset,
    type ModelPresetId,
} from './modelPresets.js';

type ModelThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
type ModelCredentialHealth = 'missing' | 'unknown' | 'accepted' | 'rejected';
type ModelInvocationHealth = 'unknown' | 'healthy' | 'failed';
type ModelFailureKind = 'authentication' | 'transport' | 'provider';
type ModelTestFailureKind = 'authentication' | 'endpoint' | 'model' | 'rate_limit' | 'transport' | 'provider';
type ModelTestResult = Readonly<{
    ok: boolean;
    kind?: ModelTestFailureKind;
    statusCode?: number;
    message: string;
    latencyMs: number;
}>;
type ModelSettingsNotice =
    | Readonly<{kind: 'testedAndSaved'; latencyMs: number}>
    | Readonly<{kind: 'saved'}>;
type ScriptBreakpointState = Readonly<{enabled: boolean; condition?: string}>;
import {
    getLocale,
    getLocalePreference,
    setLocale,
    setLocalePreference,
    t,
    translatePhrase as uiText,
    type MessageKey,
    type UiLocalePreference,
    type WorkbenchLocaleStore,
} from '../i18n/index.js';

const ROOT_ID = 'rpa-product-panel';

export type WorkbenchDeveloperSelection =
    | Readonly<{kind: 'none'}>
    | Readonly<{kind: 'service_run'; run: WorkbenchAutomationRun}>;

export type ProductUIOptions = {
    view: WorkspaceProductView;
    commands: CommandPort;
    /** Page implementations wired by the composition root (pages live in
     *  their own packages; the shell never imports them directly). */
    pages: WorkbenchPageFactories;
    initialWidth?: number;
    renderDeveloperSurface?: (root: HTMLElement, selection: WorkbenchDeveloperSelection) => void;
    now?: () => number;
    /**
     * Program document service for the Script document (WorkbenchInfrastructure
     * §5.2). Optional until the hypervisor wires the real backend document API;
     * without it the Script tab shows its minimal empty state.
     */
    programDocuments?: ProgramDocumentService;
    /**
     * Persistent Workbench document service for Chat and Run documents
     * (WorkbenchInfrastructure §5). Optional: without it the Chat tab renders
     * the legacy task-timeline projection and runs follow the legacy
     * active-task/history projections.
     */
    workbenchDocuments?: WorkbenchDocumentService;
    /** Workspace-scoped durable presentation state. Runtime Run/Resource
     * existence is still owned by the Workbench backend and is never restored
     * from this store. */
    presentation?: WorkbenchPresentationStore;
    /** Attachment bodies are staged outside Presentation. Production extension
     * composition supplies an extension-owned durable store. */
    attachmentStaging?: WorkbenchAttachmentStagingStore;
    /** Global product command bindings. Overrides are persisted separately
     * from runtime/document state and shared by ordinary-page/New Tab mounts. */
    keybindings?: WorkbenchKeybindingStore;
    /** Standalone i18n locale preference store (defaults to English in isolated tests). */
    locale?: WorkbenchLocaleStore;
    /** Tell the outer controller whether Workbench-native Chat/Run work needs
     *  the active refresh cadence. The controller remains the only timer owner. */
    onWorkbenchActivityChange?: (active: boolean) => void;
    /** Human-readable page context for Composer chips. This must never contain
     * a selector, tab id, run id, or other opaque browser identity. */
    pageContextLabel?: string;
    /** Tree-sitter language service shared by Script/Procedure/Recovery. */
    languageService?: Promise<RpaLanguageService>;
    modelSettings?: Readonly<{
        read: () => Promise<Readonly<{
            configured: boolean;
            credentialConfigured: boolean;
            credentialHealth: ModelCredentialHealth;
            invocationHealth: ModelInvocationHealth;
            lastFailureKind?: ModelFailureKind;
            provider?: string;
            model?: string;
            baseUrl?: string;
            thinkingLevel?: ModelThinkingLevel;
        }>>;
        save?: (input: Readonly<{provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: ModelThinkingLevel}>) => Promise<Readonly<{
            configured: boolean;
            credentialConfigured: boolean;
            credentialHealth: ModelCredentialHealth;
            invocationHealth: ModelInvocationHealth;
            lastFailureKind?: ModelFailureKind;
            provider?: string;
            model?: string;
            baseUrl?: string;
            thinkingLevel?: ModelThinkingLevel;
        }>>;
        test?: (input: Readonly<{provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: ModelThinkingLevel}>) => Promise<ModelTestResult>;
    }>;
    /** Extension-owned entry points may open the existing Settings surface directly. */
    initialModelSettingsOpen?: boolean;
    /** Auto-open trusted Model Settings once on first start when no model is configured. */
    autoOpenModelSettingsWhenUnconfigured?: boolean;
    /** High-risk HITL details/final controls render only on extension-owned surfaces. */
    trustedInteractionSurface?: boolean;
};

export type ProductUIHandle = {
    setView(view: WorkspaceProductView): void;
    /**
     * Refresh hook for the outer content controller: push a fresh Workbench
     * snapshot without remounting. The UI pulls the bound chat document once
     * per call and updates bound runs from the snapshot; the controller owns
     * the refresh cadence (no per-run polling timers live in the UI).
     */
    setWorkbenchSnapshot(snapshot: WorkbenchSnapshot): void;
    setDeveloperEnabled(enabled: boolean): void;
    unmount(): void;
    open(): void;
    close(): void;
};

const noopHandle = (): ProductUIHandle => ({
    setView: () => undefined,
    setWorkbenchSnapshot: () => undefined,
    setDeveloperEnabled: () => undefined,
    unmount: () => undefined,
    open: () => undefined,
    close: () => undefined,
});

type AuthoringOverlay = 'teach' | 'annotate';

export const mountProductUI = (opts: ProductUIOptions): ProductUIHandle => {
    if (document.getElementById(ROOT_ID)) {
        return noopHandle();
    }

    if (opts.locale) {
        setLocalePreference('auto');
    } else {
        setLocale('en');
    }
    const attachmentStaging = opts.attachmentStaging ?? createMemoryWorkbenchAttachmentStagingStore();
    const presentation = createWorkbenchPresentationController(opts.presentation);
    const keybindings = createWorkbenchKeybindingController(opts.keybindings);
    const workbenchDocuments = opts.workbenchDocuments ?? null;
    const chatController = createWorkbenchChatController(workbenchDocuments ?? undefined);
    const programDocuments = opts.programDocuments ?? unavailableProgramDocuments();
    const scriptController = createScriptDocumentController(programDocuments);
    const resourceController = createResourceDocumentController(workbenchDocuments);

    const responsiveDefaultWidth = (): number => {
        const viewport = typeof window.innerWidth === 'number' && window.innerWidth > 0
            ? window.innerWidth
            : WORKBENCH_DEFAULT_WIDTH;
        return clampWorkbenchWidth(Math.round(Math.min(480, Math.max(WORKBENCH_MIN_WIDTH, viewport * 0.34))));
    };
    let hasExplicitWidth = opts.initialWidth !== undefined;

    const state: {
        view: WorkspaceProductView;
        ui: UiState;
        documents: WorkbenchDocumentsState;
        keybindingCapture: WorkbenchKeybindingCommandId | null;
        keybindingError: string | null;
        width: number;
        collapsed: boolean;
        composerMode: ComposerMode;
        paletteOpen: boolean;
        menuOpen: boolean;
        settingsQuery: string;
        overlayReturnFocus: HTMLElement | null;
        overlay: AuthoringOverlay | null;
        annotateAutoCollapsed: boolean;
        documentBeforeAnnotate?: string;
        script: ProgramDocumentState | null;
        scriptSelection: Readonly<{startLine: number; endLine: number}> | null;
        /** Script breakpoints by line. true=enabled, false=disabled. */
        scriptBreakpoints: Map<string, Map<number, ScriptBreakpointState>>;
        scriptBusy: 'saving' | 'validating' | 'reloading' | null;
        scriptError: string | null;
        pendingRunName: string | null;
        liveRunTaskId: string | null;
        historyRunTaskId: string | null;
        workbenchSnapshot: WorkbenchSnapshot | null;
        composerDrafts: Map<string, string>;
        composerInputHistory: Map<string, string[]>;
        composerAttachmentDrafts: Map<string, WorkbenchStagedAttachmentReference[]>;
        composerAttachmentGenerations: Map<string, number>;
        composerAttachmentError: Map<string, string>;
        composerAttachmentBusy: Set<string>;
        resourceDocuments: ReadonlyMap<string, WorkbenchResourceState>;
        resourceClosePrompt: string | null;
        serviceRuns: Map<string, WorkbenchAutomationRun>;
        runMutations: Map<string, WorkbenchRunMutationState>;
        recentRuns: WorkbenchRunSummary[];
        recentRunNextCursor: string | null;
        recentRunHistoryLoading: boolean;
        recentRunHistoryError: string | null;
        runCompareTargets: Map<string, string>;
        runOpenError: string | null;
        runStartError: string | null;
        buildBusy: boolean;
        buildError: string | null;
        buildReview: Readonly<{
            summary: string;
            baseSource: string;
            appliedSource: string;
            firstChangedLine: number;
        }> | null;
        entityNotice: string | null;
        modelSettings: {
            loaded: boolean;
            loading: boolean;
            testing: boolean;
            saving: boolean;
            configured: boolean;
            credentialConfigured: boolean;
            credentialHealth: ModelCredentialHealth;
            invocationHealth: ModelInvocationHealth;
            lastFailureKind: ModelFailureKind | null;
            presetId: ModelPresetId;
            provider: string;
            model: string;
            baseUrl: string;
            thinkingLevel: ModelThinkingLevel;
            dirty: boolean;
            firstStartOnboarding: boolean;
            notice: ModelSettingsNotice | null;
            error: string | null;
        };
    } = {
        view: opts.view,
        ui: createUiState(),
        documents: createDocumentsState(),
        keybindingCapture: null,
        keybindingError: null,
        width: opts.initialWidth !== undefined ? clampWorkbenchWidth(opts.initialWidth) : responsiveDefaultWidth(),
        collapsed: false,
        composerMode: 'agent',
        paletteOpen: false,
        menuOpen: opts.initialModelSettingsOpen === true,
        settingsQuery: '',
        overlayReturnFocus: null,
        overlay: null,
        annotateAutoCollapsed: false,
        get script() {return scriptController.document();},
        scriptSelection: null,
        scriptBreakpoints: new Map(),
        get scriptBusy() {return scriptController.busy();},
        get scriptError() {return scriptController.error();},
        pendingRunName: null,
        liveRunTaskId: null,
        historyRunTaskId: null,
        workbenchSnapshot: null,
        composerDrafts: new Map(),
        composerInputHistory: new Map(),
        composerAttachmentDrafts: new Map(),
        composerAttachmentGenerations: new Map(),
        composerAttachmentError: new Map(),
        composerAttachmentBusy: new Set(),
        get resourceDocuments() {return resourceController.states();},
        resourceClosePrompt: null,
        serviceRuns: new Map(),
        runMutations: new Map(),
        recentRuns: [],
        recentRunNextCursor: null,
        recentRunHistoryLoading: false,
        recentRunHistoryError: null,
        runCompareTargets: new Map(),
        runOpenError: null,
        runStartError: null,
        buildBusy: false,
        buildError: null,
        buildReview: null,
        entityNotice: null,
        modelSettings: {
            loaded: false,
            loading: false,
            testing: false,
            saving: false,
            configured: false,
            credentialConfigured: false,
            credentialHealth: 'missing',
            invocationHealth: 'unknown',
            lastFailureKind: null,
            presetId: 'custom',
            provider: 'openai-compatible',
            model: '',
            baseUrl: '',
            thinkingLevel: 'off',
            dirty: false,
            firstStartOnboarding: false,
            notice: null,
            error: null,
        },
    };

    // Credential material exists only on an extension-owned surface that
    // supplies modelSettings.save. Ordinary content never receives or stores it.
    let trustedCredentialDraft = '';
    let apiKeyVisible = false;
    let modelSettingsInputGeneration = 0;
    let trustedCredentialGeneration = 0;
    let autoModelSetupChecked = false;
    let focusModelOnSettingsOpen = false;
    let unmounted = false;
    let unsubscribeLocaleStore: (() => void) | null = null;

    const applyLocalePreference = (preference: UiLocalePreference, persist: boolean): void => {
        setLocalePreference(preference);
        if (persist && opts.locale) {
            void opts.locale.write(preference).catch(() => undefined);
        }
        renderAll();
    };

    const loadLocale = (): void => {
        const store = opts.locale;
        if (!store) {return;}
        void store.read().then((preference) => {
            if (unmounted) {return;}
            const previous = getLocale();
            const previousPref = getLocalePreference();
            setLocalePreference(preference);
            if (previous !== getLocale() || previousPref !== getLocalePreference()) {
                renderAll();
            }
        }).catch(() => undefined);
        if (store.subscribe) {
            unsubscribeLocaleStore = store.subscribe((preference) => {
                if (unmounted) {return;}
                const previous = getLocale();
                const previousPref = getLocalePreference();
                setLocalePreference(preference);
                if (previous !== getLocale() || previousPref !== getLocalePreference()) {
                    renderAll();
                }
            });
        }
    };

    let closeOthersQueue: string[] | null = null;
    let continueCloseOthersQueue: () => void = () => undefined;
    const now = opts.now ?? (() => Date.now());
    const selectChat = (chatId: string | null): number => chatController.select(chatId);
    const initialScriptHydration = scriptController.initializeDraft();
    if (initialScriptHydration !== null) {
        void initialScriptHydration.then((outcome) => {
            if (outcome.status === 'stale') {return;}
            syncScriptTab();
            renderAll();
        });
    }

    // Persistent document views (spec §4.1): one stable root + in-place update
    // per open document. Normal state updates never destroy the active
    // document's DOM; only the underlying tab set can evict a view.
    const documentViews = new Map<string, DocumentView>();
    const bodyScrollByDocument = new Map<string, number>();
    let attachedViewId: string | null = null;
    let tabBarView: TabBarView | null = null;
    let paletteView: PaletteView | null = null;
    type SettingsView = Readonly<{root: HTMLElement; update(): void; focus(): void; destroy(): void}>;
    let settingsView: SettingsView | null = null;
    const BODY_DOCUMENT_CLASSES = [
        'rpa-editor-document',
        'rpa-run-document',
        'rpa-resource-editor-document',
        'rpa-resource-inspector-document',
    ] as const;

    const host = document.createElement('div');
    host.id = ROOT_ID;
    host.setAttribute('data-rpa-panel', 'product');
    host.setAttribute('data-rpa-snapshot-ignore', 'true');
    host.style.position = 'fixed';
    host.style.top = '0';
    host.style.right = '0';
    host.style.height = '100vh';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';

    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = productStyles;
    const root = el('div', 'rpa-root');
    shadow.append(style, root);

    const launcher = document.createElement('button');
    launcher.className = 'rpa-launcher';
    launcher.dataset.rpaProductLauncher = 'true';
    launcher.setAttribute('data-rpa-snapshot-ignore', 'true');
    launcher.setAttribute('aria-label', uiText('Open Workbench'));
    launcher.setAttribute('title', uiText('Open Workbench'));

    const panel = document.createElement('div');
    panel.className = 'rpa-panel';
    panel.dataset.rpaProductPanel = 'true';
    panel.setAttribute('data-rpa-snapshot-ignore', 'true');
    panel.hidden = false;

    const resizeHandle = el('div', 'rpa-resize');
    resizeHandle.dataset.rpaProductResize = 'true';
    const connectionBanner = el('div', 'rpa-connection-banner');
    connectionBanner.hidden = true;
    const tabHost = el('div', 'rpa-tabhost');
    const body = el('div', 'rpa-body');
    const composerHost = el('div', 'rpa-composer-host');
    const globalOverlayHost = el('div', 'rpa-global-overlay-host');

    const captureOverlayReturnFocus = (): void => {
        if (state.paletteOpen || state.menuOpen || state.resourceClosePrompt) {return;}
        const active = shadow.activeElement;
        state.overlayReturnFocus = active instanceof HTMLElement ? active : null;
    };
    const restoreOverlayReturnFocus = (): void => {
        const target = state.overlayReturnFocus;
        state.overlayReturnFocus = null;
        if (!target) {return;}
        queueMicrotask(() => {
            if (target.isConnected && !state.collapsed) {target.focus({preventScroll: true});}
        });
    };

    panel.append(resizeHandle, connectionBanner, tabHost, body, composerHost, globalOverlayHost);
    root.append(launcher, panel);
    document.documentElement.appendChild(host);

    const applyPanelWidth = (): void => {
        const viewport = typeof window.innerWidth === 'number' ? window.innerWidth : WORKBENCH_DEFAULT_WIDTH;
        const effective = viewport < 640 ? Math.min(state.width, Math.max(WORKBENCH_MIN_WIDTH, viewport)) : state.width;
        panel.style.width = `${String(effective)}px`;
        document.documentElement.style.setProperty('--rpa-workbench-right-inset', state.collapsed ? '0px' : `${String(effective)}px`);
    };

    const authoringLocked = (): boolean =>
        state.overlay !== null || state.view.activity.kind === 'teach' || state.view.activity.kind === 'annotate';

    const activeOverlay = (): AuthoringOverlay | null => {
        if (state.overlay) {
            return state.overlay;
        }
        if (state.view.activity.kind === 'teach') {
            return 'teach';
        }
        if (state.view.activity.kind === 'annotate') {
            return 'annotate';
        }
        return null;
    };

    type TabPreferenceMutation = (preferences: WorkbenchTabPreferences) => WorkbenchTabPreferences;
    const mutatePresentation = (mutation: WorkbenchPresentationMutation): void => {
        presentation.mutate(mutation);
    };
    const mutateTabPreferences = (mutation: TabPreferenceMutation): void => {
        mutatePresentation((preferences) => withPresentationTabs(preferences, mutation(preferences.tabs)));
    };
    const openPreferredDocument = (document: WorkbenchDocument): void => {
        mutateTabPreferences((preferences) => rememberOpenedTab(preferences, document.id));
        state.documents = applyTabPreferences(openDocument(state.documents, document), presentation.current().tabs);
        mutatePresentation((preferences) => rememberPresentationDocument(preferences, state.documents.activeId));
    };
    const togglePreferredPin = (id: string): void => {
        state.documents = togglePinned(state.documents, id);
        const document = findDocument(state.documents, id);
        if (document?.kind === 'run' || document?.kind === 'resource') {
            mutateTabPreferences((preferences) => rememberTabPin(preferences, id, document.pinned));
        }
    };
    const reorderPreferredDocument = (id: string, targetId: string, placement: 'before' | 'after'): void => {
        state.documents = reorderDocument(state.documents, id, targetId, placement);
        mutateTabPreferences((preferences) => rememberTabReorder(preferences, id, targetId, placement));
    };

    const currentKeybindings = (): WorkbenchKeybindings => keybindings.bindings();
    const setKeybinding = (commandId: WorkbenchKeybindingCommandId, binding: string): boolean => {
        const result = keybindings.set(commandId, binding);
        if (!result.ok) {
            state.keybindingError = result.error;
            return false;
        }
        state.keybindingError = null;
        return true;
    };
    const resetKeybinding = (commandId: WorkbenchKeybindingCommandId): void => {
        keybindings.reset(commandId);
        state.keybindingCapture = null;
        state.keybindingError = null;
    };

    const syncDocuments = (view: WorkspaceProductView): void => {
        // Bind a just-started automation run to a live Run tab (spec §14). Only
        // runs started from this Workbench auto-open a tab; other agent turns
        // stay in the Chat transcript.
        if (state.pendingRunName && view.activeTask && view.activity.kind === 'agent') {
            const task = view.activeTask;
            openPreferredDocument({
                kind: 'run',
                id: runDocumentId(task.taskId),
                pinned: false,
                title: `Run: ${state.pendingRunName}`,
                status: task.status,
                source: 'live',
            });
            state.liveRunTaskId = task.taskId;
            state.pendingRunName = null;
        }
        if (state.liveRunTaskId) {
            const id = runDocumentId(state.liveRunTaskId);
            const liveTask = view.activeTask?.taskId === state.liveRunTaskId ? view.activeTask : undefined;
            if (liveTask) {
                state.documents = updateDocument(state.documents, id, (document) =>
                    document.kind === 'run' ? { ...document, status: liveTask.status } : document,
                );
            } else {
                // The bound task left the projection (cleared or replaced);
                // close the stale view. The runtime is never stopped by this.
                state.documents = removeDocuments(state.documents, (document) => document.id === id);
                state.liveRunTaskId = null;
            }
        }
        // Compatibility only: service-backed Workbench history is opened via
        // runHistory -> getRun and must never re-enter legacy Task history.
        if (!workbenchDocuments && view.historyDetail) {
            const detail = view.historyDetail;
            if (state.historyRunTaskId !== detail.taskId) {
                if (state.historyRunTaskId) {
                    state.documents = removeDocuments(
                        state.documents,
                        (document) => document.id === runDocumentId(state.historyRunTaskId ?? ''),
                    );
                }
                state.historyRunTaskId = detail.taskId;
            }
            openPreferredDocument({
                kind: 'run',
                id: runDocumentId(detail.taskId),
                pinned: false,
                title: `Run: ${detail.title}`,
                status: detail.status,
                source: 'history',
            });
        } else if (state.historyRunTaskId) {
            state.documents = removeDocuments(
                state.documents,
                (document) => document.id === runDocumentId(state.historyRunTaskId ?? ''),
            );
            state.historyRunTaskId = null;
        }
    };

    /** Bind/update a service-backed Run tab for a real backend run. */
    const bindServiceRun = (run: WorkbenchAutomationRun, rememberPresentation = true): void => {
        state.serviceRuns.set(run.runId, run);
        if (!isWorkbenchRunTerminal(run.status)) {opts.onWorkbenchActivityChange?.(true);}
        const document: WorkbenchDocument = {
            kind: 'run',
            id: runDocumentId(run.runId),
            pinned: false,
            title: `Run: ${runExecutionTitle(run)}`,
            status: run.status,
            source: 'service',
            runId: run.runId,
        };
        if (rememberPresentation) {
            openPreferredDocument(document);
            return;
        }
        const preferredActiveId = presentation.current().activeDocumentId;
        state.documents = applyTabPreferences(openDocument(state.documents, document), presentation.current().tabs);
        if (preferredActiveId && findDocument(state.documents, preferredActiveId)) {
            state.documents = {
                ...state.documents,
                activeId: preferredActiveId,
                mru: [...state.documents.mru.filter((entry) => entry !== preferredActiveId), preferredActiveId],
            };
        }
    };

    /** Refresh a bound run in place without changing tab activation. */
    const updateServiceRun = (run: WorkbenchAutomationRun): void => {
        state.serviceRuns.set(run.runId, run);
        state.documents = updateDocument(state.documents, runDocumentId(run.runId), (document) =>
            document.kind === 'run' && document.source === 'service' ? { ...document, status: run.status } : document,
        );
    };

    const serviceRunRefreshGenerations = new Map<string, number>();
    const serviceRunRefreshInFlight = new Map<string, number>();
    const invalidateServiceRunRefresh = (runId: string): void => {
        serviceRunRefreshGenerations.set(runId, (serviceRunRefreshGenerations.get(runId) ?? 0) + 1);
        serviceRunRefreshInFlight.delete(runId);
    };
    const refreshMissingServiceRun = (runId: string): void => {
        if (!workbenchDocuments || serviceRunRefreshInFlight.has(runId)) {return;}
        const generation = (serviceRunRefreshGenerations.get(runId) ?? 0) + 1;
        serviceRunRefreshGenerations.set(runId, generation);
        serviceRunRefreshInFlight.set(runId, generation);
        void workbenchDocuments.getRun(runId).then((run) => {
            if (serviceRunRefreshGenerations.get(runId) !== generation) {return;}
            if (run === null) {
                state.serviceRuns.delete(runId);
            } else {
                updateServiceRun(run);
            }
            renderAll();
        }).catch(() => undefined).finally(() => {
            if (serviceRunRefreshInFlight.get(runId) === generation) {
                serviceRunRefreshInFlight.delete(runId);
            }
        });
    };

    const RUN_HISTORY_PAGE_SIZE = 100;
    let recentRunHistoryGeneration = 0;
    let recentRunOpenGeneration = 0;
    const loadRecentRuns = (): void => {
        if (!workbenchDocuments) {return;}
        const generation = ++recentRunHistoryGeneration;
        state.recentRunHistoryLoading = true;
        state.recentRunHistoryError = null;
        if (state.paletteOpen) {renderGlobalOverlay();}
        void workbenchDocuments.runHistory({limit: RUN_HISTORY_PAGE_SIZE}).then((page) => {
            if (recentRunHistoryGeneration !== generation) {return;}
            state.recentRuns = [...page.items];
            state.recentRunNextCursor = page.nextCursor ?? null;
        }).catch(() => {
            if (recentRunHistoryGeneration !== generation) {return;}
            state.recentRunNextCursor = null;
            state.recentRunHistoryError = 'Run history could not be loaded. Try again.';
        }).finally(() => {
            if (recentRunHistoryGeneration !== generation) {return;}
            state.recentRunHistoryLoading = false;
            if (state.paletteOpen) {renderGlobalOverlay();}
        });
    };
    const loadMoreRecentRuns = (): void => {
        if (!workbenchDocuments || state.recentRunHistoryLoading) {return;}
        const cursor = state.recentRunNextCursor;
        if (!cursor) {
            if (state.recentRunHistoryError !== null) {loadRecentRuns();}
            return;
        }
        const generation = recentRunHistoryGeneration;
        state.recentRunHistoryLoading = true;
        state.recentRunHistoryError = null;
        if (state.paletteOpen) {renderGlobalOverlay();}
        void workbenchDocuments.runHistory({limit: RUN_HISTORY_PAGE_SIZE, cursor}).then((page) => {
            if (recentRunHistoryGeneration !== generation) {return;}
            const known = new Set(state.recentRuns.map((run) => run.runId));
            state.recentRuns = [
                ...state.recentRuns,
                ...page.items.filter((run) => !known.has(run.runId)),
            ];
            state.recentRunNextCursor = page.nextCursor ?? null;
        }).catch(() => {
            if (recentRunHistoryGeneration !== generation) {return;}
            state.recentRunHistoryError = 'Older Run history could not be loaded. Try again.';
        }).finally(() => {
            if (recentRunHistoryGeneration !== generation) {return;}
            state.recentRunHistoryLoading = false;
            if (state.paletteOpen) {renderGlobalOverlay();}
        });
    };
    const openRecentServiceRun = (runId: string): void => {
        if (!workbenchDocuments) {
            commands.openHistoryTask(runId);
            return;
        }
        const generation = ++recentRunOpenGeneration;
        state.runOpenError = null;
        renderAll();
        void workbenchDocuments.getRun(runId).then((run) => {
            if (recentRunOpenGeneration !== generation) {return;}
            if (run === null) {
                state.runOpenError = 'This Run is no longer available. Refresh and try again.';
                renderAll();
                return;
            }
            state.runOpenError = null;
            bindServiceRun(run);
            renderAll();
        }).catch((error: unknown) => {
            if (recentRunOpenGeneration !== generation) {return;}
            state.runOpenError = error instanceof ProductFaultError
                ? error.fault.message
                : 'This Run could not be opened. Try again.';
            renderAll();
        });
    };

    // Snapshot freshness: every internal fetch and every external push bumps
    // the generation; a response that resolves after a newer request/push was
    // issued is stale and must never reach applyWorkbenchSnapshot.
    let snapshotRequestGeneration = 0;
    const fetchWorkbenchSnapshot = async (): Promise<WorkbenchSnapshot | null> => {
        if (!workbenchDocuments) {return null;}
        const generation = ++snapshotRequestGeneration;
        const snapshot = await workbenchDocuments.snapshot();
        return generation === snapshotRequestGeneration ? snapshot : null;
    };

    const currentChatControlBusy = (): ChatControlOperation | null =>
        chatController.currentControlOperation();

    const chatMutationPending = (
        operation: WorkbenchChatMutationOperation,
        targetId?: string,
    ): boolean => chatController.mutationPending(operation, targetId);

    const currentChatMutationErrors = (): readonly string[] => chatController.mutationErrors();

    const beginRunMutation = (runId: string, operation: WorkbenchRunMutationOperation): boolean => {
        if (state.runMutations.get(runId)?.pending === true) {return false;}
        state.runMutations.set(runId, {operation, pending: true});
        renderBody();
        return true;
    };

    const completeRunMutation = (runId: string): void => {
        state.runMutations.delete(runId);
    };

    const failRunMutation = (
        runId: string,
        operation: WorkbenchRunMutationOperation,
        error: unknown,
        fallback: string,
    ): void => {
        state.runMutations.set(runId, {
            operation,
            pending: false,
            error: error instanceof Error ? error.message : fallback,
        });
        renderBody();
    };

    const applyWorkbenchSnapshot = (snapshot: WorkbenchSnapshot): boolean => {
        if (snapshot.workspace !== state.view.workspace) {return false;}
        state.workbenchSnapshot = snapshot;
        chatController.confirmControl(snapshot.activeTurns);
        const activeRunIds = new Set(snapshot.runs.map((run) => run.runId));
        for (const run of snapshot.runs) {
            if (state.serviceRuns.has(run.runId)) {
                invalidateServiceRunRefresh(run.runId);
                updateServiceRun(run);
            }
        }
        for (const [runId, run] of state.serviceRuns) {
            if (!activeRunIds.has(runId) && !isWorkbenchRunTerminal(run.status)) {
                refreshMissingServiceRun(runId);
            }
        }
        opts.onWorkbenchActivityChange?.(
            snapshot.activeTurns.some((turn) => turn.state === 'running' || turn.state === 'paused')
            || snapshot.runs.some((run) => !isWorkbenchRunTerminal(run.status)),
        );
        return true;
    };

    const activeChatTurn = () => state.workbenchSnapshot?.activeTurns.find((turn) =>
        turn.chatId === chatController.selectedChatId() && (turn.state === 'running' || turn.state === 'paused'));

    const activeChatTask = () => {
        const turn = activeChatTurn();
        const task = state.view.activeTask;
        return turn && task?.taskId === turn.sessionId ? task : undefined;
    };

    const activeChatTurnMachine = () => {
        const chatView = chatController.view();
        return projectChatTurnMachine({
            ...(activeChatTurn() === undefined ? {} : {activeTurn: activeChatTurn()}),
            waitingForUser: activeChatTask()?.status === 'waiting_for_user',
            controlBusy: currentChatControlBusy(),
            blocks: chatView.status === 'ready' ? chatView.chat.blocks : [],
        });
    };

    const composerDraftKey = (chatId: string, mode: ComposerMode): string => `${chatId}:${mode}`;
    const currentComposerDraftKey = (): string | null => {
        const chatId = chatController.selectedChatId();
        return chatId === null ? null : composerDraftKey(chatId, state.composerMode);
    };
    const currentComposerAttachmentBusy = (): boolean => {
        const key = currentComposerDraftKey();
        return key !== null && state.composerAttachmentBusy.has(key);
    };
    const currentComposerAttachmentError = (): string | null => {
        const key = currentComposerDraftKey();
        return key === null ? null : state.composerAttachmentError.get(key) ?? null;
    };
    const currentChatAmendBusy = (): boolean => {
        const key = currentComposerDraftKey();
        return key !== null && chatController.amendBusy(key);
    };
    const currentChatAmendError = (): string | null => {
        const key = currentComposerDraftKey();
        return key === null ? null : chatController.amendError(key);
    };
    const currentChatSendError = (): string | null => {
        const key = currentComposerDraftKey();
        return key === null ? null : chatController.sendError(key);
    };
    const setComposerDraftForKey = (key: string, draft: string): void => {
        if (draft.length === 0) {state.composerDrafts.delete(key);}
        else {state.composerDrafts.set(key, draft);}
        mutatePresentation((preferences) => rememberPresentationDraft(preferences, key, draft));
    };
    const rememberComposerInput = (chatId: string, mode: ComposerMode, input: string): void => {
        const text = input.trim();
        if (!text) {return;}
        const key = composerDraftKey(chatId, mode);
        const history = state.composerInputHistory.get(key) ?? [];
        if (history.at(-1) === text) {return;}
        state.composerInputHistory.set(key, [...history, text].slice(-50));
    };
    const previousComposerInput = (): string | undefined => {
        const chatId = chatController.selectedChatId();
        if (chatId === null) {return undefined;}
        const local = state.composerInputHistory.get(composerDraftKey(chatId, state.composerMode))?.at(-1);
        if (local) {return local;}
        const chatView = chatController.view();
        if (state.composerMode !== 'agent' || chatView.status !== 'ready' || chatView.chat.chatId !== chatId) {
            return undefined;
        }
        for (let index = chatView.chat.blocks.length - 1; index >= 0; index -= 1) {
            const block = chatView.chat.blocks[index];
            if ((block.kind === 'user_message' || block.kind === 'user_amendment') && block.text.trim()) {
                return block.text.trim();
            }
        }
        return undefined;
    };
    const restorePreviousComposerInput = (): void => {
        const chatId = chatController.selectedChatId();
        if (state.ui.composer.length !== 0 || chatId === null) {return;}
        const previous = previousComposerInput();
        if (!previous) {return;}
        state.ui.composer = previous;
        setComposerDraftForKey(composerDraftKey(chatId, state.composerMode), previous);
        renderComposerHost();
    };
    const saveComposerDraft = (): void => {
        const chatId = chatController.selectedChatId();
        if (chatId === null) {return;}
        setComposerDraftForKey(composerDraftKey(chatId, state.composerMode), state.ui.composer);
    };
    const restoreComposerDraft = (chatId: string, mode: ComposerMode): void => {
        state.ui.composer = state.composerDrafts.get(composerDraftKey(chatId, mode)) ?? '';
        const key = composerDraftKey(chatId, mode);
        state.composerAttachmentError.delete(key);
        chatController.clearComposerErrors(key);
    };

    const composerAttachments = (): readonly WorkbenchStagedAttachmentReference[] => {
        const chatId = chatController.selectedChatId();
        if (chatId === null) {return [] as const;}
        return state.composerAttachmentDrafts.get(composerDraftKey(chatId, state.composerMode)) ?? [];
    };

    const setComposerAttachmentsForKey = (key: string, attachments: readonly WorkbenchStagedAttachmentReference[]): void => {
        if (attachments.length === 0) {state.composerAttachmentDrafts.delete(key);}
        else {state.composerAttachmentDrafts.set(key, [...attachments]);}
        mutatePresentation((preferences) => rememberPresentationAttachmentDraft(preferences, key, attachments));
    };

    const setComposerAttachments = (attachments: readonly WorkbenchStagedAttachmentReference[]): void => {
        const chatId = chatController.selectedChatId();
        if (chatId === null) {return;}
        setComposerAttachmentsForKey(composerDraftKey(chatId, state.composerMode), attachments);
    };

    const composerAttachmentGeneration = (key: string): number => state.composerAttachmentGenerations.get(key) ?? 0;

    const retireComposerAttachmentKey = (key: string): void => {
        const references = state.composerAttachmentDrafts.get(key) ?? [];
        const wasBusy = state.composerAttachmentBusy.has(key);
        state.composerAttachmentDrafts.delete(key);
        if (wasBusy) {state.composerAttachmentGenerations.set(key, composerAttachmentGeneration(key) + 1);}
        else {state.composerAttachmentGenerations.delete(key);}
        state.composerAttachmentBusy.delete(key);
        state.composerAttachmentError.delete(key);
        for (const reference of references) {void attachmentStaging.release(reference).catch(() => undefined);}
    };

    const retireChatBackingState = (chatId: string): void => {
        const prefix = `${chatId}:`;
        const keys = new Set<string>([
            ...[...state.composerDrafts.keys()].filter((key) => key.startsWith(prefix)),
            ...[...state.composerInputHistory.keys()].filter((key) => key.startsWith(prefix)),
            ...[...state.composerAttachmentDrafts.keys()].filter((key) => key.startsWith(prefix)),
            ...[...state.composerAttachmentGenerations.keys()].filter((key) => key.startsWith(prefix)),
            ...[...state.composerAttachmentError.keys()].filter((key) => key.startsWith(prefix)),
            ...[...state.composerAttachmentBusy].filter((key) => key.startsWith(prefix)),
        ]);
        for (const key of keys) {
            state.composerDrafts.delete(key);
            state.composerInputHistory.delete(key);
            retireComposerAttachmentKey(key);
        }
        chatController.retireChat(chatId);
        mutatePresentation((preferences) => forgetPresentationChatDrafts(preferences, chatId));
    };

    const addComposerPastedText = (content: string): void => {
        const current = composerAttachments();
        const key = currentComposerDraftKey();
        if (key === null || state.composerAttachmentBusy.has(key)) {return;}
        const generation = composerAttachmentGeneration(key);
        try {
            const ordinal = current.filter((attachment) => attachment.kind === 'text' && attachment.name.startsWith('Pasted text ')).length + 1;
            const payload = pastedTextAttachment(content, ordinal, current);
            state.composerAttachmentBusy.add(key);
            state.composerAttachmentError.delete(key);
            renderComposerHost();
            void attachmentStaging.stage(payload).then((reference) => {
                if (composerAttachmentGeneration(key) !== generation) {
                    void attachmentStaging.release(reference).catch(() => undefined);
                    return;
                }
                const latest = state.composerAttachmentDrafts.get(key) ?? [];
                setComposerAttachmentsForKey(key, [...latest, reference]);
            }).catch((error: unknown) => {
                state.composerAttachmentError.set(key, error instanceof Error ? error.message : 'The pasted text could not be attached.');
            }).finally(() => {
                state.composerAttachmentBusy.delete(key);
                if (composerAttachmentGeneration(key) !== generation && !state.composerAttachmentDrafts.has(key)) {
                    state.composerAttachmentGenerations.delete(key);
                }
                renderComposerHost();
            });
        } catch (error) {
            state.composerAttachmentError.set(key, error instanceof Error ? error.message : 'The pasted text could not be attached.');
            renderComposerHost();
        }
    };

    const addComposerFiles = (files: readonly File[]): void => {
        const chatId = chatController.selectedChatId();
        if (files.length === 0 || chatId === null) {return;}
        const draftKey = composerDraftKey(chatId, state.composerMode);
        if (state.composerAttachmentBusy.has(draftKey)) {return;}
        const generation = composerAttachmentGeneration(draftKey);
        const initial = [...(state.composerAttachmentDrafts.get(draftKey) ?? [])];
        state.composerAttachmentBusy.add(draftKey);
        state.composerAttachmentError.delete(draftKey);
        renderComposerHost();
        void (async () => {
            const staged: WorkbenchStagedAttachmentReference[] = [];
            const validation = [...initial];
            try {
                for (const file of files) {
                    const payload = await fileAttachment(file, validation);
                    const reference = await attachmentStaging.stage(payload);
                    staged.push(reference);
                    validation.push(reference);
                }
                if (composerAttachmentGeneration(draftKey) !== generation) {
                    await Promise.all(staged.map((reference) => attachmentStaging.release(reference).catch(() => undefined)));
                    return;
                }
                const latest = state.composerAttachmentDrafts.get(draftKey) ?? [];
                setComposerAttachmentsForKey(draftKey, [...latest, ...staged]);
            } catch (error) {
                await Promise.all(staged.map((reference) => attachmentStaging.release(reference).catch(() => undefined)));
                throw error;
            }
        })().catch((error: unknown) => {
            state.composerAttachmentError.set(draftKey, error instanceof Error ? error.message : 'The attachment could not be read.');
        }).finally(() => {
            state.composerAttachmentBusy.delete(draftKey);
            if (composerAttachmentGeneration(draftKey) !== generation && !state.composerAttachmentDrafts.has(draftKey)) {
                state.composerAttachmentGenerations.delete(draftKey);
            }
            renderComposerHost();
        });
    };

    const removeComposerAttachment = (attachmentId: string): void => {
        const current = composerAttachments();
        const removed = current.find((attachment) => attachment.attachmentId === attachmentId);
        setComposerAttachments(current.filter((attachment) => attachment.attachmentId !== attachmentId));
        if (removed) {void attachmentStaging.release(removed).catch(() => undefined);}
        const key = currentComposerDraftKey();
        if (key !== null) {state.composerAttachmentError.delete(key);}
        renderComposerHost();
    };

    const chatScrollSlot = (chatId: string) => chatController.scrollSlot(chatId);
    const currentChatNewActivity = (): boolean => {
        const chatId = chatController.selectedChatId();
        return chatId === null ? false : chatScrollSlot(chatId).newActivity;
    };
    const chatTitle = (chatId: string, fallback: string): string => {
        const chatView = chatController.view();
        return chatId === chatController.selectedChatId() && chatView.status === 'ready'
            ? chatView.chat.title
            : fallback;
    };
    const maxBodyScrollTop = (): number => Math.max(0, body.scrollHeight - body.clientHeight);
    const bodyAtBottom = (): boolean => maxBodyScrollTop() - body.scrollTop <= 24;
    const captureCurrentChatScroll = (): void => {
        const chatId = chatController.selectedChatId();
        if (chatId === null || attachedViewId !== CHAT_DOCUMENT_ID) {return;}
        const slot = chatScrollSlot(chatId);
        slot.scrollTop = body.scrollTop;
        slot.follow = bodyAtBottom();
        if (slot.follow) {slot.newActivity = false;}
    };
    const acceptWorkbenchChat = (chat: WorkbenchChatDocument, forceFollow = false): void => {
        if (chat.chatId !== chatController.selectedChatId()) {return;}
        const slot = chatScrollSlot(chat.chatId);
        // The first load has no rendered Chat geometry yet. Capturing body
        // scroll at that point would interpret the initial scrollTop=0 as an
        // intentional upward anchor and disable the default bottom-follow.
        if (slot.fingerprint.length > 0) {
            captureCurrentChatScroll();
        }
        if (!chatController.accept(chat, forceFollow)) {return;}
        if (
            state.workbenchSnapshot !== null
            && chat.updatedAt !== undefined
            && chat.lastSeq !== undefined
        ) {
            const summary = {
                chatId: chat.chatId,
                title: chat.title,
                updatedAt: chat.updatedAt,
                lastSeq: chat.lastSeq,
            };
            const exists = state.workbenchSnapshot.chats.some((item) => item.chatId === chat.chatId);
            state.workbenchSnapshot = {
                ...state.workbenchSnapshot,
                chats: exists
                    ? state.workbenchSnapshot.chats.map((item) => item.chatId === chat.chatId ? summary : item)
                    : [...state.workbenchSnapshot.chats, summary],
            };
        }
    };

    body.addEventListener('scroll', () => {
        captureCurrentChatScroll();
        const chatId = chatController.selectedChatId();
        if (chatId === null) {return;}
        const slot = chatScrollSlot(chatId);
        if (slot.follow && slot.newActivity) {
            slot.newActivity = false;
            body.querySelector('[data-rpa-product-action="new-activity"]')?.remove();
        }
    });

    const applyChatRequestResult = (result: ChatRequestResult): void => {
        if (result.status === 'chat') {
            acceptWorkbenchChat(result.chat);
            renderAll();
            return;
        }
        if (result.status === 'error') {
            chatController.setError(result.message);
            renderAll();
        }
    };
    const loadChat = (chatId: string): void => {
        void chatController.requestFull(chatId).then(applyChatRequestResult);
    };
    const refreshChatFromSummary = (summary: WorkbenchChatSummary): void => {
        void chatController.requestRefresh(summary).then(applyChatRequestResult);
    };

    /** Restore presentation choice only while the Chat still exists. */
    const snapshotChatId = (snapshot: WorkbenchSnapshot): string | null => {
        const preferred = presentation.current().tabs.activeChatId;
        if (preferred !== undefined && snapshot.chats.some((chat) => chat.chatId === preferred)) {
            return preferred;
        }
        if (snapshot.defaultChatId !== undefined) {
            return snapshot.defaultChatId;
        }
        return snapshot.chats[0]?.chatId ?? null;
    };

    /** Single initial async load: snapshot → default chat (spec §5). */
    const loadInitialWorkbench = (): void => {
        if (!workbenchDocuments) {
            return;
        }
        const selectionGeneration = chatController.beginSelectionIntent();
        void fetchWorkbenchSnapshot().then((snapshot) => {
            if (snapshot === null) {return;}
            if (chatController.selectedChatId() !== null || !chatController.ownsSelection(selectionGeneration)) {return;}
            applyWorkbenchSnapshot(snapshot);
            const chatId = snapshotChatId(snapshot);
            selectChat(chatId);
            if (chatId === null) {
                chatController.setError('No conversation is available yet.');
                renderAll();
                return;
            }
            if (presentation.isLoaded()) {restoreComposerDraft(chatId, state.composerMode);}
            loadChat(chatId);
            for (const run of snapshot.runs) {
                if (!isWorkbenchRunTerminal(run.status)) {bindServiceRun(run, false);}
            }
            if (opts.trustedInteractionSurface === true) {
                const pendingRun = snapshot.runs.find((run) =>
                    run.status === 'waiting_for_user' && run.interaction !== undefined);
                const pendingId = pendingRun ? runDocumentId(pendingRun.runId) : undefined;
                if (pendingId && findDocument(state.documents, pendingId)) {
                    state.documents = {
                        ...state.documents,
                        activeId: pendingId,
                        mru: [...state.documents.mru.filter((entry) => entry !== pendingId), pendingId],
                    };
                }
            }
            if (snapshot.runs.some((run) => !isWorkbenchRunTerminal(run.status))) {renderAll();}
        }).catch(() => {
            if (chatController.selectedChatId() !== null || !chatController.ownsSelection(selectionGeneration)) {return;}
            chatController.setError('The conversation could not be loaded.');
            renderAll();
        });
    };

    const renderConnectionBanner = (): void => {
        connectionBanner.innerHTML = '';
        if (state.view.connection !== 'disconnected') {
            connectionBanner.hidden = true;
            return;
        }
        connectionBanner.hidden = false;
        connectionBanner.append(statusLine('●', 'Disconnected', 'muted'));
        connectionBanner.append(el('span', undefined, [uiText('Showing last known state. Nothing changed while offline.')]));
        connectionBanner.append(
            button('Retry', () => { commands.reconnect(); }, 'ghost', { dataAction: 'reconnect' }),
        );
    };

    const loadModelSettings = (refresh = false): void => {
        const service = opts.modelSettings;
        if (!service || state.modelSettings.loading || state.modelSettings.dirty || (!refresh && state.modelSettings.loaded)) {return;}
        state.modelSettings.loading = true;
        state.modelSettings.error = null;
        void service.read().then((status) => {
            const loadedBaseUrl = status.baseUrl ?? '';
            state.modelSettings = {
                ...state.modelSettings,
                loaded: true,
                loading: false,
                configured: status.configured,
                credentialConfigured: status.credentialConfigured,
                credentialHealth: status.credentialHealth,
                invocationHealth: status.invocationHealth,
                lastFailureKind: status.lastFailureKind ?? null,
                presetId: detectModelPresetId(loadedBaseUrl),
                provider: status.provider ?? 'openai-compatible',
                model: status.model ?? '',
                baseUrl: loadedBaseUrl,
                thinkingLevel: status.thinkingLevel ?? 'off',
                dirty: false,
                error: null,
            };
            trustedCredentialDraft = '';
            apiKeyVisible = false;
            if (status.configured) {
                state.modelSettings.firstStartOnboarding = false;
            }
            if (
                !autoModelSetupChecked
                && opts.autoOpenModelSettingsWhenUnconfigured === true
                && service.save !== undefined
                && !status.configured
                && !state.menuOpen
                && !state.paletteOpen
                && !state.collapsed
            ) {
                autoModelSetupChecked = true;
                captureOverlayReturnFocus();
                state.modelSettings.firstStartOnboarding = true;
                focusModelOnSettingsOpen = true;
                state.menuOpen = true;
            } else {
                autoModelSetupChecked = true;
            }
            renderGlobalOverlay();
        }).catch((error: unknown) => {
            state.modelSettings.loading = false;
            state.modelSettings.error = error instanceof Error ? error.message : t('settings.model.loadError');
            renderGlobalOverlay();
        });
    };

    const submitModelSave = (
        submitted: Readonly<{provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel: ModelThinkingLevel}>,
        inputGeneration: number,
        credentialGeneration: number,
        successNotice: ModelSettingsNotice | null,
    ): void => {
        const service = opts.modelSettings;
        if (!service?.save) {return;}
        state.modelSettings.saving = true;
        state.modelSettings.error = null;
        state.modelSettings.notice = null;
        renderGlobalOverlay();
        void service.save(submitted).then((status) => {
            const latest = state.modelSettings;
            if (modelSettingsInputGeneration === inputGeneration) {
                const savedBaseUrl = status.baseUrl ?? submitted.baseUrl;
                state.modelSettings = {
                    ...latest,
                    testing: false,
                    saving: false,
                    loaded: true,
                    configured: status.configured,
                    credentialConfigured: status.credentialConfigured,
                    credentialHealth: status.credentialHealth,
                    invocationHealth: status.invocationHealth,
                    lastFailureKind: status.lastFailureKind ?? null,
                    presetId: detectModelPresetId(savedBaseUrl),
                    provider: status.provider ?? submitted.provider,
                    model: status.model ?? submitted.model,
                    baseUrl: savedBaseUrl,
                    thinkingLevel: status.thinkingLevel ?? submitted.thinkingLevel,
                    dirty: false,
                    firstStartOnboarding: status.configured ? false : latest.firstStartOnboarding,
                    notice: successNotice,
                    error: null,
                };
            } else {
                state.modelSettings = {
                    ...latest,
                    testing: false,
                    saving: false,
                    loaded: true,
                    configured: status.configured,
                    credentialConfigured: status.credentialConfigured,
                    credentialHealth: status.credentialHealth,
                    invocationHealth: status.invocationHealth,
                    lastFailureKind: status.lastFailureKind ?? null,
                    dirty: true,
                    firstStartOnboarding: status.configured ? false : latest.firstStartOnboarding,
                    notice: null,
                    error: null,
                };
            }
            if (trustedCredentialGeneration === credentialGeneration) {
                trustedCredentialDraft = '';
                apiKeyVisible = false;
            }
            state.view = {...state.view, modelConfigured: status.configured};
            renderBody();
            renderComposerHost();
            renderGlobalOverlay();
        }).catch((error: unknown) => {
            const latest = state.modelSettings;
            latest.testing = false;
            latest.saving = false;
            latest.notice = null;
            if (modelSettingsInputGeneration === inputGeneration) {
                latest.error = error instanceof Error ? error.message : t('settings.model.saveError');
            } else {
                latest.dirty = true;
                latest.error = null;
            }
            renderGlobalOverlay();
        });
    };

    const saveModelSettings = (): void => {
        const service = opts.modelSettings;
        const settings = state.modelSettings;
        if (!service?.save || settings.saving || settings.testing || !settings.model.trim() || !settings.baseUrl.trim()) {return;}
        const inputGeneration = modelSettingsInputGeneration;
        const credentialGeneration = trustedCredentialGeneration;
        const credentialDraft = trustedCredentialDraft;
        const submitted = {
            provider: settings.provider.trim() || 'openai-compatible',
            model: settings.model.trim(),
            baseUrl: settings.baseUrl.trim(),
            ...(credentialDraft ? {apiKey: credentialDraft} : {}),
            thinkingLevel: settings.thinkingLevel,
        };
        submitModelSave(submitted, inputGeneration, credentialGeneration, {kind: 'saved'});
    };

    const testAndSaveModelSettings = (): void => {
        const service = opts.modelSettings;
        const settings = state.modelSettings;
        if (!service?.test || !service.save || settings.saving || settings.testing || !settings.model.trim() || !settings.baseUrl.trim()) {return;}
        const inputGeneration = modelSettingsInputGeneration;
        const credentialGeneration = trustedCredentialGeneration;
        const credentialDraft = trustedCredentialDraft;
        const submitted = {
            provider: settings.provider.trim() || 'openai-compatible',
            model: settings.model.trim(),
            baseUrl: settings.baseUrl.trim(),
            ...(credentialDraft ? {apiKey: credentialDraft} : {}),
            thinkingLevel: settings.thinkingLevel,
        };
        settings.testing = true;
        settings.error = null;
        settings.notice = null;
        renderGlobalOverlay();
        void service.test(submitted).then((result) => {
            const latest = state.modelSettings;
            latest.testing = false;
            if (modelSettingsInputGeneration !== inputGeneration) {
                latest.dirty = true;
                renderGlobalOverlay();
                return;
            }
            if (!result.ok) {
                latest.error = result.message;
                latest.notice = null;
                renderGlobalOverlay();
                return;
            }
            submitModelSave(submitted, inputGeneration, credentialGeneration, {
                kind: 'testedAndSaved',
                latencyMs: result.latencyMs,
            });
        }).catch((error: unknown) => {
            const latest = state.modelSettings;
            latest.testing = false;
            latest.notice = null;
            if (modelSettingsInputGeneration === inputGeneration) {
                latest.error = error instanceof Error ? error.message : t('settings.model.testError');
            } else {
                latest.dirty = true;
                latest.error = null;
            }
            renderGlobalOverlay();
        });
    };

    const renderTabs = (): void => {
        const overlay = activeOverlay();
        if (overlay) {
            const titleRow = el('div', 'rpa-authoring-title');
            // While the Activity is not yet held (setup), the overlay is
            // dismissible; once the activity owns the workspace, leaving goes
            // through the activity's own Stop/Discard actions.
            if (state.view.activity.kind !== overlay) {
                titleRow.append(
                    button('‹ Back', () => {
                        state.overlay = null;
                        renderAll();
                    }, 'ghost', {
                        className: 'rpa-header-action',
                        dataAction: 'authoring-back',
                        ariaLabel: 'Back to documents',
                    }),
                );
            }
            titleRow.append(
                el('div', 'rpa-brand', [uiText(overlay === 'teach' ? 'Teach the agent' : 'Annotate this page')]),
            );
            titleRow.append(
                button('Collapse', collapsePanel, 'ghost', {
                    className: 'rpa-header-action',
                    dataAction: 'collapse-panel',
                    ariaLabel: 'Collapse sidebar',
                }),
            );
            tabHost.replaceChildren(titleRow);
            return;
        }
        const context: TabBarContext = {
            documents: state.documents,
            runAttention: (id) => {
                const document = findDocument(state.documents, id);
                if (document?.kind !== 'run') {
                    return false;
                }
                if (document.source === 'service') {
                    const run = document.runId !== undefined ? state.serviceRuns.get(document.runId) : undefined;
                    return run !== undefined && !isWorkbenchRunTerminal(run.status);
                }
                return document.source === 'live'
                    && state.view.activeTask !== undefined
                    && runDocumentId(state.view.activeTask.taskId) === id
                    && !isTerminalStatus(state.view.activeTask.status);
            },
            menuOpen: state.menuOpen,
            developerEnabled: state.ui.devEnabled,
            actions: {
                activate: (id) => {
                    activateDocument(id);
                    state.paletteOpen = false;
                    state.menuOpen = false;
                },
                close: (id) => {
                    // All close requests must pass through the document-level
                    // close semantics below. Resource tabs need a real dirty
                    // decision flow and Run tabs have source-specific cleanup;
                    // bypassing it here made the tab chrome silently discard
                    // those contracts.
                    workbenchActions.closeDocument(id);
                },
                closeOthers: (id) => {closeOtherDocuments(id);},
                togglePin: (id) => {
                    togglePreferredPin(id);
                    renderAll();
                },
                reorder: (id, targetId, placement) => {
                    reorderPreferredDocument(id, targetId, placement);
                    renderTabs();
                },
                openPalette: () => {
                    const opening = !state.paletteOpen;
                    if (opening) {
                        captureOverlayReturnFocus();
                        loadRecentRuns();
                    }
                    state.paletteOpen = opening;
                    state.menuOpen = false;
                    renderGlobalOverlay();
                    if (!opening) {restoreOverlayReturnFocus();}
                },
                toggleMenu: () => {
                    const opening = !state.menuOpen;
                    if (opening) {captureOverlayReturnFocus();}
                    state.menuOpen = opening;
                    state.paletteOpen = false;
                    if (state.menuOpen) {loadModelSettings(true);}
                    renderGlobalOverlay();
                    if (!opening) {restoreOverlayReturnFocus();}
                },
                collapse: () => { collapsePanel(); },
            },
        };
        tabBarView ??= createTabBarView(context);
        if (tabBarView.root.parentElement !== tabHost) {tabHost.replaceChildren(tabBarView.root);}
        tabBarView.update(context);
    };

    const formatReadonlyModelSummary = (model: string, baseUrl: string): string => {
        const parts: string[] = [];
        const trimmedModel = model.trim();
        if (trimmedModel) {parts.push(trimmedModel);}
        const trimmedBase = baseUrl.trim();
        if (trimmedBase) {
            try {
                const parsed = new URL(trimmedBase);
                parts.push(parsed.host || trimmedBase);
            } catch {
                parts.push(trimmedBase);
            }
        }
        return parts.join(' · ');
    };

    const formatModelNotice = (notice: ModelSettingsNotice | null): string => {
        if (!notice) {return '';}
        if (notice.kind === 'saved') {return t('settings.model.saved');}
        return notice.latencyMs > 0
            ? t('settings.model.verifiedSavedLatency', {ms: notice.latencyMs})
            : t('settings.model.verifiedSaved');
    };

    const createSettingsView = (): SettingsView => {
        const menu = el('div', 'rpa-menu');
        menu.dataset.rpaProductMenu = 'true';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-modal', 'true');
        menu.setAttribute('aria-label', t('settings.title'));
        const stickyTop = el('div', 'rpa-settings-sticky-top');
        const heading = el('div', 'rpa-settings-heading');
        const settingsTitle = el('span', 'rpa-settings-title', [t('settings.title')]);
        heading.append(productIcon('settings'), settingsTitle);
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'rpa-symbol-button';
        close.append(productIcon('close'));
        close.setAttribute('aria-label', t('settings.closeAria'));
        close.addEventListener('click', () => {
            state.menuOpen = false;
            apiKeyVisible = false;
            renderGlobalOverlay();
            restoreOverlayReturnFocus();
        });
        heading.append(close);
        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'rpa-settings-search';
        search.dataset.rpaProductField = 'settings-search';
        search.placeholder = t('settings.searchPlaceholder');
        search.setAttribute('aria-label', t('settings.searchAria'));
        search.autocomplete = 'off';
        search.spellcheck = false;
        search.value = state.settingsQuery;
        stickyTop.append(heading, search);
        menu.append(stickyTop);

        const languageSection = el('section', 'rpa-settings-section');
        languageSection.dataset.rpaSettingsSearch = 'language locale i18n interface 语言 中文 简体中文 english';
        const languageTitle = el('h3', 'rpa-settings-section-title', [t('settings.language.title')]);
        const languageRow = el('div', 'rpa-settings-toggle-row');
        const languageCopy = el('div', 'rpa-settings-toggle-copy');
        const languageLabel = el('span', 'rpa-settings-label', [t('settings.language.label')]);
        const languageDescription = el('span', 'rpa-settings-description', [t('settings.language.description')]);
        languageCopy.append(languageLabel, languageDescription);
        const localeSelect = document.createElement('select');
        localeSelect.className = 'rpa-settings-input rpa-settings-locale-select';
        localeSelect.dataset.rpaProductLocale = 'true';
        localeSelect.setAttribute('aria-label', t('settings.language.label'));
        const autoLocaleOption = document.createElement('option');
        autoLocaleOption.value = 'auto';
        autoLocaleOption.textContent = t('settings.language.auto');
        const zhLocaleOption = document.createElement('option');
        zhLocaleOption.value = 'zh-CN';
        zhLocaleOption.textContent = t('settings.language.zhCN');
        const enLocaleOption = document.createElement('option');
        enLocaleOption.value = 'en';
        enLocaleOption.textContent = t('settings.language.en');
        localeSelect.append(autoLocaleOption, zhLocaleOption, enLocaleOption);
        localeSelect.addEventListener('change', () => {
            applyLocalePreference(localeSelect.value as UiLocalePreference, true);
        });
        languageRow.append(languageCopy, localeSelect);
        languageSection.append(languageTitle, languageRow);
        menu.append(languageSection);

        const section = el('section', 'rpa-settings-section');
        section.dataset.rpaSettingsSearch = 'model provider preset model id base url api key credential thinking reasoning connection 模型 预设 密钥 接口 推理 连接';
        const modelTitle = el('h3', 'rpa-settings-section-title', [t('settings.model.title')]);
        const connection = muted('');
        const modelContent = el('div', 'rpa-settings-model-content');
        section.append(modelTitle, connection, modelContent);
        menu.append(section);

        const keybindingsSection = el('section', 'rpa-settings-section');
        keybindingsSection.dataset.rpaSettingsSearch = `keybindings keyboard shortcuts 快捷键 键位 ${WORKBENCH_KEYBINDING_DEFINITIONS.map((definition) => `${definition.label} ${definition.category}`).join(' ')}`;
        const keybindingsTitle = el('h3', 'rpa-settings-section-title', [t('settings.keybindings.title')]);
        keybindingsSection.append(keybindingsTitle);
        const keybindingRows = new Map<string, Readonly<{label: HTMLElement; category: HTMLElement; capture: HTMLButtonElement; reset: HTMLButtonElement}>>();
        for (const definition of WORKBENCH_KEYBINDING_DEFINITIONS) {
            const row = el('div', 'rpa-settings-keybinding-row');
            const copy = el('div', 'rpa-settings-toggle-copy');
            const initialLabel = t(definition.labelKey);
            const labelNode = el('span', 'rpa-settings-label', [initialLabel]);
            const categoryNode = el('span', 'rpa-settings-description', [t(definition.categoryKey)]);
            copy.append(labelNode, categoryNode);
            const capture = document.createElement('button');
            capture.type = 'button';
            capture.className = 'rpa-settings-keybinding';
            capture.dataset.rpaProductKeybinding = definition.id;
            capture.setAttribute('aria-label', t('settings.keybindings.changeAria', {label: initialLabel}));
            capture.addEventListener('click', () => {
                state.keybindingCapture = definition.id;
                state.keybindingError = null;
                renderGlobalOverlay();
                queueMicrotask(() => {
                    if (capture.isConnected) {capture.focus();}
                });
            });
            const reset = document.createElement('button');
            reset.type = 'button';
            reset.className = 'rpa-symbol-button rpa-settings-keybinding-reset';
            reset.dataset.rpaProductAction = `reset-keybinding:${definition.id}`;
            reset.setAttribute('aria-label', t('settings.keybindings.resetAria', {label: initialLabel}));
            reset.setAttribute('title', t('settings.keybindings.resetTitle', {binding: formatKeybinding(definition.defaultBinding)}));
            reset.append(productIcon('restart'));
            reset.addEventListener('click', () => {
                resetKeybinding(definition.id);
                renderAll();
            });
            row.append(copy, capture, reset);
            keybindingsSection.append(row);
            keybindingRows.set(definition.id, Object.freeze({label: labelNode, category: categoryNode, capture, reset}));
        }
        const keybindingError = el('div', 'rpa-settings-error');
        keybindingError.hidden = true;
        keybindingsSection.append(keybindingError);
        menu.append(keybindingsSection);

        const advanced = el('section', 'rpa-settings-section');
        advanced.dataset.rpaSettingsSearch = 'advanced developer mode diagnostics session context cache token tool repair 高级 开发者模式 诊断';
        const advancedTitle = el('h3', 'rpa-settings-section-title', [t('settings.advanced.title')]);
        advanced.append(advancedTitle);
        const developerRow = el('div', 'rpa-settings-toggle-row');
        const developerCopy = el('div', 'rpa-settings-toggle-copy');
        const developerLabel = el('span', 'rpa-settings-label', [t('settings.advanced.developerMode')]);
        const developerDescription = el('span', 'rpa-settings-description', [t('settings.advanced.developerDescription')]);
        developerCopy.append(developerLabel, developerDescription);
        const developerToggle = document.createElement('button');
        developerToggle.type = 'button';
        developerToggle.className = 'rpa-settings-toggle';
        developerToggle.setAttribute('role', 'switch');
        developerToggle.setAttribute('aria-label', t('settings.advanced.developerMode'));
        developerToggle.append(el('span', 'rpa-settings-toggle-thumb'));
        developerToggle.addEventListener('click', () => {
            state.ui.devEnabled = !state.ui.devEnabled;
            state.ui.devConfirm = false;
            renderAll();
        });
        developerRow.append(developerCopy, developerToggle);
        advanced.append(developerRow);
        menu.append(advanced);
        const noResults = el('div', 'rpa-settings-empty', [t('settings.noResults')]);
        noResults.hidden = true;
        menu.append(noResults);

        const PRESET_LABEL_KEYS: Readonly<Record<ModelPresetId, MessageKey>> = Object.freeze({
            deepseek: 'settings.model.preset.deepseek',
            openai: 'settings.model.preset.openai',
            openrouter: 'settings.model.preset.openrouter',
            siliconflow: 'settings.model.preset.siliconflow',
            dashscope: 'settings.model.preset.dashscope',
            ollama: 'settings.model.preset.ollama',
            custom: 'settings.model.preset.custom',
        });
        const THINKING_LABEL_KEYS: Readonly<Record<ModelThinkingLevel, MessageKey>> = Object.freeze({
            off: 'settings.model.thinking.off',
            minimal: 'settings.model.thinking.minimal',
            low: 'settings.model.thinking.low',
            medium: 'settings.model.thinking.medium',
            high: 'settings.model.thinking.high',
            xhigh: 'settings.model.thinking.xhigh',
            max: 'settings.model.thinking.max',
        });

        type ModelVariant = 'unavailable' | 'loading' | 'readonly' | 'trusted';
        let modelVariant: ModelVariant | null = null;
        let modelStatusMessageNode: HTMLElement | null = null;
        let readonlySecurityNote: HTMLElement | null = null;
        let readonlyModelSummary: HTMLElement | null = null;
        let openModelSettingsBtn: HTMLButtonElement | null = null;
        let onboardingBanner: HTMLElement | null = null;
        let introHintNode: HTMLElement | null = null;
        let presetLabelNode: HTMLElement | null = null;
        let presetSelect: HTMLSelectElement | null = null;
        let presetHint: HTMLElement | null = null;
        let modelLabelNode: HTMLElement | null = null;
        let modelInput: HTMLInputElement | null = null;
        let baseUrlLabelNode: HTMLElement | null = null;
        let baseUrlInput: HTMLInputElement | null = null;
        let credentialLabelNode: HTMLElement | null = null;
        let credentialInput: HTMLInputElement | null = null;
        let credentialVisibilityToggle: HTMLButtonElement | null = null;
        let advancedSummaryNode: HTMLElement | null = null;
        let thinkingLabelNode: HTMLElement | null = null;
        let thinkingSelect: HTMLSelectElement | null = null;
        let credentialState: HTMLElement | null = null;
        let testAndSaveButton: HTMLButtonElement | null = null;
        let applyButton: HTMLButtonElement | null = null;
        let modelNotice: HTMLElement | null = null;
        let modelNoticeText: HTMLElement | null = null;
        let startChattingButton: HTMLButtonElement | null = null;
        let modelError: HTMLElement | null = null;

        const inputIsActive = (input: HTMLElement): boolean => {
            return (input.getRootNode() as Document | ShadowRoot).activeElement === input;
        };

        const syncApiKeyVisibility = (): void => {
            if (!credentialInput || !credentialVisibilityToggle) {return;}
            credentialInput.type = apiKeyVisible ? 'text' : 'password';
            const toggleLabel = apiKeyVisible ? t('settings.model.hideApiKey') : t('settings.model.showApiKey');
            credentialVisibilityToggle.replaceChildren(productIcon(apiKeyVisible ? 'eye-off' : 'eye'));
            credentialVisibilityToggle.setAttribute('aria-label', toggleLabel);
            credentialVisibilityToggle.setAttribute('title', toggleLabel);
            credentialVisibilityToggle.setAttribute('aria-pressed', apiKeyVisible ? 'true' : 'false');
        };

        const syncModelActionButtons = (): void => {
            const busy = state.modelSettings.saving || state.modelSettings.testing;
            const incomplete = !state.modelSettings.model.trim() || !state.modelSettings.baseUrl.trim();
            if (applyButton) {
                applyButton.disabled = busy || incomplete;
                applyButton.textContent = state.modelSettings.saving ? t('common.saving') : t('common.save');
                applyButton.setAttribute('aria-label', t('settings.model.applyAria'));
                applyButton.setAttribute('title', t('settings.model.saveWithoutTestingTitle'));
            }
            if (testAndSaveButton) {
                testAndSaveButton.disabled = busy || incomplete;
                testAndSaveButton.textContent = state.modelSettings.testing
                    ? t('settings.model.testing')
                    : state.modelSettings.saving
                        ? t('common.saving')
                        : t('settings.model.testAndSave');
                testAndSaveButton.setAttribute('aria-label', t('settings.model.testAndSaveAria'));
            }
        };

        const field = (
            label: string,
            kind: 'text' | 'password',
            placeholder: string,
            onInput: (value: string) => void,
            options?: Readonly<{mono?: boolean; passwordToggle?: boolean}>,
        ): Readonly<{wrap: HTMLElement; labelNode: HTMLElement; input: HTMLInputElement; visibilityToggle?: HTMLButtonElement}> => {
            const wrap = el('label', 'rpa-settings-field');
            const labelNode = el('span', 'rpa-settings-label', [label]);
            wrap.append(labelNode);
            const input = document.createElement('input');
            input.type = kind;
            input.className = options?.mono === true ? 'rpa-settings-input rpa-settings-input--mono' : 'rpa-settings-input';
            input.placeholder = placeholder;
            input.autocomplete = kind === 'password' ? 'new-password' : 'off';
            input.spellcheck = false;
            input.addEventListener('input', () => {
                onInput(input.value);
                modelSettingsInputGeneration += 1;
                if (kind === 'password') {trustedCredentialGeneration += 1;}
                state.modelSettings.dirty = true;
                state.modelSettings.notice = null;
                syncModelActionButtons();
            });
            if (kind === 'password' && options?.passwordToggle === true) {
                const passwordWrap = el('div', 'rpa-settings-password-wrap');
                const toggle = document.createElement('button');
                toggle.type = 'button';
                toggle.className = 'rpa-symbol-button rpa-settings-password-toggle';
                toggle.dataset.rpaProductAction = 'toggle-api-key-visibility';
                toggle.setAttribute('aria-label', t('settings.model.showApiKey'));
                toggle.setAttribute('title', t('settings.model.showApiKey'));
                toggle.setAttribute('aria-pressed', 'false');
                toggle.append(productIcon('eye'));
                toggle.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    apiKeyVisible = !apiKeyVisible;
                    syncApiKeyVisibility();
                });
                passwordWrap.append(input, toggle);
                wrap.append(passwordWrap);
                return Object.freeze({wrap, labelNode, input, visibilityToggle: toggle});
            }
            wrap.append(input);
            return Object.freeze({wrap, labelNode, input});
        };

        const buildModelVariant = (variant: ModelVariant): void => {
            modelVariant = variant;
            modelStatusMessageNode = null;
            readonlySecurityNote = null;
            readonlyModelSummary = null;
            openModelSettingsBtn = null;
            onboardingBanner = null;
            introHintNode = null;
            presetLabelNode = null;
            presetSelect = null;
            presetHint = null;
            modelLabelNode = null;
            modelInput = null;
            baseUrlLabelNode = null;
            baseUrlInput = null;
            credentialLabelNode = null;
            credentialInput = null;
            credentialVisibilityToggle = null;
            advancedSummaryNode = null;
            thinkingLabelNode = null;
            thinkingSelect = null;
            credentialState = null;
            testAndSaveButton = null;
            applyButton = null;
            modelNotice = null;
            modelNoticeText = null;
            startChattingButton = null;
            modelError = null;
            modelContent.replaceChildren();
            if (variant === 'unavailable') {
                modelStatusMessageNode = muted(t('settings.model.unavailable'));
                modelContent.append(modelStatusMessageNode);
                return;
            }
            if (variant === 'loading') {
                modelStatusMessageNode = muted(t('settings.model.loading'));
                modelContent.append(modelStatusMessageNode);
                return;
            }
            if (variant === 'readonly') {
                readonlySecurityNote = el('p', 'rpa-settings-hint', [t('settings.model.readonlyHint')]);
                readonlyModelSummary = el('div', 'rpa-settings-readonly-summary');
                readonlyModelSummary.dataset.rpaSettingsReadonlySummary = 'true';
                readonlyModelSummary.hidden = true;
                const footer = el('div', 'rpa-settings-inline-state');
                credentialState = el('span', 'rpa-settings-credential-state');
                openModelSettingsBtn = button(t('settings.model.openModelSettings'), () => {
                    state.menuOpen = false;
                    renderGlobalOverlay();
                    restoreOverlayReturnFocus();
                    commands.openModelSettings();
                }, 'ghost', {dataAction: 'open-model-settings'});
                footer.append(credentialState, openModelSettingsBtn);
                modelContent.append(readonlySecurityNote, readonlyModelSummary, footer);
                return;
            }

            onboardingBanner = el('div', 'rpa-settings-onboarding-banner', [t('settings.model.firstStartBanner')]);
            onboardingBanner.dataset.rpaSettingsOnboarding = 'true';
            onboardingBanner.hidden = true;
            introHintNode = el('p', 'rpa-settings-hint', [t('settings.model.trustedHint')]);
            const presetRow = el('div', 'rpa-settings-preset-row');
            presetLabelNode = el('span', 'rpa-settings-label', [t('settings.model.presetLabel')]);
            presetRow.append(presetLabelNode);
            const preset = document.createElement('select');
            preset.className = 'rpa-settings-input';
            preset.dataset.rpaProductModelPreset = 'true';
            preset.setAttribute('aria-label', t('settings.model.presetLabel'));
            for (const entry of MODEL_PRESETS) {
                const option = document.createElement('option');
                option.value = entry.id;
                option.textContent = t(PRESET_LABEL_KEYS[entry.id]);
                preset.append(option);
            }
            preset.addEventListener('change', () => {
                const chosen = findModelPreset(preset.value as ModelPresetId);
                state.modelSettings.presetId = chosen.id;
                if (chosen.id !== 'custom') {
                    state.modelSettings.baseUrl = chosen.baseUrl;
                    state.modelSettings.model = chosen.defaultModel;
                    if (modelInput) {modelInput.value = chosen.defaultModel;}
                    if (baseUrlInput) {baseUrlInput.value = chosen.baseUrl;}
                }
                modelSettingsInputGeneration += 1;
                state.modelSettings.dirty = true;
                state.modelSettings.notice = null;
                state.modelSettings.error = null;
                if (presetHint) {
                    const helperText = chosen.id === 'ollama' ? t('settings.model.preset.ollamaHelper') : '';
                    presetHint.textContent = helperText;
                    presetHint.hidden = helperText.length === 0;
                }
                if (credentialInput && !state.modelSettings.credentialConfigured) {
                    credentialInput.placeholder = chosen.apiKeyPlaceholder;
                }
                syncModelActionButtons();
                renderGlobalOverlay();
                if (chosen.id !== 'custom' && chosen.id !== 'ollama' && credentialInput?.value.length === 0) {
                    const targetInput = credentialInput;
                    queueMicrotask(() => {
                        if (targetInput.isConnected && targetInput.value.length === 0) {
                            targetInput.focus({preventScroll: true});
                        }
                    });
                }
            });
            presetRow.append(preset);
            presetHint = el('p', 'rpa-settings-hint');
            presetHint.hidden = true;

            const modelField = field(t('settings.model.modelId'), 'text', t('settings.model.modelIdPlaceholder'), (value) => {
                state.modelSettings.model = value;
            }, {mono: true});
            const baseField = field(t('settings.model.baseUrl'), 'text', t('settings.model.baseUrlPlaceholder'), (value) => {
                state.modelSettings.baseUrl = value;
                state.modelSettings.presetId = detectModelPresetId(value);
                if (presetSelect) {presetSelect.value = state.modelSettings.presetId;}
            }, {mono: true});
            const credentialField = field(t('settings.model.apiKey'), 'password', 'sk-...', (value) => {
                trustedCredentialDraft = value;
            }, {mono: true, passwordToggle: true});

            const advancedDetails = document.createElement('details');
            advancedDetails.className = 'rpa-settings-advanced';
            const advancedSummary = document.createElement('summary');
            advancedSummary.textContent = t('settings.model.advanced');
            const advancedBody = el('div', 'rpa-settings-advanced-body');
            const thinkingWrap = el('label', 'rpa-settings-field');
            thinkingLabelNode = el('span', 'rpa-settings-label', [t('settings.model.thinking')]);
            thinkingWrap.append(thinkingLabelNode);
            const select = document.createElement('select');
            select.className = 'rpa-settings-input';
            select.dataset.rpaProductModelThinking = 'true';
            for (const level of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
                const option = document.createElement('option');
                option.value = level;
                option.textContent = t(THINKING_LABEL_KEYS[level]);
                select.append(option);
            }
            select.addEventListener('change', () => {
                state.modelSettings.thinkingLevel = select.value as ModelThinkingLevel;
                modelSettingsInputGeneration += 1;
                state.modelSettings.dirty = true;
            });
            thinkingWrap.append(select);
            advancedBody.append(thinkingWrap);
            advancedDetails.append(advancedSummary, advancedBody);

            const footer = el('div', 'rpa-settings-inline-state');
            credentialState = el('span', 'rpa-settings-credential-state');
            const actions = el('div', 'rpa-settings-actions');
            const hasTestCapability = Boolean(opts.modelSettings?.test);
            if (hasTestCapability) {
                const testBtn = document.createElement('button');
                testBtn.type = 'button';
                testBtn.className = 'rpa-settings-btn rpa-settings-btn--primary';
                testBtn.textContent = t('settings.model.testAndSave');
                testBtn.dataset.rpaProductAction = 'test-and-save-model-settings';
                testBtn.setAttribute('aria-label', t('settings.model.testAndSaveAria'));
                testBtn.addEventListener('click', testAndSaveModelSettings);
                actions.append(testBtn);
                testAndSaveButton = testBtn;
            }
            const apply = document.createElement('button');
            apply.type = 'button';
            apply.className = hasTestCapability ? 'rpa-settings-btn' : 'rpa-settings-btn rpa-settings-btn--primary';
            apply.textContent = t('common.save');
            apply.dataset.rpaProductAction = 'apply-model-settings';
            apply.setAttribute('aria-label', t('settings.model.applyAria'));
            apply.setAttribute('title', t('settings.model.saveWithoutTestingTitle'));
            apply.addEventListener('click', saveModelSettings);
            actions.append(apply);
            footer.append(credentialState, actions);
            modelNotice = el('div', 'rpa-settings-notice');
            modelNoticeText = el('span', 'rpa-settings-notice-text');
            startChattingButton = document.createElement('button');
            startChattingButton.type = 'button';
            startChattingButton.className = 'rpa-settings-notice-action';
            startChattingButton.dataset.rpaProductAction = 'start-chatting-from-settings';
            startChattingButton.textContent = t('settings.model.startChatting');
            startChattingButton.hidden = true;
            startChattingButton.addEventListener('click', () => {
                state.menuOpen = false;
                apiKeyVisible = false;
                state.overlayReturnFocus = null;
                activateDocument(CHAT_DOCUMENT_ID);
                renderGlobalOverlay();
                queueMicrotask(() => {focusComposer();});
            });
            modelNotice.append(modelNoticeText, startChattingButton);
            modelNotice.hidden = true;
            modelError = el('div', 'rpa-settings-error');
            modelError.hidden = true;
            modelContent.append(
                onboardingBanner,
                introHintNode,
                presetRow,
                presetHint,
                modelField.wrap,
                baseField.wrap,
                credentialField.wrap,
                advancedDetails,
                footer,
                modelNotice,
                modelError,
            );
            presetSelect = preset;
            modelLabelNode = modelField.labelNode;
            modelInput = modelField.input;
            baseUrlLabelNode = baseField.labelNode;
            baseUrlInput = baseField.input;
            credentialLabelNode = credentialField.labelNode;
            credentialInput = credentialField.input;
            credentialVisibilityToggle = credentialField.visibilityToggle ?? null;
            advancedSummaryNode = advancedSummary;
            thinkingSelect = select;
            applyButton = apply;
        };

        const applySettingsFilter = (): void => {
            const query = state.settingsQuery.trim().toLocaleLowerCase();
            let visible = 0;
            for (const candidate of [languageSection, section, keybindingsSection, advanced]) {
                const haystack = `${candidate.dataset.rpaSettingsSearch ?? ''} ${candidate.textContent}`.toLocaleLowerCase();
                const matches = query.length === 0 || haystack.includes(query);
                candidate.hidden = !matches;
                if (matches) {visible += 1;}
            }
            noResults.hidden = visible > 0;
        };
        search.addEventListener('input', () => {
            state.settingsQuery = search.value;
            applySettingsFilter();
        });

        const update = (): void => {
            menu.setAttribute('aria-label', t('settings.title'));
            settingsTitle.textContent = t('settings.title');
            close.setAttribute('aria-label', t('settings.closeAria'));
            search.placeholder = t('settings.searchPlaceholder');
            search.setAttribute('aria-label', t('settings.searchAria'));

            languageTitle.textContent = t('settings.language.title');
            languageLabel.textContent = t('settings.language.label');
            languageDescription.textContent = t('settings.language.description');
            localeSelect.setAttribute('aria-label', t('settings.language.label'));
            autoLocaleOption.textContent = t('settings.language.auto');
            zhLocaleOption.textContent = t('settings.language.zhCN');
            enLocaleOption.textContent = t('settings.language.en');
            if (!inputIsActive(localeSelect)) {localeSelect.value = getLocalePreference();}

            modelTitle.textContent = t('settings.model.title');
            connection.textContent = t('settings.model.connection', {
                state: state.view.connection === 'connected' ? t('common.connected') : t('common.disconnected'),
            });
            const variant: ModelVariant = !opts.modelSettings
                ? 'unavailable'
                : !state.modelSettings.loaded
                    ? 'loading'
                    : opts.modelSettings.save ? 'trusted' : 'readonly';
            if (variant !== modelVariant) {buildModelVariant(variant);}

            const credentialText = state.modelSettings.credentialHealth === 'missing'
                ? (variant === 'trusted' ? t('settings.model.credential.required') : t('settings.model.credential.missing'))
                : state.modelSettings.credentialHealth === 'rejected'
                    ? t('settings.model.credential.rejected')
                    : state.modelSettings.credentialHealth === 'accepted'
                        ? t('settings.model.credential.accepted')
                        : (variant === 'trusted' ? t('settings.model.credential.storedUnknown') : t('settings.model.credential.configuredUnknown'));
            const invocationText = state.modelSettings.invocationHealth === 'healthy'
                ? t('settings.model.invocation.healthy')
                : state.modelSettings.invocationHealth === 'unknown'
                    ? t('settings.model.invocation.unknown')
                    : state.modelSettings.lastFailureKind === 'transport'
                        ? t('settings.model.invocation.unreachable')
                        : state.modelSettings.lastFailureKind === 'authentication'
                            ? t('settings.model.invocation.authRejected')
                            : t('settings.model.invocation.failed');
            const healthSummaryText = state.modelSettings.credentialHealth === 'missing'
                && state.modelSettings.invocationHealth === 'unknown'
                ? credentialText
                : `${credentialText} · ${invocationText}`;

            if (variant === 'unavailable' && modelStatusMessageNode) {
                modelStatusMessageNode.textContent = t('settings.model.unavailable');
            } else if (variant === 'loading' && modelStatusMessageNode) {
                modelStatusMessageNode.textContent = t('settings.model.loading');
            } else if (variant === 'readonly' && credentialState) {
                if (readonlySecurityNote) {readonlySecurityNote.textContent = t('settings.model.readonlyHint');}
                if (readonlyModelSummary) {
                    const summary = state.modelSettings.configured
                        ? formatReadonlyModelSummary(state.modelSettings.model, state.modelSettings.baseUrl)
                        : '';
                    readonlyModelSummary.textContent = summary ? t('settings.model.readonlyCurrent', {summary}) : '';
                    readonlyModelSummary.hidden = summary.length === 0;
                }
                if (openModelSettingsBtn) {openModelSettingsBtn.textContent = t('settings.model.openModelSettings');}
                credentialState.textContent = healthSummaryText;
            } else if (variant === 'trusted' && modelInput && baseUrlInput && thinkingSelect && credentialInput && credentialState && applyButton && modelNotice && modelNoticeText && startChattingButton && modelError) {
                if (onboardingBanner) {
                    onboardingBanner.textContent = t('settings.model.firstStartBanner');
                    onboardingBanner.hidden = !state.modelSettings.firstStartOnboarding || state.modelSettings.configured;
                }
                if (introHintNode) {introHintNode.textContent = t('settings.model.trustedHint');}
                if (presetLabelNode) {presetLabelNode.textContent = t('settings.model.presetLabel');}
                if (presetSelect) {
                    presetSelect.setAttribute('aria-label', t('settings.model.presetLabel'));
                    for (const option of Array.from(presetSelect.options)) {
                        const key = PRESET_LABEL_KEYS[option.value as ModelPresetId] as MessageKey | undefined;
                        if (key) {option.textContent = t(key);}
                    }
                }
                if (modelLabelNode) {modelLabelNode.textContent = t('settings.model.modelId');}
                modelInput.placeholder = t('settings.model.modelIdPlaceholder');
                if (baseUrlLabelNode) {baseUrlLabelNode.textContent = t('settings.model.baseUrl');}
                baseUrlInput.placeholder = t('settings.model.baseUrlPlaceholder');
                if (credentialLabelNode) {credentialLabelNode.textContent = t('settings.model.apiKey');}
                syncApiKeyVisibility();
                if (advancedSummaryNode) {advancedSummaryNode.textContent = t('settings.model.advanced');}
                if (thinkingLabelNode) {thinkingLabelNode.textContent = t('settings.model.thinking');}
                for (const option of Array.from(thinkingSelect.options)) {
                    const key = THINKING_LABEL_KEYS[option.value as ModelThinkingLevel] as MessageKey | undefined;
                    if (key) {option.textContent = t(key);}
                }
                const activePreset = findModelPreset(state.modelSettings.presetId);
                if (!state.modelSettings.dirty) {
                    if (presetSelect && !inputIsActive(presetSelect)) {presetSelect.value = state.modelSettings.presetId;}
                    if (!inputIsActive(modelInput)) {modelInput.value = state.modelSettings.model;}
                    if (!inputIsActive(baseUrlInput)) {baseUrlInput.value = state.modelSettings.baseUrl;}
                    thinkingSelect.value = state.modelSettings.thinkingLevel;
                    if (!inputIsActive(credentialInput)) {credentialInput.value = trustedCredentialDraft;}
                }
                credentialInput.placeholder = state.modelSettings.credentialConfigured
                    ? t('settings.model.apiKeyKeepPlaceholder')
                    : activePreset.apiKeyPlaceholder;
                if (presetHint) {
                    const helperText = activePreset.id === 'ollama' ? t('settings.model.preset.ollamaHelper') : '';
                    presetHint.textContent = helperText;
                    presetHint.hidden = helperText.length === 0;
                }
                credentialState.textContent = healthSummaryText;
                syncModelActionButtons();
                const noticeText = formatModelNotice(state.modelSettings.notice);
                modelNoticeText.textContent = noticeText;
                startChattingButton.textContent = t('settings.model.startChatting');
                startChattingButton.hidden = state.modelSettings.notice === null || !state.modelSettings.configured;
                modelNotice.hidden = state.modelSettings.notice === null;
                modelError.textContent = state.modelSettings.error ? uiText(state.modelSettings.error) : '';
                modelError.hidden = state.modelSettings.error === null;
            }

            keybindingsTitle.textContent = t('settings.keybindings.title');
            const resolvedBindings = currentKeybindings();
            for (const definition of WORKBENCH_KEYBINDING_DEFINITIONS) {
                const row = keybindingRows.get(definition.id);
                if (!row) {continue;}
                const localizedLabel = t(definition.labelKey);
                row.label.textContent = localizedLabel;
                row.category.textContent = t(definition.categoryKey);
                const capturing = state.keybindingCapture === definition.id;
                row.capture.classList.toggle('rpa-settings-keybinding--capture', capturing);
                const displayBinding = formatKeybinding(resolvedBindings[definition.id]);
                row.capture.textContent = capturing ? t('settings.keybindings.pressKeys') : displayBinding;
                row.capture.title = capturing ? t('settings.keybindings.pressKeysTitle') : displayBinding;
                row.capture.setAttribute('aria-label', t('settings.keybindings.changeAria', {label: localizedLabel}));
                row.reset.disabled = keybindings.overrides()[definition.id] === undefined;
                row.reset.setAttribute('aria-label', t('settings.keybindings.resetAria', {label: localizedLabel}));
                row.reset.setAttribute('title', t('settings.keybindings.resetTitle', {binding: formatKeybinding(definition.defaultBinding)}));
            }
            keybindingError.textContent = state.keybindingError ?? '';
            keybindingError.hidden = state.keybindingError === null;

            advancedTitle.textContent = t('settings.advanced.title');
            developerLabel.textContent = t('settings.advanced.developerMode');
            developerDescription.textContent = t('settings.advanced.developerDescription');
            developerToggle.setAttribute('aria-label', t('settings.advanced.developerMode'));
            developerToggle.classList.toggle('rpa-settings-toggle--on', state.ui.devEnabled);
            developerToggle.dataset.rpaProductAction = state.ui.devEnabled ? 'disable-dev' : 'enable-dev';
            developerToggle.setAttribute('aria-checked', state.ui.devEnabled ? 'true' : 'false');
            noResults.textContent = t('settings.noResults');

            if (!inputIsActive(search) && search.value !== state.settingsQuery) {search.value = state.settingsQuery;}
            applySettingsFilter();
        };

        const focus = (): void => {
            const focusModel = focusModelOnSettingsOpen;
            focusModelOnSettingsOpen = false;
            queueMicrotask(() => {
                if (!menu.isConnected) {return;}
                if (focusModel) {
                    if (typeof section.scrollIntoView === 'function') {
                        section.scrollIntoView({block: 'nearest'});
                    }
                    const presetAlreadyFilled = Boolean(state.modelSettings.model.trim() && state.modelSettings.baseUrl.trim());
                    if (presetAlreadyFilled && credentialInput?.isConnected) {
                        credentialInput.focus({preventScroll: true});
                        return;
                    }
                    if (presetSelect?.isConnected) {
                        presetSelect.focus({preventScroll: true});
                        return;
                    }
                }
                search.focus({preventScroll: true});
                search.setSelectionRange(search.value.length, search.value.length);
            });
        };
        update();
        return Object.freeze({root: menu, update, focus, destroy: () => {menu.remove();}});
    };

    const renderMenu = (): HTMLElement => {
        settingsView ??= createSettingsView();
        settingsView.update();
        return settingsView.root;
    };

    const renderResourceClosePrompt = (): HTMLElement | null => {
        const id = state.resourceClosePrompt;
        if (!id) {return null;}
        const tab = findDocument(state.documents, id);
        const resourceState = state.resourceDocuments.get(id);
        if (tab?.kind !== 'resource' || resourceState?.status !== 'ready') {return null;}
        const dialog = el('div', 'rpa-unsaved-dialog');
        dialog.dataset.rpaProductUnsavedDialog = id;
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-label', 'Unsaved changes');
        const heading = el('div', 'rpa-unsaved-heading');
        heading.append(
            productIcon('script'),
            el('div', 'rpa-unsaved-copy', [
                el('div', 'rpa-unsaved-title', [`Save changes to ${tab.title}?`]),
                el('div', 'rpa-unsaved-description', ["Your changes will be lost if you don't save them."]),
            ]),
        );
        dialog.append(heading);
        if (resourceState.error) {
            dialog.append(el('div', 'rpa-unsaved-error', [resourceState.error]));
        }
        const actions = el('div', 'rpa-unsaved-actions');
        const save = button('Save', () => {
            const current = state.resourceDocuments.get(id);
            if (current?.status !== 'ready') {return;}
            const source = current.document.draftSource ?? '';
            void saveResourceDraft(id, source).then((document) => {
                if (!document || document.dirty || document.diagnostics.length > 0 || document.saveConflict) {
                    renderGlobalOverlay();
                    return;
                }
                closeResourceTab(id, false);
            });
        }, 'primary', {dataAction: 'save-close-resource'});
        const discard = button("Don't Save", () => {
            closeResourceTab(id, true);
        }, 'ghost', {dataAction: 'discard-close-resource'});
        const cancel = button('Cancel', () => {
            closeOthersQueue = null;
            state.resourceClosePrompt = null;
            renderGlobalOverlay();
        }, 'ghost', {dataAction: 'cancel-close-resource'});
        actions.append(save, discard, cancel);
        dialog.append(actions);
        return dialog;
    };

    const overlayFocusableElements = (surface: HTMLElement): HTMLElement[] =>
        Array.from(surface.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )).filter((node) => !node.hidden && node.closest('[hidden]') === null);

    const trapGlobalOverlayFocus = (event: KeyboardEvent, backdrop: HTMLElement): void => {
        if (event.key !== 'Tab') {return;}
        const surface = backdrop.firstElementChild;
        if (!(surface instanceof HTMLElement)) {return;}
        const focusable = overlayFocusableElements(surface);
        if (focusable.length === 0) {return;}
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = shadow.activeElement;
        if (!(active instanceof HTMLElement) || !surface.contains(active)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus({preventScroll: true});
            return;
        }
        if (event.shiftKey && active === first) {
            event.preventDefault();
            last.focus({preventScroll: true});
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus({preventScroll: true});
        }
    };

    const executeActiveEditorCommand = (command: SourceEditorCommand): void => {
        const active = findDocument(state.documents, state.documents.activeId);
        if (active?.kind !== 'script' && active?.kind !== 'resource') {return;}
        const documentId = active.id;
        state.paletteOpen = false;
        renderGlobalOverlay();
        queueMicrotask(() => {
            const view = documentViews.get(documentId);
            if (view?.kind !== 'script' && view?.kind !== 'resource') {return;}
            view.executeEditorCommand(command);
        });
    };

    const renderGlobalOverlay = (): void => {
        if (!state.menuOpen) {
            state.keybindingCapture = null;
            state.keybindingError = null;
            apiKeyVisible = false;
        }
        if (!state.paletteOpen && !state.menuOpen && !state.resourceClosePrompt) {
            globalOverlayHost.replaceChildren();
            return;
        }
        let backdrop = globalOverlayHost.querySelector<HTMLElement>(':scope > .rpa-global-overlay-backdrop');
        if (!backdrop) {
            backdrop = el('div', 'rpa-global-overlay-backdrop');
            backdrop.dataset.rpaProductOverlayBackdrop = 'true';
            const overlayBackdrop = backdrop;
            backdrop.addEventListener('keydown', (event) => {trapGlobalOverlayFocus(event, overlayBackdrop);});
            backdrop.addEventListener('mousedown', (event) => {
                if (event.target !== backdrop) {return;}
                if (state.resourceClosePrompt) {return;}
                state.paletteOpen = false;
                state.menuOpen = false;
                renderGlobalOverlay();
                restoreOverlayReturnFocus();
            });
            globalOverlayHost.replaceChildren(backdrop);
        }
        if (state.resourceClosePrompt) {
            const dialog = renderResourceClosePrompt();
            if (dialog) {
                backdrop.replaceChildren(dialog);
                queueMicrotask(() => {
                    const primary = dialog.querySelector('[data-rpa-product-action="save-close-resource"]');
                    if (primary instanceof HTMLElement && globalOverlayHost.isConnected) {primary.focus();}
                });
            }
        } else if (state.paletteOpen) {
            const wasVisible = paletteView?.root.isConnected === true;
            const activeDocument = findDocument(state.documents, state.documents.activeId);
            const hasLanguageEditor = activeDocument?.kind === 'script'
                || (activeDocument?.kind === 'resource'
                    && (activeDocument.resourceKind === 'procedure' || activeDocument.resourceKind === 'recovery'));
            const context: PaletteContext = {
                view: state.view,
                ui: state.ui,
                chats: (state.workbenchSnapshot?.chats ?? []).map((chat) => ({
                    chatId: chat.chatId,
                    title: chatTitle(chat.chatId, chat.title),
                    updatedAt: chat.updatedAt,
                    active: chat.chatId === chatController.selectedChatId(),
                })),
                runs: workbenchDocuments
                    ? state.recentRuns.map((run) => ({
                        runId: run.runId,
                        title: run.automation.name ?? run.automation.id,
                        endedAt: run.endedAt ?? run.startedAt,
                        status: run.status,
                    }))
                    : state.view.history.map((entry) => ({
                        runId: entry.taskId,
                        title: entry.title,
                        endedAt: entry.endedAt,
                    })),
                ...(workbenchDocuments ? {
                    runHistory: {
                        hasMore: state.recentRunNextCursor !== null,
                        loading: state.recentRunHistoryLoading,
                        error: state.recentRunHistoryError,
                    },
                } : {}),
                rerender: renderGlobalOverlay,
                now,
                actions: {
                    openChat: (chatId) => { workbenchActions.switchChat(chatId); },
                    openAutomation: (name) => { workbenchActions.openAutomation(name); },
                    openResource: (kind, name) => { workbenchActions.openResource(kind, name); },
                    openRecentRun: (taskId) => { workbenchActions.openRecentRun(taskId); },
                    ...(workbenchDocuments ? {loadMoreRuns: () => {loadMoreRecentRuns();}} : {}),
                    openTeach: () => { commands.openTeach(); },
                    openAnnotate: () => { commands.openAnnotate(); },
                    openSettings: () => {
                        state.paletteOpen = false;
                        state.menuOpen = true;
                        loadModelSettings(true);
                        renderGlobalOverlay();
                    },
                    ...(commands.openExcelBatch ? {
                        openExcelBatch: () => {
                            state.paletteOpen = false;
                            collapsePanel();
                            commands.openExcelBatch?.();
                        },
                    } : {}),
                    newDraft: programDocuments.available
                        ? () => {
                              state.paletteOpen = false;
                              workbenchActions.createDraft();
                          }
                        : undefined,
                    ...(hasLanguageEditor ? {
                        goToDefinition: () => {executeActiveEditorCommand('goToDefinition');},
                        findReferences: () => {executeActiveEditorCommand('findReferences');},
                        renameSymbol: () => {executeActiveEditorCommand('renameSymbol');},
                        expandSelection: () => {executeActiveEditorCommand('expandSelection');},
                    } : {}),
                    close: () => {
                        state.paletteOpen = false;
                        renderGlobalOverlay();
                    },
                },
            };
            paletteView ??= createPaletteView(context);
            paletteView.update(context);
            if (backdrop.firstElementChild !== paletteView.root) {backdrop.replaceChildren(paletteView.root);}
            if (!wasVisible) {paletteView.focus();}
        } else if (state.menuOpen) {
            const wasVisible = settingsView?.root.isConnected === true;
            const menu = renderMenu();
            if (backdrop.firstElementChild !== menu) {backdrop.replaceChildren(menu);}
            if (!wasVisible) {settingsView?.focus();}
        }
    };

    const renderDeveloperDocument = (surfaceRoot: HTMLElement): void => {
        surfaceRoot.dataset.rpaProductDocument = 'developer';
        const dev = el('div', 'rpa-dev-surface');
        dev.append(
            sectionTitle('Developer mode'),
            muted(uiText('Provider, model, execution mode, session ids, raw reports and internal actions live here.')),
        );
        surfaceRoot.append(dev);
        const active = findDocument(state.documents, state.documents.activeId);
        const run = active?.kind === 'run' && active.source === 'service' && active.runId !== undefined
            ? state.serviceRuns.get(active.runId)
            : undefined;
        opts.renderDeveloperSurface?.(
            surfaceRoot,
            run ? {kind: 'service_run', run} : {kind: 'none'},
        );
    };

    const documentContext = (): DocumentContext => ({
        view: state.view,
        commands,
        ui: state.ui,
        now,
        rerender: renderAll,
        trustedInteractionSurface: opts.trustedInteractionSurface === true,
        documents: state.documents,
        script: state.script,
        scriptDocumentEpoch: scriptController.documentEpoch(),
        keybindings: currentKeybindings(),
        scriptDebug: (() => {
            const scriptName = state.script?.automationName ?? 'Untitled draft';
            const breakpointKey = state.script?.automationName ? `automation:${state.script.automationName}` : 'draft';
            const breakpoints = state.scriptBreakpoints.get(breakpointKey) ?? new Map<number, ScriptBreakpointState>();
            const breakpointLines = [...breakpoints.keys()].sort((a, b) => a - b);
            const disabledBreakpointLines = [...breakpoints.entries()]
                .filter(([, breakpoint]) => !breakpoint.enabled)
                .map(([line]) => line)
                .sort((a, b) => a - b);
            const conditionalBreakpoints = [...breakpoints.entries()]
                .flatMap(([line, breakpoint]) => breakpoint.condition ? [{line, condition: breakpoint.condition}] : [])
                .sort((a, b) => a.line - b.line);
            let currentLine: number | undefined;
            for (const id of [...state.documents.mru].reverse()) {
                const document = findDocument(state.documents, id);
                if (document?.kind !== 'run' || document.source !== 'service' || document.runId === undefined) {continue;}
                const run = state.serviceRuns.get(document.runId);
                if (!run || isWorkbenchRunTerminal(run.status)) {continue;}
                if ((run.automation.name ?? run.automation.id) !== scriptName) {continue;}
                currentLine = run.sourceLocation?.line ?? run.currentNode?.source?.line;
                if (currentLine !== undefined) {break;}
            }
            return {
                ...(currentLine === undefined ? {} : {currentLine}),
                breakpointLines,
                disabledBreakpointLines,
                conditionalBreakpoints,
            };
        })(),
        scriptBuild: state.buildReview === null ? null : {
            ...state.buildReview,
            undoable: state.script?.source === state.buildReview.appliedSource,
        },
        buildBusy: state.buildBusy,
        programDocuments,
        ...(opts.languageService ? {languageService: opts.languageService} : {}),
        scriptBusy: state.scriptBusy,
        scriptError: state.scriptError,
        workbenchChat: chatController.view(),
        chatId: chatController.selectedChatId(),
        chatIds: (state.workbenchSnapshot?.chats ?? []).map((chat) => chat.chatId),
        chatSummaries: state.workbenchSnapshot?.chats ?? [],
        ...(activeChatTurn() === undefined ? {} : {activeChatTurn: activeChatTurn()}),
        chatTurnMachine: activeChatTurnMachine(),
        chatControlBusy: currentChatControlBusy(),
        chatMutations: {
            pending: chatMutationPending,
            errors: currentChatMutationErrors(),
        },
        chatNewActivity: currentChatNewActivity(),
        resourceDocuments: state.resourceDocuments,
        serviceRuns: [...state.serviceRuns.values()],
        runMutations: state.runMutations,
        runCompareTargets: state.runCompareTargets,
        entityNotice: state.entityNotice,
        actions: workbenchActions,
    });

    const taskForRunDocument = (id: string, source: 'live' | 'history') => {
        if (source === 'live') {
            const task = state.view.activeTask;
            return task && runDocumentId(task.taskId) === id ? task : undefined;
        }
        const detail = state.view.historyDetail;
        return detail && runDocumentId(detail.taskId) === id ? detail : undefined;
    };

    /** Keep body chrome (padding/layout) in sync with the active view root. */
    const clearBodyChrome = (): void => {
        body.dataset.rpaProductDocument = '';
        for (const cls of BODY_DOCUMENT_CLASSES) {
            body.classList.remove(cls);
        }
    };

    /** Persist the scroll of the currently attached document before swapping. */
    const saveActiveScroll = (): void => {
        captureCurrentChatScroll();
        if (attachedViewId !== null) {
            bodyScrollByDocument.set(attachedViewId, body.scrollTop);
        }
        attachedViewId = null;
    };

    const mirrorBodyChrome = (viewRoot: HTMLElement): void => {
        body.dataset.rpaProductDocument = viewRoot.dataset.rpaProductDocument ?? '';
        for (const cls of BODY_DOCUMENT_CLASSES) {
            body.classList.toggle(cls, viewRoot.classList.contains(cls));
        }
    };

    const createDocumentView = (active: WorkbenchDocument, ctx: DocumentContext): DocumentView => {
        switch (active.kind) {
            case 'script':
                return opts.pages.createScriptDocumentView(ctx);
            case 'chat':
                return opts.pages.createChatDocumentView();
            case 'resource':
                return opts.pages.createResourceDocumentView(active.resourceKind, active.name);
            case 'run':
                return active.source === 'service'
                    ? opts.pages.createServiceRunDocumentView()
                    : opts.pages.createRunDocumentView();
        }
    };

    const updateDocumentView = (view: DocumentView, active: WorkbenchDocument, ctx: DocumentContext): void => {
        switch (view.kind) {
            case 'script':
            case 'chat':
                view.update(ctx);
                break;
            case 'resource':
                if (active.kind === 'resource') {view.update(ctx, active.resourceKind, active.name);}
                break;
            case 'run':
                if (active.kind === 'run') {
                    const task = active.source === 'service' ? undefined : taskForRunDocument(active.id, active.source);
                    view.update(ctx, task, active.source === 'history');
                }
                break;
            case 'service-run':
                if (active.kind === 'run') {
                    const run = active.runId !== undefined ? state.serviceRuns.get(active.runId) : undefined;
                    view.update(ctx, run, active.title);
                }
                break;
        }
    };

    const renderBody = (): void => {
        const ctx = documentContext();
        const overlay = activeOverlay();
        if (overlay === 'teach') {
            saveActiveScroll();
            clearBodyChrome();
            body.innerHTML = '';
            body.dataset.rpaProductDocument = 'teach-overlay';
            opts.pages.renderTeachOverlay(body, ctx);
            return;
        }
        if (overlay === 'annotate') {
            saveActiveScroll();
            clearBodyChrome();
            body.innerHTML = '';
            body.dataset.rpaProductDocument = 'annotate-overlay';
            opts.pages.renderAnnotateOverlay(body, ctx);
            return;
        }
        if (state.ui.devEnabled) {
            saveActiveScroll();
            clearBodyChrome();
            body.innerHTML = '';
            renderDeveloperDocument(body);
            return;
        }
        const active = findDocument(state.documents, state.documents.activeId);
        if (!active) {
            saveActiveScroll();
            clearBodyChrome();
            body.innerHTML = '';
            return;
        }
        let view = documentViews.get(active.id);
        if (!view) {
            view = createDocumentView(active, ctx);
            documentViews.set(active.id, view);
        }
        if (attachedViewId !== active.id) {
            saveActiveScroll();
            body.innerHTML = '';
            body.append(view.root);
            attachedViewId = active.id;
            body.scrollTop = bodyScrollByDocument.get(active.id) ?? 0;
        }
        updateDocumentView(view, active, ctx);
        mirrorBodyChrome(view.root);
        const selectedChatId = chatController.selectedChatId();
        if (active.kind === 'chat' && selectedChatId !== null) {
            const slot = chatScrollSlot(selectedChatId);
            body.scrollTop = slot.follow
                ? maxBodyScrollTop()
                : Math.min(slot.scrollTop, maxBodyScrollTop());
            slot.scrollTop = body.scrollTop;
        }
        // Evict views for closed documents so stale editor handles are released.
        for (const id of documentViews.keys()) {
            if (!findDocument(state.documents, id)) {
                documentViews.get(id)?.destroy?.();
                documentViews.delete(id);
                bodyScrollByDocument.delete(id);
            }
        }
    };

    const compactContextLabel = (value: string): string => value.replace(/\s+/gu, ' ').trim().slice(0, 60);
    const composerContextTokens = (): readonly string[] => {
        const tokens: string[] = [];
        const pageLabel = opts.pageContextLabel === undefined ? '' : compactContextLabel(opts.pageContextLabel);
        if (pageLabel) {tokens.push(`@Page ${pageLabel}`);}

        const active = findDocument(state.documents, state.documents.activeId);
        if (active?.kind === 'script' && state.scriptSelection !== null) {
            const {startLine, endLine} = state.scriptSelection;
            tokens.push(startLine === endLine
                ? `Selection: line ${String(startLine)}`
                : `Selection: lines ${String(startLine)}-${String(endLine)}`);
        }
        if (active?.kind === 'run' && active.source === 'service' && active.runId !== undefined) {
            const run = state.serviceRuns.get(active.runId);
            const nodeLabel = run?.currentNode?.label ? compactContextLabel(run.currentNode.label) : '';
            if (nodeLabel) {tokens.push(`Run: ${nodeLabel}`);}
            else if (run?.sourceLocation?.line !== undefined) {tokens.push(`Run: line ${String(run.sourceLocation.line)}`);}
        }
        if (state.composerMode === 'build' && state.script !== null) {
            tokens.push(`@${compactContextLabel(state.script.automationName ?? uiText('Untitled draft'))}`);
        }
        return tokens;
    };

    const openSettingsOverlay = (): void => {
        captureOverlayReturnFocus();
        state.menuOpen = true;
        state.paletteOpen = false;
        loadModelSettings(true);
        renderGlobalOverlay();
    };

    const composerContext = (): ComposerContext => ({
        view: state.view,
        commands,
        ui: state.ui,
        mode: state.composerMode,
        busy: (state.composerMode === 'build' && state.buildBusy) || currentComposerAttachmentBusy() || currentChatAmendBusy(),
        ...(activeChatTurn() === undefined ? {} : {activeChatTurn: activeChatTurn()}),
        chatTurnMachine: activeChatTurnMachine(),
        chatControlBusy: currentChatControlBusy(),
        pauseChatTurn: () => {workbenchActions.pauseChatTurn();},
        resumeChatTurn: () => {workbenchActions.resumeChatTurn();},
        stopChatTurn: () => {workbenchActions.stopChatTurn();},
        contextTokens: composerContextTokens(),
        ...(workbenchDocuments && chatController.selectedChatId() !== null ? {
            attachments: composerAttachments(),
            attachmentError: currentComposerAttachmentBusy() ? 'Reading attachment…' : currentComposerAttachmentError(),
            addTextAttachment: addComposerPastedText,
            addAttachmentFiles: addComposerFiles,
            removeAttachment: removeComposerAttachment,
            clearAttachmentError: () => {
                const key = currentComposerDraftKey();
                if (key !== null) {state.composerAttachmentError.delete(key);}
                renderComposerHost();
            },
        } : {}),
        draftChanged: (text) => {
            const key = currentComposerDraftKey();
            if (key !== null) {setComposerDraftForKey(key, text);}
        },
        amendInstruction: amendCurrentChat,
        restorePreviousInput: restorePreviousComposerInput,
        sendInstruction: (text, attachments) => {
            if (state.composerMode === 'build') {
                sendBuildInstruction(text);
            } else if (state.composerMode === 'run') {
                workbenchActions.runScriptBuffer();
            } else if (workbenchDocuments) {
                appendToChat(text, attachments);
                activateDocument(CHAT_DOCUMENT_ID);
            } else {
                commands.startTask(text);
            }
        },
        setMode: (mode) => {
            saveComposerDraft();
            state.composerMode = mode;
            mutatePresentation((preferences) => rememberPresentationComposerMode(preferences, mode));
            const chatId = chatController.selectedChatId();
            if (chatId !== null) {restoreComposerDraft(chatId, mode);}
            renderComposerHost();
        },
        openSettings: openSettingsOverlay,
        rerender: renderAll,
    });

    // The composer is created once and updated in place: its textarea, draft
    // and focus survive every normal re-render (spec §2.3, §7.1).
    let composerView: ComposerView | null = null;
    const renderComposerHost = (): void => {
        if (composerView === null) {
            composerView = createComposer(composerContext());
            composerHost.append(composerView.root);
        }
        composerView.update(composerContext());
        composerHost.querySelectorAll('[data-rpa-composer-hint]').forEach((node) => {
            node.remove();
        });
        if (state.runOpenError !== null) {
            const error = hint(uiText(state.runOpenError));
            error.dataset.rpaComposerHint = 'true';
            composerHost.append(error);
        }
        if (state.runStartError !== null) {
            const error = hint(uiText(state.runStartError));
            error.dataset.rpaComposerHint = 'true';
            composerHost.append(error);
        }
        if (state.buildError !== null) {
            const error = hint(uiText(state.buildError));
            error.dataset.rpaComposerHint = 'true';
            composerHost.append(error);
        }
        const chatAmendError = currentChatAmendError();
        if (chatAmendError !== null) {
            const error = hint(uiText(chatAmendError));
            error.dataset.rpaComposerHint = 'true';
            composerHost.append(error);
        }
        const chatSendError = currentChatSendError();
        if (chatSendError !== null) {
            const error = hint(uiText(chatSendError));
            error.dataset.rpaComposerHint = 'true';
            composerHost.append(error);
        }
    };

    const renderLauncher = (): void => {
        launcher.innerHTML = '';
        const openIcon = productIcon('collapse');
        openIcon.classList.add('rpa-launcher-open-icon');
        launcher.append(openIcon);
        const dot = el('span', 'rpa-launcher-dot');
        const waiting = interactionWaitingKind(state.view);
        const teaching = state.view.authoring?.teach?.phase === 'recording';
        const annotating = state.view.authoring?.annotate?.canvasOpen === true;
        let ariaLabel = 'Open Workbench';
        if (state.view.connection === 'disconnected') {
            dot.classList.add('rpa-launcher-dot--disconnected');
            ariaLabel = 'Workbench disconnected';
        } else if (teaching) {
            dot.classList.add('rpa-launcher-dot--teach');
            ariaLabel = 'Recording in progress';
        } else if (waiting) {
            dot.classList.add('rpa-launcher-dot--waiting');
            ariaLabel = 'Agent needs your input';
        } else if (annotating) {
            ariaLabel = 'Annotating';
        } else if (state.view.activeTask?.status === 'running') {
            dot.classList.add('rpa-launcher-dot--running');
            ariaLabel = 'Agent running';
        } else if (state.view.activeTask?.status === 'paused') {
            dot.classList.add('rpa-launcher-dot--waiting');
            ariaLabel = 'Agent paused';
        }
        launcher.append(dot);
        launcher.setAttribute('aria-label', uiText(ariaLabel));
        launcher.setAttribute('title', uiText(ariaLabel));
    };

    const renderAll = (): void => {
        launcher.hidden = !state.collapsed;
        panel.hidden = state.collapsed;
        renderConnectionBanner();
        renderTabs();
        renderBody();
        renderComposerHost();
        renderGlobalOverlay();
        renderLauncher();
        applyPanelWidth();
    };

    const observeChatControl = (request: Promise<boolean> | null): void => {
        if (request === null) {return;}
        renderComposerHost();
        void request.then(async (succeeded) => {
            renderAll();
            if (!succeeded) {return;}
            const snapshot = await fetchWorkbenchSnapshot();
            if (snapshot === null) {return;}
            applyWorkbenchSnapshot(snapshot);
            renderAll();
        });
    };

    const focusComposer = (): void => {
        const composer = composerHost.querySelector<HTMLTextAreaElement>('[data-rpa-product-composer]');
        composer?.focus();
    };

    const composerHasFocus = (): boolean =>
        shadow.activeElement?.getAttribute('data-rpa-product-composer') === 'true';

    let lastPanelFocusOwner: HTMLElement | null = null;
    type PanelFocusReturn = Readonly<{
        target: HTMLElement;
        selection?: readonly [number, number];
    }>;
    let collapsedFocusReturn: PanelFocusReturn | null = null;
    const onPanelFocusIn = (event: Event): void => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) {return;}
        if (body.contains(target) || composerHost.contains(target)) {lastPanelFocusOwner = target;}
    };
    shadow.addEventListener('focusin', onPanelFocusIn);

    const openPanel = (): void => {
        const wasCollapsed = state.collapsed;
        const focusReturn = wasCollapsed ? collapsedFocusReturn : null;
        collapsedFocusReturn = null;
        state.collapsed = false;
        launcher.hidden = true;
        panel.hidden = false;
        applyPanelWidth();
        renderAll();
        if (focusReturn?.target.isConnected && !authoringLocked()) {
            focusReturn.target.focus({preventScroll: true});
            if (focusReturn.selection) {
                const editableTarget = focusReturn.target as HTMLInputElement | HTMLTextAreaElement;
                editableTarget.setSelectionRange(focusReturn.selection[0], focusReturn.selection[1]);
            }
        } else if (!authoringLocked() && state.view.activeTask === undefined) {
            focusComposer();
        }
    };

    const collapsePanel = (): void => {
        if (lastPanelFocusOwner?.isConnected === true) {
            const target = lastPanelFocusOwner;
            const selectionTarget = target as Partial<SourceEditorInputElement>;
            const hasSelectionContract = typeof selectionTarget.selectionStart === 'number'
                && typeof selectionTarget.selectionEnd === 'number'
                && typeof selectionTarget.setSelectionRange === 'function';
            collapsedFocusReturn = Object.freeze({
                target,
                ...(hasSelectionContract
                    ? {selection: [
                        selectionTarget.selectionStart ?? 0,
                        selectionTarget.selectionEnd ?? 0,
                    ] as const}
                    : {}),
            });
        } else {
            collapsedFocusReturn = null;
        }
        state.collapsed = true;
        state.paletteOpen = false;
        state.menuOpen = false;
        panel.hidden = true;
        launcher.hidden = false;
        document.documentElement.style.setProperty('--rpa-workbench-right-inset', '0px');
        renderLauncher();
    };

    const activateDocument = (id: string): void => {
        if (!findDocument(state.documents, id)) {
            return;
        }
        state.documents = { ...state.documents, activeId: id, mru: [...state.documents.mru.filter((entry) => entry !== id), id] };
        mutatePresentation((preferences) => rememberPresentationDocument(preferences, id));
        state.paletteOpen = false;
        renderAll();
    };

    const syncScriptTab = (): void => {
        state.documents = setScriptDirty(
            state.documents,
            state.script !== null && isProgramDirty(state.script),
            state.script?.automationName,
        );
    };

    const resourceDisplayName = (kind: ResourceKind, name: string): string => {
        const library = state.view.librarySummary;
        if (kind === 'procedure') {
            const item = library.procedures.find((entry) => entry.name === name);
            return item?.label ?? item?.name ?? name;
        }
        if (kind === 'recovery') {
            const item = library.recoveries.find((entry) => entry.name === name);
            return item?.label ?? item?.name ?? name;
        }
        if (kind === 'page_knowledge') {
            return library.pageKnowledge.find((entry) => entry.profileName === name)?.label ?? name;
        }
        return name;
    };

    const syncResourceTab = (id: string, document: WorkbenchResourceDocument): void => {
        state.documents = updateDocument(state.documents, id, (tab) => tab.kind === 'resource'
            ? {...tab, title: document.title ?? resourceDisplayName(tab.resourceKind, tab.name), dirty: document.dirty}
            : tab);
    };

    const migrateResourceIdentity = (id: string, document: WorkbenchResourceDocument): string | null => {
        const tab = findDocument(state.documents, id);
        if (tab?.kind !== 'resource') {return null;}
        const newId = resourceDocumentId(tab.resourceKind, document.name);
        const title = document.title && document.title !== tab.name
            ? document.title
            : resourceDisplayName(tab.resourceKind, document.name);
        const renamed = reidentifyResourceDocument(state.documents, id, {newId, name: document.name, title});
        if (!renamed) {return null;}
        mutateTabPreferences((preferences) => rememberTabRename(preferences, id, newId));
        state.documents = applyTabPreferences(renamed, presentation.current().tabs);
        mutatePresentation((preferences) => rememberPresentationDocument(preferences, state.documents.activeId));
        resourceController.migrateIdentity(id, newId);
        const view = documentViews.get(id);
        if (view) {
            documentViews.delete(id);
            documentViews.set(newId, view);
        }
        const scrollTop = bodyScrollByDocument.get(id);
        if (scrollTop !== undefined) {
            bodyScrollByDocument.delete(id);
            bodyScrollByDocument.set(newId, scrollTop);
        }
        if (attachedViewId === id) {attachedViewId = newId;}
        return newId;
    };

    const validateResourceDraft = async (id: string, source: string): Promise<WorkbenchResourceDocument | null> => {
        const request = resourceController.validate(id, source, false);
        if (request === null) {return null;}
        const document = await request;
        const latest = resourceController.get(id);
        if (latest?.status === 'ready') {
            syncResourceTab(id, latest.document);
            renderTabs();
        }
        return document;
    };

    const saveResourceDraft = async (id: string, source: string): Promise<WorkbenchResourceDocument | null> => {
        const request = resourceController.save(id, source, false);
        if (request === null) {return null;}
        const document = await request;
        const latest = resourceController.get(id);
        if (latest?.status === 'ready') {
            syncResourceTab(id, latest.document);
            renderTabs();
        }
        return document;
    };

    const renameResource = (id: string, rawName: string): void => {
        const current = state.resourceDocuments.get(id);
        const tab = findDocument(state.documents, id);
        if (!workbenchDocuments || current?.status !== 'ready' || tab?.kind !== 'resource' || current.busy !== null || resourceController.isClosing(id)) {return;}
        const newName = rawName.trim();
        if (!newName) {
            resourceController.setError(id, 'Resource name cannot be empty.');
            renderAll();
            return;
        }
        if (newName === current.document.name) {return;}
        const targetId = resourceDocumentId(tab.resourceKind, newName);
        if (targetId !== id && findDocument(state.documents, targetId)) {
            resourceController.setError(id, 'A resource with that name is already open.');
            renderAll();
            return;
        }
        const request = resourceController.rename(id, newName);
        if (request === null) {return;}
        renderAll();
        void request.then((outcome) => {
            if (outcome.status === 'renamed') {
                const migratedId = migrateResourceIdentity(id, outcome.document);
                if (!migratedId) {
                    resourceController.setError(id, 'The resource was renamed, but its open tab could not be reidentified.');
                }
            }
            renderAll();
        });
    };

    const closeResourceTab = (id: string, discardChanges: boolean): void => {
        const current = state.resourceDocuments.get(id);
        const tab = findDocument(state.documents, id);
        if (!workbenchDocuments || current?.status !== 'ready' || tab?.kind !== 'resource') {return;}
        const request = resourceController.close(
            id,
            discardChanges,
            tab.resourceKind,
            tab.name,
            () => findDocument(state.documents, id)?.kind === 'resource',
        );
        if (request === null) {return;}
        void request.then((outcome) => {
            if (outcome.status === 'rejected') {
                renderGlobalOverlay();
                return;
            }
            if (outcome.status === 'reattached') {
                state.resourceClosePrompt = null;
                closeOthersQueue = null;
                syncResourceTab(id, outcome.document);
                renderAll();
                return;
            }
            if (outcome.status === 'closed') {
                state.resourceClosePrompt = null;
                const closedTab = closeDocument(state.documents, id);
                if (closedTab.ok) {
                    state.documents = closedTab.state;
                    mutatePresentation((preferences) => rememberPresentationDocument(preferences, state.documents.activeId));
                }
                if (closeOthersQueue !== null) {continueCloseOthersQueue();}
                else {renderAll();}
                return;
            }
            if (outcome.status === 'error') {
                closeOthersQueue = null;
                renderAll();
            }
        });
    };

    type CloseDisposition = 'closed' | 'pending' | 'ignored';
    const closeWorkbenchDocument = (id: string): CloseDisposition => {
        const document = findDocument(state.documents, id);
        if (!document || document.pinned) {return 'ignored';}
        if (document.kind === 'run' && document.source === 'history') {
            commands.closeHistoryTask();
        }
        if (document.kind === 'resource') {
            const resourceState = state.resourceDocuments.get(id);
            if (resourceState?.status === 'ready') {
                if (resourceState.document.dirty) {
                    state.resourceClosePrompt = id;
                    state.paletteOpen = false;
                    state.menuOpen = false;
                    renderGlobalOverlay();
                    return 'pending';
                }
                if (workbenchDocuments) {
                    closeResourceTab(id, false);
                    return 'pending';
                }
            }
            if (resourceState?.status === 'loading' || resourceState?.status === 'error') {
                resourceController.retire(id);
            }
        }
        const result = closeDocument(state.documents, id);
        if (!result.ok) {return 'ignored';}
        state.documents = result.state;
        if (document.kind === 'run' && document.source === 'service' && document.runId !== undefined) {
            invalidateServiceRunRefresh(document.runId);
            state.serviceRuns.delete(document.runId);
            state.runMutations.delete(document.runId);
            for (const [runId, targetRunId] of [...state.runCompareTargets]) {
                if (runId === document.runId || targetRunId === document.runId) {state.runCompareTargets.delete(runId);}
            }
        }
        mutatePresentation((preferences) => rememberPresentationDocument(preferences, state.documents.activeId));
        return 'closed';
    };
    continueCloseOthersQueue = (): void => {
        if (closeOthersQueue === null) {return;}
        while (closeOthersQueue.length > 0) {
            const next = closeOthersQueue.shift();
            if (!next) {continue;}
            if (closeWorkbenchDocument(next) === 'pending') {return;}
        }
        closeOthersQueue = null;
        renderAll();
    };
    const closeOtherDocuments = (keepId: string): void => {
        if (!findDocument(state.documents, keepId)) {return;}
        state.documents = state.documents.activeId === keepId
            ? state.documents
            : {...state.documents, activeId: keepId, mru: [...state.documents.mru.filter((entry) => entry !== keepId), keepId]};
        mutatePresentation((preferences) => rememberPresentationDocument(preferences, state.documents.activeId));
        closeOthersQueue = state.documents.documents
            .filter((document) => document.id !== keepId && !document.pinned)
            .map((document) => document.id);
        continueCloseOthersQueue();
    };

    const focusScriptLocation = (location: Readonly<{line: number; column: number; endLine: number; endColumn: number}>): void => {
        const view = documentViews.get(SCRIPT_DOCUMENT_ID);
        if (view?.kind !== 'script') {return;}
        const source = state.script?.source ?? '';
        const offsetAt = (line: number, column: number): number => {
            const lines = source.split('\n');
            const row = Math.max(1, Math.min(line, lines.length));
            let offset = 0;
            for (let index = 0; index < row - 1; index += 1) {
                offset += (lines[index]?.length ?? 0) + 1;
            }
            return offset + Math.max(0, Math.min(column - 1, lines[row - 1]?.length ?? 0));
        };
        const start = offsetAt(location.line, location.column);
        const end = Math.max(start, offsetAt(location.endLine, location.endColumn));
        view.revealEditorRange(start, end);
    };

    const revealScriptLocation = (
        location: Readonly<{line: number; column: number; endLine: number; endColumn: number}>,
        automationName?: string,
    ): void => {
        const currentScriptTab = findDocument(state.documents, SCRIPT_DOCUMENT_ID);
        const currentName = state.script?.automationName;
        const activateAndFocus = (): void => {
            activateDocument(SCRIPT_DOCUMENT_ID);
            focusScriptLocation(location);
        };
        if (!automationName || currentName === automationName) {
            activateAndFocus();
            return;
        }
        if (currentScriptTab?.kind === 'script' && currentScriptTab.dirty) {
            scriptController.setError(`Run source belongs to ${automationName}. Save or discard the current Script edits before opening it.`);
            activateDocument(SCRIPT_DOCUMENT_ID);
            return;
        }
        if (!programDocuments.available) {
            scriptController.setError(`Run source belongs to ${automationName}, but that Automation source is unavailable.`);
            activateDocument(SCRIPT_DOCUMENT_ID);
            return;
        }
        const request = scriptController.open(automationName, {
            busy: true,
            errorMessage: `The Run source Automation ${automationName} could not be opened.`,
        });
        if (request === null) {return;}
        renderAll();
        void request.then((outcome) => {
            if (outcome.status === 'applied') {
                state.ui.automationName = '';
                syncScriptTab();
                activateAndFocus();
                return;
            }
            if (outcome.status === 'error') {activateDocument(SCRIPT_DOCUMENT_ID);}
            renderAll();
        });
    };

    const workbenchActions: WorkbenchActions = {
        activateDocument,
        closeDocument: (id) => {
            closeOthersQueue = null;
            if (closeWorkbenchDocument(id) === 'closed') {renderAll();}
        },
        togglePin: (id) => {
            togglePreferredPin(id);
            renderAll();
        },
        openPalette: () => {
            captureOverlayReturnFocus();
            loadRecentRuns();
            state.paletteOpen = true;
            state.menuOpen = false;
            renderAll();
        },
        closePalette: () => {
            state.paletteOpen = false;
            renderAll();
            restoreOverlayReturnFocus();
        },
        openSettings: openSettingsOverlay,
        openAutomation: (name) => {
            state.paletteOpen = false;
            if (!programDocuments.available) {
                openPreferredDocument({
                    kind: 'resource',
                    id: `resource:automation:${name}`,
                    pinned: false,
                    resourceKind: 'automation',
                    name,
                    title: `Automation: ${name}`,
                });
                renderAll();
                return;
            }
            const request = scriptController.open(name, {
                errorMessage: 'The automation source could not be loaded.',
            });
            state.documents = { ...state.documents, activeId: SCRIPT_DOCUMENT_ID };
            renderAll();
            if (request !== null) {
                void request.then((outcome) => {
                    if (outcome.status === 'applied') {
                        state.ui.automationName = '';
                        syncScriptTab();
                    }
                    if (outcome.status !== 'stale') {renderAll();}
                });
            }
        },
        openResource: (kind: ResourceKind, name: string) => {
            state.paletteOpen = false;
            openPreferredDocument({
                kind: 'resource',
                id: `resource:${kind}:${name}`,
                pinned: false,
                resourceKind: kind,
                name,
                title: resourceDisplayName(kind, name),
                dirty: false,
            });
            const id = `resource:${kind}:${name}`;
            const request = resourceController.open(id, kind, name);
            if (request !== null) {
                void request.then((outcome) => {
                    if (outcome.status === 'applied' && findDocument(state.documents, id)?.kind === 'resource') {
                        syncResourceTab(id, outcome.document);
                    }
                    if (outcome.status !== 'stale') {renderAll();}
                });
            }
            renderAll();
        },
        editResourceSource: (id, source) => {
            const document = resourceController.editSource(id, source);
            if (document === null) {return;}
            syncResourceTab(id, document);
            renderTabs();
        },
        validateResource: (id) => {
            const current = state.resourceDocuments.get(id);
            if (current?.status !== 'ready' || current.document.draftSource === undefined) {return;}
            const request = resourceController.validate(id, current.document.draftSource, true);
            if (request === null) {return;}
            renderAll();
            void request.then(() => {
                const latest = resourceController.get(id);
                if (latest?.status === 'ready') {syncResourceTab(id, latest.document);}
                renderAll();
            });
        },
        saveResource: (id) => {
            const current = state.resourceDocuments.get(id);
            if (current?.status !== 'ready' || current.document.draftSource === undefined) {return;}
            const request = resourceController.save(id, current.document.draftSource, true);
            if (request === null) {return;}
            renderAll();
            void request.then(() => {
                const latest = resourceController.get(id);
                if (latest?.status === 'ready') {syncResourceTab(id, latest.document);}
                renderAll();
            });
        },
        validateResourceDraft,
        saveResourceDraft,
        renameResource,
        reloadResource: (id) => {
            const request = resourceController.reload(id);
            if (request === null) {return;}
            renderAll();
            void request.then((outcome) => {
                if (outcome.status === 'applied') {syncResourceTab(id, outcome.document);}
                renderAll();
            });
        },
        openRecentRun: (runId) => {
            state.paletteOpen = false;
            openRecentServiceRun(runId);
        },
        editScriptSource: (source) => {
            if (!state.script) {
                return;
            }
            const persistence = scriptController.applySource(source, true);
            // Only the tab dirty marker re-renders; the editor keeps focus.
            syncScriptTab();
            renderTabs();
            if (persistence !== null) {
                void persistence.then((outcome) => {
                    if (outcome.status === 'error') {renderAll();}
                });
            }
        },
        setScriptSelection: (selection) => {
            const current = state.scriptSelection;
            if (current?.startLine === selection?.startLine && current?.endLine === selection?.endLine) {return;}
            state.scriptSelection = selection;
            renderComposerHost();
        },
        toggleScriptBreakpoint: (line, enabled) => {
            const key = state.script?.automationName ? `automation:${state.script.automationName}` : 'draft';
            const next = new Map(state.scriptBreakpoints.get(key) ?? []);
            if (enabled) {next.set(line, {enabled: true});} else {next.delete(line);}
            if (next.size === 0) {state.scriptBreakpoints.delete(key);} else {state.scriptBreakpoints.set(key, next);}
            renderBody();
        },
        setScriptBreakpointEnabled: (line, enabled) => {
            const key = state.script?.automationName ? `automation:${state.script.automationName}` : 'draft';
            const current = state.scriptBreakpoints.get(key);
            const breakpoint = current?.get(line);
            if (!current || !breakpoint) {return;}
            const next = new Map(current);
            next.set(line, {...breakpoint, enabled});
            state.scriptBreakpoints.set(key, next);
            renderBody();
        },
        setScriptBreakpointCondition: (line, condition) => {
            const key = state.script?.automationName ? `automation:${state.script.automationName}` : 'draft';
            const current = state.scriptBreakpoints.get(key);
            const breakpoint = current?.get(line);
            if (!current || !breakpoint) {return;}
            const next = new Map(current);
            const normalized = condition?.trim();
            next.set(line, normalized ? {...breakpoint, condition: normalized} : {enabled: breakpoint.enabled});
            state.scriptBreakpoints.set(key, next);
            renderBody();
        },
        undoBuildChange: () => {
            const review = state.buildReview;
            const current = state.script;
            if (!review || !current) {return;}
            if (current.source !== review.appliedSource) {
                state.buildError = 'Build cannot be undone because the Script changed after the Build edit.';
                renderAll();
                return;
            }
            void scriptController.applySource(review.baseSource);
            state.buildReview = null;
            state.buildError = null;
            syncScriptTab();
            renderAll();
        },
        validateScript: () => {
            const request = scriptController.validate();
            if (request === null) {return;}
            renderAll();
            void request.then(() => {renderAll();});
        },
        saveScript: (requestedName) => {
            const current = state.script;
            if (!current) {return;}
            const name = current.automationName ?? requestedName?.trim();
            const request = scriptController.save(name !== undefined && name.length > 0 ? name : undefined);
            if (request === null) {return;}
            renderAll();
            void request.then((outcome) => {
                if (outcome.status === 'applied') {
                    syncScriptTab();
                }
                renderAll();
            });
        },
        reloadScript: () => {
            const request = scriptController.reload();
            if (request === null) {return;}
            renderAll();
            void request.then((outcome) => {
                if (outcome.status === 'applied') {
                    state.ui.automationName = '';
                    syncScriptTab();
                }
                renderAll();
            });
        },
        discardScriptDraft: () => {
            const request = scriptController.discard();
            if (request === null) {
                syncScriptTab();
                renderAll();
                return;
            }
            renderAll();
            void request.then((outcome) => {
                if (outcome.status === 'applied') {syncScriptTab();}
                renderAll();
            });
        },
        createDraft: () => {
            const request = scriptController.createDraft();
            syncScriptTab();
            state.documents = { ...state.documents, activeId: SCRIPT_DOCUMENT_ID };
            renderAll();
            if (request !== null) {
                void request.then((outcome) => {
                    if (outcome.status !== 'stale') {
                        syncScriptTab();
                        renderAll();
                    }
                });
            }
        },
        runAutomation: (name) => {
            state.paletteOpen = false;
            if (!workbenchDocuments) {
                state.pendingRunName = name;
                commands.runAutomation(name);
                return;
            }
            startServiceRun(name);
        },
        revealScriptLocation,
        runScriptBuffer: () => {
            const script = state.script;
            if (!script) {return;}
            state.paletteOpen = false;
            if (!workbenchDocuments) {
                state.runStartError = 'Running the current Script buffer is unavailable.';
                renderComposerHost();
                return;
            }
            const source = script.source;
            const automationName = script.automationName;
            const startValidated = (): void => {
                const current = state.script;
                if (current?.source !== source || current.automationName !== automationName) {return;}
                const analysis = current.analysis;
                if (!analysis?.executable) {
                    renderAll();
                    return;
                }
                startServiceRunSource(source, analysis.sourceHash, automationName);
            };
            if (script.analysis !== null) {
                startValidated();
                return;
            }
            const validation = scriptController.validate();
            if (validation === null) {
                state.runStartError = 'The current Script cannot be validated while another Script operation is active.';
                renderAll();
                return;
            }
            renderAll();
            void validation.then((outcome) => {
                if (outcome.status === 'applied') {startValidated();}
                else {renderAll();}
            });
        },
        replayDemonstration: (name) => {
            state.paletteOpen = false;
            state.pendingRunName = name;
            commands.replayDemonstration(name);
        },
        pauseRun: (runId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'pause', () => workbenchDocuments.pauseRun(runId), applyRunControlResult, 'Pause failed.');
        },
        resumeRun: (runId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'resume', () => workbenchDocuments.resumeRun(runId), applyRunControlResult, 'Continue failed.');
        },
        stepIntoRun: (runId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'stepInto', () => workbenchDocuments.stepIntoRun(runId), applyRunControlResult, 'Step Into failed.');
        },
        stepOverRun: (runId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'stepOver', () => workbenchDocuments.stepOverRun(runId), applyRunControlResult, 'Step Over failed.');
        },
        stepOutRun: (runId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'stepOut', () => workbenchDocuments.stepOutRun(runId), applyRunControlResult, 'Step Out failed.');
        },
        approveRun: (runId, interactionId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'approve', () => workbenchDocuments.approveRun(runId, interactionId), applyRunControlResult, 'Approval failed.');
        },
        denyRun: (runId, interactionId, reason) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'deny', () => workbenchDocuments.denyRun(runId, interactionId, reason), applyRunControlResult, 'Denial failed.');
        },
        restartRun: (runId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'restart', () => workbenchDocuments.restartRun(runId), (result) => {
                if (result.ok) {
                    updateServiceRun(result.previousRun);
                    bindServiceRun(result.run);
                    return;
                }
                if (result.run) {updateServiceRun(result.run);}
                throw new Error(result.fault.message);
            }, 'Restart failed.');
        },
        stopRun: (runId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'stop', () => workbenchDocuments.stopRun(runId), applyRunControlResult, 'Stop failed.');
        },
        setRunCompareTarget: (runId, targetRunId) => {
            if (targetRunId === null) {
                state.runCompareTargets.delete(runId);
            } else if (targetRunId !== runId && state.serviceRuns.has(runId) && state.serviceRuns.has(targetRunId)) {
                state.runCompareTargets.set(runId, targetRunId);
            }
            renderBody();
        },
        retryRun: (runId) => {
            // Retry a failed saved run by starting a NEW run from the
            // automation name + pinned revision — never legacy retryTask.
            const run = state.serviceRuns.get(runId);
            const name = run?.automation.name;
            if (!workbenchDocuments || !run || name === undefined) {
                return;
            }
            executeRunMutation(runId, 'retry', () => workbenchDocuments.startRun(name, run.automation.revision, []), async (result) => {
                if (result.status === 'started') {
                    bindServiceRun(result.run);
                } else if (result.status === 'duplicate') {
                    const duplicate = await workbenchDocuments.getRun(result.runId);
                    if (duplicate) {bindServiceRun(duplicate);}
                } else if (result.status === 'not_found') {
                    throw new Error(`Automation "${name}" no longer exists.`);
                } else {
                    throw new Error(`Automation "${name}" changed since it was loaded. Refresh and try again.`);
                }
            }, 'Retry failed.');
        },
        createChat: () => {
            if (!workbenchDocuments) {return;}
            const intentGeneration = chatController.beginSelectionIntent();
            saveComposerDraft();
            observeChatMutation(chatController.create(String(intentGeneration), (chat) => {
                if (!chatController.ownsSelection(intentGeneration)) {return;}
                selectChat(chat.chatId);
                mutateTabPreferences((preferences) => rememberActiveChat(preferences, chat.chatId));
                acceptWorkbenchChat(chat, true);
                if (state.workbenchSnapshot !== null) {
                    state.workbenchSnapshot = {...state.workbenchSnapshot, defaultChatId: chat.chatId};
                }
                restoreComposerDraft(chat.chatId, state.composerMode);
                state.documents = {...state.documents, activeId: CHAT_DOCUMENT_ID};
            }));
        },
        switchChat: (chatId) => {
            if (!workbenchDocuments || chatId === chatController.selectedChatId()) {return;}
            saveComposerDraft();
            captureCurrentChatScroll();
            selectChat(chatId);
            mutateTabPreferences((preferences) => rememberActiveChat(preferences, chatId));
            restoreComposerDraft(chatId, state.composerMode);
            chatController.setLoading();
            state.documents = {...state.documents, activeId: CHAT_DOCUMENT_ID};
            renderAll();
            loadChat(chatId);
        },
        renameChat: (title) => {
            const chatId = chatController.selectedChatId();
            const normalized = title.trim();
            if (!workbenchDocuments || chatId === null || !normalized) {return;}
            observeChatMutation(chatController.rename(chatId, normalized, (chat) => {
                if (chatController.selectedChatId() !== chatId) {return;}
                acceptWorkbenchChat(chat);
            }));
        },
        archiveChat: () => {
            const chatId = chatController.selectedChatId();
            if (!workbenchDocuments || chatId === null || state.workbenchSnapshot === null) {return;}
            if (state.workbenchSnapshot.chats.length <= 1 || activeChatTurn() !== undefined) {return;}
            const selectionGeneration = chatController.selectionGeneration();
            saveComposerDraft();
            observeChatMutation(chatController.archive(chatId, async () => {
                retireChatBackingState(chatId);
                if (!chatController.ownsSelection(selectionGeneration)) {return;}
                const snapshot = await fetchWorkbenchSnapshot();
                if (snapshot === null || !chatController.ownsSelection(selectionGeneration)) {return;}
                applyWorkbenchSnapshot(snapshot);
                const nextChatId = snapshotChatId(snapshot);
                selectChat(nextChatId);
                mutateTabPreferences((preferences) => rememberActiveChat(preferences, nextChatId));
                if (nextChatId === null) {
                    chatController.setError('No conversation is available yet.');
                    renderAll();
                    return;
                }
                restoreComposerDraft(nextChatId, state.composerMode);
                chatController.setLoading();
                renderAll();
                loadChat(nextChatId);
            }));
        },
        branchChatTurn: (turnId) => {
            const chatId = chatController.selectedChatId();
            const branchChat = workbenchDocuments?.branchChat;
            if (!workbenchDocuments || !branchChat || chatId === null || activeChatTurn() !== undefined) {return;}
            observeChatMutation(chatController.branch(chatId, turnId, (chat) => {
                if (chatController.selectedChatId() !== chatId) {return;}
                acceptWorkbenchChat(chat, true);
            }));
        },
        selectChatBranch: (branchId) => {
            const chatId = chatController.selectedChatId();
            const selectBranch = workbenchDocuments?.selectChatBranch;
            if (!workbenchDocuments || !selectBranch || chatId === null || activeChatTurn() !== undefined) {return;}
            captureCurrentChatScroll();
            observeChatMutation(chatController.selectBranch(chatId, branchId, (chat) => {
                if (chatController.selectedChatId() !== chatId) {return;}
                acceptWorkbenchChat(chat, true);
            }));
        },
        editChatTurn: (turnId, text) => {
            const chatId = chatController.selectedChatId();
            const editUserMessage = workbenchDocuments?.editUserMessage;
            const normalized = text.trim();
            if (!workbenchDocuments || !editUserMessage || chatId === null || !normalized || activeChatTurn() !== undefined) {return;}
            observeChatMutation(chatController.edit(chatId, turnId, normalized, async (result) => {
                if (chatController.selectedChatId() !== chatId) {return;}
                acceptWorkbenchChat(result.chat, true);
                const snapshot = await fetchWorkbenchSnapshot();
                if (chatController.selectedChatId() !== chatId) {return;}
                if (snapshot !== null) {applyWorkbenchSnapshot(snapshot);}
                if (chatController.selectedChatId() !== chatId) {return;}
            }));
        },
        regenerateChatTurn: (turnId) => {
            const chatId = chatController.selectedChatId();
            const regenerateAssistant = workbenchDocuments?.regenerateAssistant;
            if (!workbenchDocuments || !regenerateAssistant || chatId === null || activeChatTurn() !== undefined) {return;}
            observeChatMutation(chatController.regenerate(chatId, turnId, async (result) => {
                if (chatController.selectedChatId() !== chatId) {return;}
                acceptWorkbenchChat(result.chat, true);
                const snapshot = await fetchWorkbenchSnapshot();
                if (chatController.selectedChatId() !== chatId) {return;}
                if (snapshot !== null) {applyWorkbenchSnapshot(snapshot);}
                if (chatController.selectedChatId() !== chatId) {return;}
            }));
        },
        retryChatPrompt: (prompt) => {
            const text = prompt.trim();
            if (!text || activeChatTurn() !== undefined) {return;}
            if (workbenchDocuments) {
                appendToChat(text);
                activateDocument(CHAT_DOCUMENT_ID);
                return;
            }
            commands.startTask(text);
        },
        pauseChatTurn: () => {
            const turn = activeChatTurn();
            if (!workbenchDocuments || turn?.state !== 'running' || currentChatControlBusy() !== null) {return;}
            observeChatControl(chatController.pause(turn));
        },
        resumeChatTurn: () => {
            const turn = activeChatTurn();
            if (!workbenchDocuments || turn?.state !== 'paused' || !turn.resumable || currentChatControlBusy() !== null) {return;}
            observeChatControl(chatController.resume(turn));
        },
        stopChatTurn: () => {
            const turn = activeChatTurn();
            if (!workbenchDocuments || turn === undefined || currentChatControlBusy() !== null) {return;}
            observeChatControl(chatController.stop(turn));
        },
        followChat: () => {
            const chatId = chatController.selectedChatId();
            if (chatId === null) {return;}
            const slot = chatScrollSlot(chatId);
            slot.follow = true;
            slot.newActivity = false;
            body.scrollTop = maxBodyScrollTop();
            slot.scrollTop = body.scrollTop;
            renderBody();
        },
        revealEntity: (revealTarget, mode) => {
            if (!workbenchDocuments) {return;}
            void workbenchDocuments.revealEntity(revealTarget, mode).then((result) => {
                if (mode === 'reveal') {
                    state.entityNotice = result.status === 'highlighted'
                        ? null
                        : (result.message ?? 'This page entity is no longer available.');
                    renderBody();
                }
            }).catch(() => {
                if (mode === 'reveal') {
                    state.entityNotice = 'This page entity could not be revealed.';
                    renderBody();
                }
            });
        },
    };

    /** Start a real Automation run through the Workbench document service. */
    const startServiceRun = (name: string, expectedRevision?: string): void => {
        if (!workbenchDocuments) {
            return;
        }
        state.runStartError = null;
        const breakpoints = [...(state.scriptBreakpoints.get(`automation:${name}`) ?? new Map<number, ScriptBreakpointState>()).entries()]
            .filter(([, breakpoint]) => breakpoint.enabled)
            .map(([line, breakpoint]) => breakpoint.condition ? {line, condition: breakpoint.condition} : {line})
            .sort((a, b) => a.line - b.line);
        void workbenchDocuments.startRun(name, expectedRevision, breakpoints).then((result) => {
            if (result.status === 'started') {
                bindServiceRun(result.run);
            } else if (result.status === 'duplicate') {
                void workbenchDocuments.getRun(result.runId).then((run) => {
                    if (run) {
                        bindServiceRun(run);
                    }
                    renderAll();
                }).catch(() => undefined);
            } else if (result.status === 'not_found') {
                state.runStartError = t('run.error.automationNotFound', {name});
            } else if (result.status === 'preflight_rejected') {
                state.runStartError = result.diagnostics[0]?.message ?? 'The Automation did not pass Run preflight.';
            } else {
                state.runStartError = t('run.error.automationChanged', {name});
            }
            renderAll();
        }).catch(() => {
            state.runStartError = 'The run could not be started.';
            renderAll();
        });
    };

    /** Freeze and run the exact editor buffer without persisting it first. */
    const startServiceRunSource = (
        source: string,
        sourceHash: `sha256:${string}`,
        automationName?: string,
    ): void => {
        if (!workbenchDocuments) {return;}
        state.runStartError = null;
        const breakpointKey = automationName ? `automation:${automationName}` : 'draft';
        const breakpoints = [...(state.scriptBreakpoints.get(breakpointKey) ?? new Map<number, ScriptBreakpointState>()).entries()]
            .filter(([, breakpoint]) => breakpoint.enabled)
            .map(([line, breakpoint]) => breakpoint.condition ? {line, condition: breakpoint.condition} : {line})
            .sort((a, b) => a.line - b.line);
        void workbenchDocuments.startRunSource(source, sourceHash, automationName, breakpoints).then((result) => {
            if (result.status === 'started') {
                bindServiceRun(result.run);
            } else if (result.status === 'duplicate') {
                void workbenchDocuments.getRun(result.runId).then((run) => {
                    if (run) {bindServiceRun(run);}
                    renderAll();
                }).catch(() => undefined);
            } else if (result.status === 'not_found') {
                state.runStartError = 'The frozen Script could not be started.';
            } else if (result.status === 'preflight_rejected') {
                state.runStartError = result.diagnostics[0]?.message ?? 'The current Script did not pass Run preflight.';
            } else {
                state.runStartError = 'The frozen Script changed before Run started.';
            }
            renderAll();
        }).catch((error: unknown) => {
            state.runStartError = error instanceof Error ? error.message : 'The current Script could not be started.';
            renderAll();
        });
    };

    const applyRunControlResult = (result: WorkbenchRunControlResult): void => {
        if (result.run) {
            updateServiceRun(result.run);
        }
        if (!result.ok) {throw new Error(result.fault.message);}
    };

    const executeRunMutation = <T>(
        runId: string,
        operation: WorkbenchRunMutationOperation,
        task: () => Promise<T>,
        onSuccess: (result: T) => void | Promise<void>,
        fallbackError: string,
    ): void => {
        if (!beginRunMutation(runId, operation)) {return;}
        void (async () => {
            try {
                const result = await task();
                await onSuccess(result);
                completeRunMutation(runId);
                renderAll();
            } catch (error) {
                failRunMutation(runId, operation, error, fallbackError);
            }
        })();
    };

    const observeChatMutation = (request: Promise<void> | null): void => {
        if (request === null) {return;}
        renderBody();
        void request.then(() => {renderAll();});
    };

    const resolveChatId = async (): Promise<string> => {
        if (!workbenchDocuments) {throw new Error('Workbench document service is unavailable.');}
        const currentChatId = chatController.selectedChatId();
        if (currentChatId !== null) {return currentChatId;}
        const selectionGeneration = chatController.beginSelectionIntent();
        const snapshot = await workbenchDocuments.snapshot();
        const resolvedWhilePending = chatController.selectedChatId();
        if (resolvedWhilePending !== null) {return resolvedWhilePending;}
        if (!chatController.ownsSelection(selectionGeneration)) {
            throw new Error('Chat selection changed while resolving the conversation.');
        }
        const chatId = snapshotChatId(snapshot);
        if (chatId === null) {throw new Error('No conversation is available.');}
        selectChat(chatId);
        return chatId;
    };

    const sendBuildInstruction = (prompt: string): void => {
        const instruction = prompt.trim();
        if (!instruction || state.buildBusy) {return;}
        if (!workbenchDocuments) {
            state.buildError = 'Build authoring is unavailable.';
            renderComposerHost();
            return;
        }
        let script = state.script;
        if (script === null) {
            script = scriptController.createLocalDraft();
            syncScriptTab();
        }
        const baseSource = script.source;
        const baseName = script.automationName;
        state.buildBusy = true;
        state.buildError = null;
        state.entityNotice = null;
        state.documents = {...state.documents, activeId: SCRIPT_DOCUMENT_ID};
        renderAll();

        void resolveChatId()
            .then(async (chatId) => {
                const proposal = await workbenchDocuments.buildPropose(chatId, baseSource, instruction, baseName);
                if (chatController.selectedChatId() === chatId) {acceptWorkbenchChat(proposal.chat);}
                const current = state.script;
                const contextMatches = current !== null
                    && current.source === baseSource
                    && current.automationName === baseName;
                if (!contextMatches) {
                    const chat = await workbenchDocuments.buildDiscard(
                        proposal.proposalId,
                        'The Script changed while Build was authoring, so the proposed source was not applied.',
                    );
                    if (chatController.selectedChatId() === chatId) {
                        acceptWorkbenchChat(chat);
                        state.buildError = 'Build did not overwrite your newer Script edit.';
                    }
                    return;
                }
                const chat = await workbenchDocuments.buildCommit(proposal.proposalId);
                if (chatController.selectedChatId() === chatId) {acceptWorkbenchChat(chat);}
                rememberComposerInput(chatId, 'build', instruction);
                const buildDraftKey = composerDraftKey(chatId, 'build');
                const storedBuildDraft = state.composerDrafts.get(buildDraftKey);
                if (storedBuildDraft?.trim() === instruction) {setComposerDraftForKey(buildDraftKey, '');}
                if (chatController.selectedChatId() === chatId && state.composerMode === 'build' && state.ui.composer.trim() === instruction) {
                    state.ui.composer = '';
                }
                if (proposal.changed) {
                    void scriptController.applySource(proposal.source);
                    const before = baseSource.split('\n');
                    const after = proposal.source.split('\n');
                    let index = 0;
                    while (index < before.length && index < after.length && before[index] === after[index]) {index += 1;}
                    state.buildReview = {
                        summary: proposal.semanticChangeSummary,
                        baseSource,
                        appliedSource: proposal.source,
                        firstChangedLine: Math.max(1, Math.min(index + 1, Math.max(1, after.length))),
                    };
                    syncScriptTab();
                } else {
                    state.buildReview = null;
                }
            })
            .catch((error: unknown) => {
                state.buildError = error instanceof Error ? error.message : 'Build authoring failed.';
            })
            .finally(() => {
                state.buildBusy = false;
                renderAll();
            });
    };

    /** Append a user message to the current persistent Chat document. */
    const appendToChat = (prompt: string, attachments: readonly WorkbenchStagedAttachmentReference[] = []): void => {
        if (!workbenchDocuments) {return;}
        const submittedText = prompt.trim();
        const submittedMode = state.composerMode;
        const submittedAttachmentIds = new Set(attachments.map((attachment) => attachment.attachmentId));
        let requestChatId = chatController.selectedChatId();
        if (requestChatId !== null) {chatController.clearSendError(composerDraftKey(requestChatId, submittedMode));}
        void resolveChatId()
            .then(async (chatId) => {
                requestChatId = chatId;
                const draftKey = composerDraftKey(chatId, submittedMode);
                const payloads: WorkbenchChatAttachmentPayload[] = [];
                for (const reference of attachments) {payloads.push(await attachmentStaging.resolve(reference));}
                return {chatId, draftKey, result: await chatController.append(chatId, prompt, payloads, draftKey)};
            })
            .then(({chatId, draftKey, result}) => {
                if (result === null) {
                    renderAll();
                    return;
                }
                rememberComposerInput(chatId, submittedMode, submittedText);
                const storedDraft = state.composerDrafts.get(draftKey);
                if (storedDraft?.trim() === submittedText) {setComposerDraftForKey(draftKey, '');}
                const retainedAttachments = (state.composerAttachmentDrafts.get(draftKey) ?? [])
                    .filter((attachment) => !submittedAttachmentIds.has(attachment.attachmentId));
                setComposerAttachmentsForKey(draftKey, retainedAttachments);
                for (const reference of attachments) {void attachmentStaging.release(reference).catch(() => undefined);}
                state.composerAttachmentError.delete(draftKey);
                opts.onWorkbenchActivityChange?.(true);
                if (chatController.selectedChatId() === chatId) {
                    acceptWorkbenchChat(result.chat, true);
                    if (state.composerMode === submittedMode && state.ui.composer.trim() === submittedText) {state.ui.composer = '';}
                }
                renderAll();
            })
            .catch(() => {
                if (requestChatId !== null) {
                    chatController.setSendError(composerDraftKey(requestChatId, submittedMode), 'The message could not be sent.');
                }
                renderAll();
            });
    };

    /** Add text to the currently running Agent turn through Pi steer(). */
    const amendCurrentChat = (prompt: string): void => {
        const chatId = chatController.selectedChatId();
        const text = prompt.trim();
        if (!workbenchDocuments || chatId === null || !text) {return;}
        const amendMode = state.composerMode;
        const amendKey = composerDraftKey(chatId, amendMode);
        const request = chatController.amend(chatId, text, amendKey);
        if (request === null) {return;}
        renderComposerHost();
        void request
            .then((result) => {
                if (result === null) {return;}
                if (chatController.selectedChatId() !== chatId) {return;}
                acceptWorkbenchChat(result.chat, true);
                rememberComposerInput(chatId, amendMode, text);
                if (state.composerMode === amendMode && state.ui.composer.trim() === text) {
                    state.ui.composer = '';
                    setComposerDraftForKey(amendKey, '');
                }
                opts.onWorkbenchActivityChange?.(true);
            })
            .finally(() => {renderAll();});
    };

    // Compat adapter for backend/product intents only. Shell-local document,
    // overlay and presentation actions stay on their dedicated shell owners.
    const commands: CommandPort = {
        ...opts.commands,
        startTask: (prompt: string) => {
            // Agent mode appends to the persistent Chat document through the
            // Workbench service when one is wired; the legacy startTask path
            // remains as the fallback only.
            if (workbenchDocuments && state.composerMode === 'agent') {
                appendToChat(prompt);
                activateDocument(CHAT_DOCUMENT_ID);
                return;
            }
            // A new instruction is a Chat turn: reveal the transcript (W6).
            opts.commands.startTask(prompt);
            activateDocument(CHAT_DOCUMENT_ID);
        },
        openTeach: () => {
            state.overlay = 'teach';
            state.paletteOpen = false;
            opts.commands.openTeach();
            renderAll();
        },
        openAnnotate: () => {
            state.overlay = 'annotate';
            state.paletteOpen = false;
            opts.commands.openAnnotate();
            renderAll();
        },
        openCurrentActivity: () => {
            opts.commands.openCurrentActivity();
            if (state.view.activity.kind === 'teach' || state.view.activity.kind === 'annotate') {
                state.overlay = state.view.activity.kind;
            }
            renderAll();
        },
        newTask: () => {
            state.ui.composer = '';
            state.ui.automationSaveOpen = false;
            state.ui.automationName = '';
            opts.commands.newTask();
            activateDocument(CHAT_DOCUMENT_ID);
        },
    };

    launcher.addEventListener('click', () => {
        openPanel();
    });

    let dragging = false;
    let dragStartX = 0;
    let dragStartWidth = 0;
    resizeHandle.addEventListener('pointerdown', (event: PointerEvent) => {
        if (state.collapsed) {
            return;
        }
        dragging = true;
        dragStartX = event.clientX;
        dragStartWidth = state.width;
        event.preventDefault();
    });
    const onPointerMove = (event: PointerEvent): void => {
        if (!dragging) {
            return;
        }
        const delta = dragStartX - event.clientX;
        state.width = clampWorkbenchWidth(dragStartWidth + delta);
        applyPanelWidth();
    };
    const onPointerUp = (): void => {
        if (!dragging) {
            return;
        }
        dragging = false;
        hasExplicitWidth = true;
        mutatePresentation((preferences) => rememberPresentationWidth(preferences, state.width));
    };
    const onWindowResize = (): void => {
        if (!hasExplicitWidth) {
            state.width = responsiveDefaultWidth();
        }
        applyPanelWidth();
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('resize', onWindowResize);

    const activeServiceRun = (): WorkbenchAutomationRun | undefined => {
        const active = findDocument(state.documents, state.documents.activeId);
        if (active?.kind !== 'run' || active.source !== 'service' || active.runId === undefined) {
            return undefined;
        }
        return state.serviceRuns.get(active.runId);
    };

    const onKeyDown = (event: KeyboardEvent): void => {
        if (state.collapsed) {
            return;
        }
        if (handleActiveContextMenuKeyDown(document, event)) {return;}
        if (event.isComposing) {return;}
        if (state.keybindingCapture) {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                state.keybindingCapture = null;
                state.keybindingError = null;
                renderGlobalOverlay();
                return;
            }
            const binding = keybindingFromKeyboardEvent(event);
            if (binding) {
                event.preventDefault();
                event.stopPropagation();
                const commandId = state.keybindingCapture;
                if (setKeybinding(commandId, binding)) {state.keybindingCapture = null;}
                renderAll();
            }
            return;
        }
        const path = event.composedPath();
        const editable = path.some((entry) => entry instanceof HTMLElement && (
            entry instanceof HTMLInputElement
            || entry instanceof HTMLTextAreaElement
            || entry instanceof HTMLSelectElement
            || entry.isContentEditable
            || entry.getAttribute('role') === 'textbox'
        ));
        if (event.key === 'Escape') {
            let handled = true;
            if (state.resourceClosePrompt) {
                state.resourceClosePrompt = null;
                renderGlobalOverlay();
            } else if (state.ui.stopArmed) {
                state.ui.stopArmed = false;
                if (state.ui.stopArmTimer !== null) {
                    clearTimeout(state.ui.stopArmTimer);
                    state.ui.stopArmTimer = null;
                }
                renderAll();
            } else if (state.ui.devConfirm) {
                state.ui.devConfirm = false;
                renderAll();
            } else if (state.ui.denyOpen) {
                state.ui.denyOpen = false;
                renderAll();
            } else if (state.menuOpen) {
                state.menuOpen = false;
                renderGlobalOverlay();
                restoreOverlayReturnFocus();
            } else if (state.paletteOpen) {
                state.paletteOpen = false;
                renderGlobalOverlay();
                restoreOverlayReturnFocus();
            } else if (state.overlay && state.view.activity.kind !== state.overlay) {
                state.overlay = null;
                renderAll();
            } else {
                handled = false;
            }
            if (handled) {
                event.preventDefault();
                event.stopPropagation();
            }
            return;
        }
        if (editable) {return;}
        const bindings = currentKeybindings();
        const run = activeServiceRun();
        if (matchesKeybinding(event, bindings['debug.runContinue'])) {
            event.preventDefault();
            if (run?.status === 'paused' && run.controls?.resume.supported) {
                workbenchActions.resumeRun(run.runId);
                return;
            }
            const active = findDocument(state.documents, state.documents.activeId);
            if (active?.kind === 'script' && state.view.connection === 'connected' && state.view.activity.kind === 'idle') {
                workbenchActions.runScriptBuffer();
            }
            return;
        }
        if (matchesKeybinding(event, bindings['debug.stop'])) {
            event.preventDefault();
            if (run && !isWorkbenchRunTerminal(run.status) && run.controls?.stop.supported) {
                workbenchActions.stopRun(run.runId);
            }
            return;
        }
        if (run?.status === 'paused' && run.controls) {
            if (matchesKeybinding(event, bindings['debug.stepOver']) && run.controls.stepOver.supported) {
                event.preventDefault();
                workbenchActions.stepOverRun(run.runId);
                return;
            }
            if (matchesKeybinding(event, bindings['debug.stepInto']) && run.controls.stepInto.supported) {
                event.preventDefault();
                workbenchActions.stepIntoRun(run.runId);
                return;
            }
            if (matchesKeybinding(event, bindings['debug.stepOut']) && run.controls.stepOut.supported) {
                event.preventDefault();
                workbenchActions.stepOutRun(run.runId);
                return;
            }
        }
        if (matchesKeybinding(event, bindings['workbench.quickOpen']) || matchesKeybinding(event, bindings['workbench.commandPalette'])) {
            event.preventDefault();
            captureOverlayReturnFocus();
            loadRecentRuns();
            state.paletteOpen = true;
            state.menuOpen = false;
            state.ui.paletteFilter = matchesKeybinding(event, bindings['workbench.commandPalette']) ? '>' : '';
            renderGlobalOverlay();
            return;
        }
        if (matchesKeybinding(event, bindings['workbench.previousDocument'])) {
            const previous = [...state.documents.mru].reverse().find((id) =>
                id !== state.documents.activeId && findDocument(state.documents, id) !== undefined);
            if (previous) {
                event.preventDefault();
                activateDocument(previous);
            }
            return;
        }
        if (matchesKeybinding(event, bindings['workbench.openScript'])) {
            event.preventDefault();
            activateDocument(SCRIPT_DOCUMENT_ID);
            return;
        }
        if (matchesKeybinding(event, bindings['workbench.openChat'])) {
            event.preventDefault();
            activateDocument(CHAT_DOCUMENT_ID);
            return;
        }
        if (matchesKeybinding(event, bindings['workbench.closeDocument'])) {
            event.preventDefault();
            workbenchActions.closeDocument(state.documents.activeId);
            return;
        }
    };
    document.addEventListener('keydown', onKeyDown, true);

    const setView = (view: WorkspaceProductView): void => {
        const restoreComposerFocus = composerHasFocus();
        const previousActivityKind = state.view.activity.kind;
        const previousAnnotateCanvasOpen = state.view.authoring?.annotate?.canvasOpen === true;
        const nextAnnotateCanvasOpen = view.authoring?.annotate?.canvasOpen === true;
        const enteringAnnotateCanvas = !previousAnnotateCanvasOpen && nextAnnotateCanvasOpen;
        const leavingAnnotateCanvas = previousAnnotateCanvasOpen && !nextAnnotateCanvasOpen;
        const wasCollapsed = state.collapsed;
        state.view = view;
        // Authoring overlays persist through the idle setup phase: they clear
        // only when the matching Activity resolves (activity ended) or a
        // different activity takes over — never on intermediate idle snapshots.
        if (view.activity.kind === 'teach' || view.activity.kind === 'annotate') {
            state.overlay = view.activity.kind;
        } else if (view.activity.kind !== 'idle') {
            state.overlay = null;
        } else if (state.overlay && previousActivityKind === state.overlay) {
            state.overlay = null;
        }
        if (enteringAnnotateCanvas && !wasCollapsed) {
            state.documentBeforeAnnotate = state.documents.activeId;
            state.annotateAutoCollapsed = true;
            collapsePanel();
            return;
        }
        if (leavingAnnotateCanvas && state.annotateAutoCollapsed) {
            const restore = state.documentBeforeAnnotate;
            state.annotateAutoCollapsed = false;
            state.documentBeforeAnnotate = undefined;
            syncDocuments(view);
            if (restore && findDocument(state.documents, restore)) {
                state.documents = { ...state.documents, activeId: restore };
            }
            openPanel();
            return;
        }
        syncDocuments(view);
        renderAll();
        if (restoreComposerFocus) {
            focusComposer();
        }
    };

    const setWorkbenchSnapshot = (snapshot: WorkbenchSnapshot): void => {
        snapshotRequestGeneration += 1;
        if (!applyWorkbenchSnapshot(snapshot)) {return;}
        if (chatController.selectedChatId() === null) {
            const chatId = snapshotChatId(snapshot);
            if (chatId !== null) {selectChat(chatId);}
        }
        if (chatController.selectedChatId() !== null) {
            const summary = snapshot.chats.find((chat) => chat.chatId === chatController.selectedChatId());
            if (summary !== undefined) {refreshChatFromSummary(summary);}
        }
        renderAll();
    };

    const setDeveloperEnabled = (enabled: boolean): void => {
        state.ui.devEnabled = enabled;
        state.ui.devConfirm = false;
        renderAll();
    };

    const loadPresentation = (): void => {
        if (!opts.presentation) {return;}
        void presentation.load().then(({preferences, hydrated}) => {
            if (!hydrated) {return;}
            if (preferences.width !== WORKBENCH_DEFAULT_WIDTH) {
                state.width = preferences.width;
                hasExplicitWidth = true;
            }
            state.composerMode = preferences.composerMode;
            state.composerDrafts = new Map(Object.entries(preferences.drafts));
            state.composerAttachmentDrafts = new Map(
                Object.entries(preferences.attachmentDrafts).map(([key, references]) => [key, [...references]]),
            );
            state.documents = applyTabPreferences(state.documents, preferences.tabs);
            const activeDocumentId = preferences.activeDocumentId;
            if (activeDocumentId && findDocument(state.documents, activeDocumentId)) {
                state.documents = {
                    ...state.documents,
                    activeId: activeDocumentId,
                    mru: [...state.documents.mru.filter((entry) => entry !== activeDocumentId), activeDocumentId],
                };
            }
            const snapshot = state.workbenchSnapshot;
            const preferredChatId = snapshot === null ? null : snapshotChatId(snapshot);
            if (preferredChatId !== null && preferredChatId !== chatController.selectedChatId()) {
                selectChat(preferredChatId);
                chatController.setLoading();
                loadChat(preferredChatId);
            }
            const selectedChatId = chatController.selectedChatId();
            if (selectedChatId !== null) {restoreComposerDraft(selectedChatId, state.composerMode);}
            applyPanelWidth();
            renderAll();
        }).catch(() => undefined);
    };

    const loadKeybindings = (): void => {
        if (!opts.keybindings) {return;}
        void keybindings.load().then(({hydrated}) => {
            if (hydrated) {renderAll();}
        }).catch(() => undefined);
    };

    const unmount = (): void => {
        if (state.ui.stopArmTimer !== null) {
            clearTimeout(state.ui.stopArmTimer);
        }
        document.removeEventListener('keydown', onKeyDown, true);
        shadow.removeEventListener('focusin', onPanelFocusIn);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('resize', onWindowResize);
        unmounted = true;
        unsubscribeLocaleStore?.();
        unsubscribeLocaleStore = null;
        for (const view of documentViews.values()) {view.destroy?.();}
        documentViews.clear();
        tabBarView?.destroy();
        paletteView?.destroy();
        settingsView?.destroy();
        host.remove();
    };

    syncDocuments(opts.view);
    if (opts.view.activity.kind === 'teach' || opts.view.activity.kind === 'annotate') {
        state.overlay = opts.view.activity.kind;
    }
    renderAll();
    if (state.menuOpen || opts.autoOpenModelSettingsWhenUnconfigured === true) {loadModelSettings();}
    loadPresentation();
    loadKeybindings();
    loadLocale();
    loadInitialWorkbench();

    return {
        setView,
        setWorkbenchSnapshot,
        setDeveloperEnabled,
        unmount,
        open: openPanel,
        close: collapsePanel,
    };
};
