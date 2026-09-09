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
    WorkbenchChatState,
    WorkbenchPageFactories,
    WorkbenchResourceState,
    WorkbenchRunMutationOperation,
    WorkbenchRunMutationState,
} from './context.js';
import type {SourceEditorInputElement} from './sourceEditor.js';
import type { CommandPort, ProductSurface, WorkspaceProductView } from "../contracts/product";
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
    applySourceEdit,
    isProgramDirty,
    unavailableProgramDocuments,
    type ProgramDocumentService,
    type ProgramDocumentState,
} from './programDocument.js';
import { interactionWaitingKind, isTerminalStatus } from './projection.js';
import {projectChatTurnMachine} from './chatMachine.js';
import {
    isWorkbenchRunTerminal,
    type WorkbenchAutomationRun,
    type WorkbenchChatAttachmentPayload,
    type WorkbenchChatDelta,
    type WorkbenchChatDocument,
    type WorkbenchChatSummary,
    type WorkbenchDocumentService,
    type WorkbenchResourceDocument,
    type WorkbenchRunControlResult,
    type WorkbenchRunSummary,
    type WorkbenchSnapshot,
} from './workbenchDocuments.js';
import { productStyles } from "../ui/styles";
import {handleActiveContextMenuKeyDown} from '../ui/contextMenu.js';
import type { RpaLanguageService } from "../contracts/language";
import {
    EMPTY_WORKBENCH_PRESENTATION,
    WORKBENCH_DEFAULT_WIDTH,
    WORKBENCH_MIN_WIDTH,
    clampWorkbenchWidth,
    forgetPresentationChatDrafts,
    rememberPresentationAttachmentDraft,
    rememberPresentationComposerMode,
    rememberPresentationDocument,
    rememberPresentationDraft,
    rememberPresentationWidth,
    withPresentationTabs,
    type WorkbenchPresentationPreferences,
    type WorkbenchPresentationStore,
} from './presentation.js';
import {
    WORKBENCH_KEYBINDING_DEFINITIONS,
    findKeybindingConflict,
    formatKeybinding,
    isBrowserReservedKeybinding,
    keybindingDefinition,
    keybindingFromKeyboardEvent,
    keyboardEventInitFromKeybinding,
    matchesKeybinding,
    resolveKeybindings,
    type WorkbenchKeybindingCommandId,
    type WorkbenchKeybindingOverrides,
    type WorkbenchKeybindingStore,
    type WorkbenchKeybindings,
} from './keybindings.js';

type ModelThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
type ScriptBreakpointState = Readonly<{enabled: boolean; condition?: string}>;
type ChatControlOperation = 'pausing' | 'resuming' | 'stopping';
type ChatControlPending = Readonly<{
    operation: ChatControlOperation;
    chatId: string;
    sessionId: string;
}>;
type ChatMutationState = Readonly<{pending: boolean; error?: string}>;
import {
    setUiLocale,
    uiText,
    type UiLocale,
} from "../ui/ui_locale";

const ROOT_ID = 'rpa-product-panel';

export type ProductUIOptions = {
    view: WorkspaceProductView;
    commands: CommandPort;
    /** Page implementations wired by the composition root (pages live in
     *  their own packages; the shell never imports them directly). */
    pages: WorkbenchPageFactories;
    initialWidth?: number;
    renderDeveloperSurface?: (root: HTMLElement) => void;
    now?: () => number;
    initialLocale?: UiLocale;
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
            provider?: string;
            model?: string;
            baseUrl?: string;
            thinkingLevel?: ModelThinkingLevel;
        }>>;
        save?: (input: Readonly<{provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: ModelThinkingLevel}>) => Promise<Readonly<{
            configured: boolean;
            credentialConfigured: boolean;
            provider?: string;
            model?: string;
            baseUrl?: string;
            thinkingLevel?: ModelThinkingLevel;
        }>>;
    }>;
    /** Extension-owned entry points may open the existing Settings surface directly. */
    initialModelSettingsOpen?: boolean;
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
    setLocale(locale: UiLocale): void;
    unmount(): void;
    open(): void;
    close(): void;
};

const noopHandle = (): ProductUIHandle => ({
    setView: () => undefined,
    setWorkbenchSnapshot: () => undefined,
    setDeveloperEnabled: () => undefined,
    setLocale: () => undefined,
    unmount: () => undefined,
    open: () => undefined,
    close: () => undefined,
});

type AuthoringOverlay = 'teach' | 'annotate';
type ChatScrollSlot = {
    scrollTop: number;
    follow: boolean;
    newActivity: boolean;
    fingerprint: string;
};

export const mountProductUI = (opts: ProductUIOptions): ProductUIHandle => {
    if (document.getElementById(ROOT_ID)) {
        return noopHandle();
    }

    // The redesigned IDE surface is English-only until localization can cover
    // the entire interaction vocabulary without mixed-language chrome.
    setUiLocale('en');
    const attachmentStaging = opts.attachmentStaging ?? createMemoryWorkbenchAttachmentStagingStore();

    const state: {
        view: WorkspaceProductView;
        ui: UiState;
        documents: WorkbenchDocumentsState;
        presentation: WorkbenchPresentationPreferences;
        keybindingOverrides: WorkbenchKeybindingOverrides;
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
        workbenchChat: WorkbenchChatState;
        workbenchSnapshot: WorkbenchSnapshot | null;
        composerDrafts: Map<string, string>;
        composerInputHistory: Map<string, string[]>;
        composerAttachmentDrafts: Map<string, WorkbenchStagedAttachmentReference[]>;
        composerAttachmentGenerations: Map<string, number>;
        composerAttachmentError: Map<string, string>;
        composerAttachmentBusy: Set<string>;
        chatScroll: Map<string, ChatScrollSlot>;
        resourceDocuments: Map<string, WorkbenchResourceState>;
        resourceClosePrompt: string | null;
        chatId: string | null;
        chatControlBusy: ChatControlPending | null;
        chatAmendBusy: Set<string>;
        chatAmendError: Map<string, string>;
        chatSendError: Map<string, string>;
        chatMutations: Map<string, ChatMutationState>;
        serviceRuns: Map<string, WorkbenchAutomationRun>;
        runMutations: Map<string, WorkbenchRunMutationState>;
        recentRuns: WorkbenchRunSummary[];
        runCompareTargets: Map<string, string>;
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
            saving: boolean;
            configured: boolean;
            credentialConfigured: boolean;
            provider: string;
            model: string;
            baseUrl: string;
            thinkingLevel: ModelThinkingLevel;
            dirty: boolean;
            error: string | null;
        };
    } = {
        view: opts.view,
        ui: createUiState(),
        documents: createDocumentsState(),
        presentation: EMPTY_WORKBENCH_PRESENTATION,
        keybindingOverrides: Object.freeze({}),
        keybindingCapture: null,
        keybindingError: null,
        width: clampWorkbenchWidth(opts.initialWidth ?? WORKBENCH_DEFAULT_WIDTH),
        collapsed: false,
        composerMode: 'agent',
        paletteOpen: false,
        menuOpen: opts.initialModelSettingsOpen === true,
        settingsQuery: '',
        overlayReturnFocus: null,
        overlay: null,
        annotateAutoCollapsed: false,
        script: null,
        scriptSelection: null,
        scriptBreakpoints: new Map(),
        scriptBusy: null,
        scriptError: null,
        pendingRunName: null,
        liveRunTaskId: null,
        historyRunTaskId: null,
        workbenchChat: opts.workbenchDocuments ? { status: 'loading' } : { status: 'disabled' },
        workbenchSnapshot: null,
        composerDrafts: new Map(),
        composerInputHistory: new Map(),
        composerAttachmentDrafts: new Map(),
        composerAttachmentGenerations: new Map(),
        composerAttachmentError: new Map(),
        composerAttachmentBusy: new Set(),
        chatScroll: new Map(),
        resourceDocuments: new Map(),
        resourceClosePrompt: null,
        chatId: null,
        chatControlBusy: null,
        chatAmendBusy: new Set(),
        chatAmendError: new Map(),
        chatSendError: new Map(),
        chatMutations: new Map(),
        serviceRuns: new Map(),
        runMutations: new Map(),
        recentRuns: [],
        runCompareTargets: new Map(),
        runStartError: null,
        buildBusy: false,
        buildError: null,
        buildReview: null,
        entityNotice: null,
        modelSettings: {
            loaded: false,
            loading: false,
            saving: false,
            configured: false,
            credentialConfigured: false,
            provider: 'openai-compatible',
            model: '',
            baseUrl: '',
            thinkingLevel: 'off',
            dirty: false,
            error: null,
        },
    };

    // Credential material exists only on an extension-owned surface that
    // supplies modelSettings.save. Ordinary content never receives or stores it.
    let trustedCredentialDraft = '';
    let modelSettingsInputGeneration = 0;
    let trustedCredentialGeneration = 0;

    let closeOthersQueue: string[] | null = null;
    let continueCloseOthersQueue: () => void = () => undefined;
    const now = opts.now ?? (() => Date.now());
    const programDocuments = opts.programDocuments ?? unavailableProgramDocuments();
    const workbenchDocuments = opts.workbenchDocuments ?? null;
    let activeChatSelectionGeneration = 0;
    const nextChatSelectionGeneration = (): number => {
        activeChatSelectionGeneration += 1;
        return activeChatSelectionGeneration;
    };
    const selectChat = (chatId: string | null): number => {
        const generation = nextChatSelectionGeneration();
        state.chatId = chatId;
        return generation;
    };
    let scriptDocumentEpoch = 0;
    let scriptSourceGeneration = 0;
    let scriptRequestGeneration = 0;
    type ScriptRequestToken = Readonly<{
        requestGeneration: number;
        documentEpoch: number;
        sourceGeneration: number;
        requestedAutomation?: string;
    }>;
    let requestedScriptAutomation: string | undefined;
    const beginScriptRequest = (requestedAutomation?: string): ScriptRequestToken => {
        requestedScriptAutomation = requestedAutomation;
        return {
            requestGeneration: ++scriptRequestGeneration,
            documentEpoch: scriptDocumentEpoch,
            sourceGeneration: scriptSourceGeneration,
            ...(requestedAutomation === undefined ? {} : {requestedAutomation}),
        };
    };
    const ownsScriptRequest = (token: ScriptRequestToken): boolean =>
        token.requestGeneration === scriptRequestGeneration
        && token.documentEpoch === scriptDocumentEpoch
        && token.requestedAutomation === requestedScriptAutomation;
    const ownsScriptSource = (token: ScriptRequestToken): boolean =>
        ownsScriptRequest(token) && token.sourceGeneration === scriptSourceGeneration;
    const applyScriptSourceEdit = (current: ProgramDocumentState, source: string): ProgramDocumentState => {
        const next = applySourceEdit(current, source);
        if (next !== current) {scriptSourceGeneration += 1;}
        state.script = next;
        return next;
    };
    const replaceScriptDocument = (document: ProgramDocumentState | null): void => {
        scriptDocumentEpoch += 1;
        scriptSourceGeneration += 1;
        scriptRequestGeneration += 1;
        state.script = document;
    };
    if (programDocuments.available && state.script === null) {
        const hydrationTarget = programDocuments.createDraft();
        replaceScriptDocument(hydrationTarget);
        if (hydrationTarget.automationName === undefined) {
            const hydrationRequestGeneration = scriptRequestGeneration;
            void programDocuments.loadDraft().then((document) => {
                if (state.script !== hydrationTarget || scriptRequestGeneration !== hydrationRequestGeneration) {return;}
                scriptSourceGeneration += 1;
                state.script = document;
                syncScriptTab();
                renderAll();
            }).catch(() => {
                if (state.script !== hydrationTarget || scriptRequestGeneration !== hydrationRequestGeneration) {return;}
                state.scriptError = 'The Untitled Script draft could not be restored.';
                renderAll();
            });
        }
    }

    // Persistent document views (spec §4.1): one stable root + in-place update
    // per open document. Normal state updates never destroy the active
    // document's DOM; only the underlying tab set can evict a view.
    const documentViews = new Map<string, DocumentView>();
    const bodyScrollByDocument = new Map<string, number>();
    let attachedViewId: string | null = null;
    let tabBarView: TabBarView | null = null;
    let paletteView: PaletteView | null = null;
    type SettingsView = Readonly<{root: HTMLElement; update(): void; destroy(): void}>;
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
    };

    const authoringLocked = (): boolean =>
        state.overlay !== null || state.view.reservation === 'teach' || state.view.reservation === 'annotate';

    const activeOverlay = (): AuthoringOverlay | null => {
        if (state.overlay) {
            return state.overlay;
        }
        if (state.view.reservation === 'teach') {
            return 'teach';
        }
        if (state.view.reservation === 'annotate') {
            return 'annotate';
        }
        return null;
    };

    type PresentationMutation = (preferences: WorkbenchPresentationPreferences) => WorkbenchPresentationPreferences;
    type TabPreferenceMutation = (preferences: WorkbenchTabPreferences) => WorkbenchTabPreferences;
    let presentationLoaded = opts.presentation === undefined;
    let pendingPresentationMutations: PresentationMutation[] = [];
    const persistPresentation = (): void => {
        if (!opts.presentation || !presentationLoaded) {return;}
        void opts.presentation.write(state.presentation).catch(() => undefined);
    };
    const mutatePresentation = (mutation: PresentationMutation): void => {
        state.presentation = mutation(state.presentation);
        if (!presentationLoaded) {
            pendingPresentationMutations.push(mutation);
            return;
        }
        persistPresentation();
    };
    const mutateTabPreferences = (mutation: TabPreferenceMutation): void => {
        mutatePresentation((preferences) => withPresentationTabs(preferences, mutation(preferences.tabs)));
    };
    const openPreferredDocument = (document: WorkbenchDocument): void => {
        mutateTabPreferences((preferences) => rememberOpenedTab(preferences, document.id));
        state.documents = applyTabPreferences(openDocument(state.documents, document), state.presentation.tabs);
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

    type KeybindingMutation = (overrides: WorkbenchKeybindingOverrides) => WorkbenchKeybindingOverrides;
    let keybindingsLoaded = opts.keybindings === undefined;
    let pendingKeybindingMutations: KeybindingMutation[] = [];
    const currentKeybindings = (): WorkbenchKeybindings => resolveKeybindings(state.keybindingOverrides);
    const persistKeybindings = (): void => {
        if (!opts.keybindings || !keybindingsLoaded) {return;}
        void opts.keybindings.write(state.keybindingOverrides).catch(() => undefined);
    };
    const mutateKeybindings = (mutation: KeybindingMutation): void => {
        state.keybindingOverrides = mutation(state.keybindingOverrides);
        if (!keybindingsLoaded) {
            pendingKeybindingMutations.push(mutation);
            return;
        }
        persistKeybindings();
    };
    const setKeybinding = (commandId: WorkbenchKeybindingCommandId, binding: string): boolean => {
        if (isBrowserReservedKeybinding(binding)) {
            state.keybindingError = `${formatKeybinding(binding)} is reserved by the browser.`;
            return false;
        }
        const conflict = findKeybindingConflict(currentKeybindings(), commandId, binding);
        if (conflict) {
            state.keybindingError = `${formatKeybinding(binding)} is already assigned to ${conflict.label}.`;
            return false;
        }
        const definition = keybindingDefinition(commandId);
        mutateKeybindings((current) => {
            const next = {...current};
            if (binding === definition.defaultBinding) {Reflect.deleteProperty(next, commandId);}
            else {next[commandId] = binding;}
            return Object.freeze(next);
        });
        state.keybindingError = null;
        return true;
    };
    const resetKeybinding = (commandId: WorkbenchKeybindingCommandId): void => {
        mutateKeybindings((current) => {
            const next = {...current};
            Reflect.deleteProperty(next, commandId);
            return Object.freeze(next);
        });
        state.keybindingCapture = null;
        state.keybindingError = null;
    };

    const syncDocuments = (view: WorkspaceProductView): void => {
        // Bind a just-started automation run to a live Run tab (spec §14). Only
        // runs started from this Workbench auto-open a tab; other agent turns
        // stay in the Chat transcript.
        if (state.pendingRunName && view.activeTask && view.reservation === 'task') {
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
            title: `Run: ${run.automation.name ?? run.automation.id}`,
            status: run.status,
            source: 'service',
            runId: run.runId,
        };
        if (rememberPresentation) {
            openPreferredDocument(document);
            return;
        }
        const preferredActiveId = state.presentation.activeDocumentId;
        state.documents = applyTabPreferences(openDocument(state.documents, document), state.presentation.tabs);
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

    let recentRunHistoryGeneration = 0;
    let recentRunOpenGeneration = 0;
    const loadRecentRuns = (): void => {
        if (!workbenchDocuments) {return;}
        const generation = ++recentRunHistoryGeneration;
        void workbenchDocuments.runHistory({limit: 25}).then((page) => {
            if (recentRunHistoryGeneration !== generation) {return;}
            state.recentRuns = [...page.items];
            if (state.paletteOpen) {renderGlobalOverlay();}
        }).catch(() => {
            if (recentRunHistoryGeneration !== generation) {return;}
            state.recentRuns = [];
            if (state.paletteOpen) {renderGlobalOverlay();}
        });
    };
    const openRecentServiceRun = (runId: string): void => {
        if (!workbenchDocuments) {
            commands.openHistoryTask(runId);
            return;
        }
        const generation = ++recentRunOpenGeneration;
        void workbenchDocuments.getRun(runId).then((run) => {
            if (recentRunOpenGeneration !== generation || run === null) {return;}
            bindServiceRun(run);
            renderAll();
        }).catch(() => undefined);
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
        state.chatControlBusy?.chatId === state.chatId ? state.chatControlBusy.operation : null;

    const chatMutationKey = (
        chatId: string | null,
        operation: WorkbenchChatMutationOperation,
        targetId?: string,
    ): string => operation === 'create'
        ? targetId ? `create:${targetId}` : 'create'
        : `${chatId ?? 'none'}:${operation}${targetId ? `:${targetId}` : ''}`;

    const chatMutationPending = (
        operation: WorkbenchChatMutationOperation,
        targetId?: string,
    ): boolean => {
        if (operation === 'create' && targetId === undefined) {
            return [...state.chatMutations.entries()].some(([key, mutation]) =>
                (key === 'create' || key.startsWith('create:')) && mutation.pending,
            );
        }
        return state.chatMutations.get(chatMutationKey(state.chatId, operation, targetId))?.pending === true;
    };

    const currentChatMutationErrors = (): string[] => {
        const prefix = state.chatId === null ? 'none:' : `${state.chatId}:`;
        return [...state.chatMutations.entries()]
            .filter(([key, mutation]) =>
                (key === 'create' || key.startsWith('create:') || key.startsWith(prefix))
                && !mutation.pending
                && mutation.error,
            )
            .map(([, mutation]) => mutation.error as string);
    };

    const beginChatMutation = (
        chatId: string | null,
        operation: WorkbenchChatMutationOperation,
        targetId?: string,
    ): string | null => {
        const key = chatMutationKey(chatId, operation, targetId);
        if (state.chatMutations.get(key)?.pending === true) {return null;}
        state.chatMutations.set(key, {pending: true});
        renderBody();
        return key;
    };

    const completeChatMutation = (key: string): void => {
        state.chatMutations.delete(key);
    };

    const failChatMutation = (key: string, error: unknown, fallback: string): void => {
        state.chatMutations.set(key, {
            pending: false,
            error: error instanceof Error ? error.message : fallback,
        });
        renderBody();
    };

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

    const chatControlConfirmedBySnapshot = (snapshot: WorkbenchSnapshot, pending: ChatControlPending): boolean => {
        const turn = snapshot.activeTurns.find((candidate) =>
            candidate.chatId === pending.chatId && candidate.sessionId === pending.sessionId,
        );
        if (turn === undefined) {return true;}
        return (pending.operation === 'pausing' && turn.state === 'paused')
            || (pending.operation === 'resuming' && turn.state === 'running')
            || (pending.operation === 'stopping' && turn.state === 'cancelled');
    };

    const applyWorkbenchSnapshot = (snapshot: WorkbenchSnapshot): boolean => {
        if (snapshot.workspace !== state.view.workspace) {return false;}
        state.workbenchSnapshot = snapshot;
        if (state.chatControlBusy !== null && chatControlConfirmedBySnapshot(snapshot, state.chatControlBusy)) {
            state.chatControlBusy = null;
        }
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
        turn.chatId === state.chatId && (turn.state === 'running' || turn.state === 'paused'));

    const activeChatTask = () => {
        const turn = activeChatTurn();
        const task = state.view.activeTask;
        return turn && task?.taskId === turn.sessionId ? task : undefined;
    };

    const activeChatTurnMachine = () => projectChatTurnMachine({
        ...(activeChatTurn() === undefined ? {} : {activeTurn: activeChatTurn()}),
        waitingForUser: activeChatTask()?.status === 'waiting_for_user',
        controlBusy: currentChatControlBusy(),
        blocks: state.workbenchChat.status === 'ready' ? state.workbenchChat.chat.blocks : [],
    });

    const composerDraftKey = (chatId: string, mode: ComposerMode): string => `${chatId}:${mode}`;
    const currentComposerDraftKey = (): string | null =>
        state.chatId === null ? null : composerDraftKey(state.chatId, state.composerMode);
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
        return key !== null && state.chatAmendBusy.has(key);
    };
    const currentChatAmendError = (): string | null => {
        const key = currentComposerDraftKey();
        return key === null ? null : state.chatAmendError.get(key) ?? null;
    };
    const currentChatSendError = (): string | null => {
        const key = currentComposerDraftKey();
        return key === null ? null : state.chatSendError.get(key) ?? null;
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
        const chatId = state.chatId;
        if (chatId === null) {return undefined;}
        const local = state.composerInputHistory.get(composerDraftKey(chatId, state.composerMode))?.at(-1);
        if (local) {return local;}
        if (state.composerMode !== 'agent' || state.workbenchChat.status !== 'ready' || state.workbenchChat.chat.chatId !== chatId) {
            return undefined;
        }
        for (let index = state.workbenchChat.chat.blocks.length - 1; index >= 0; index -= 1) {
            const block = state.workbenchChat.chat.blocks[index];
            if ((block.kind === 'user_message' || block.kind === 'user_amendment') && block.text.trim()) {
                return block.text.trim();
            }
        }
        return undefined;
    };
    const restorePreviousComposerInput = (): void => {
        if (state.ui.composer.length !== 0 || state.chatId === null) {return;}
        const previous = previousComposerInput();
        if (!previous) {return;}
        state.ui.composer = previous;
        setComposerDraftForKey(composerDraftKey(state.chatId, state.composerMode), previous);
        renderComposerHost();
    };
    const saveComposerDraft = (): void => {
        if (state.chatId !== null) {
            setComposerDraftForKey(composerDraftKey(state.chatId, state.composerMode), state.ui.composer);
        }
    };
    const restoreComposerDraft = (chatId: string, mode: ComposerMode): void => {
        state.ui.composer = state.composerDrafts.get(composerDraftKey(chatId, mode)) ?? '';
        const key = composerDraftKey(chatId, mode);
        state.composerAttachmentError.delete(key);
        state.chatAmendError.delete(key);
        state.chatSendError.delete(key);
    };

    const composerAttachments = (): readonly WorkbenchStagedAttachmentReference[] => {
        if (state.chatId === null) {return [] as const;}
        return state.composerAttachmentDrafts.get(composerDraftKey(state.chatId, state.composerMode)) ?? [];
    };

    const setComposerAttachmentsForKey = (key: string, attachments: readonly WorkbenchStagedAttachmentReference[]): void => {
        if (attachments.length === 0) {state.composerAttachmentDrafts.delete(key);}
        else {state.composerAttachmentDrafts.set(key, [...attachments]);}
        mutatePresentation((preferences) => rememberPresentationAttachmentDraft(preferences, key, attachments));
    };

    const setComposerAttachments = (attachments: readonly WorkbenchStagedAttachmentReference[]): void => {
        if (state.chatId === null) {return;}
        setComposerAttachmentsForKey(composerDraftKey(state.chatId, state.composerMode), attachments);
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
            ...[...state.chatAmendBusy].filter((key) => key.startsWith(prefix)),
            ...[...state.chatAmendError.keys()].filter((key) => key.startsWith(prefix)),
            ...[...state.chatSendError.keys()].filter((key) => key.startsWith(prefix)),
        ]);
        for (const key of keys) {
            state.composerDrafts.delete(key);
            state.composerInputHistory.delete(key);
            state.chatAmendBusy.delete(key);
            state.chatAmendError.delete(key);
            state.chatSendError.delete(key);
            retireComposerAttachmentKey(key);
        }
        for (const key of [...state.chatMutations.keys()]) {
            if (key.startsWith(prefix)) {state.chatMutations.delete(key);}
        }
        state.chatScroll.delete(chatId);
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
        if (files.length === 0 || state.chatId === null) {return;}
        const draftKey = composerDraftKey(state.chatId, state.composerMode);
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

    const chatScrollSlot = (chatId: string): ChatScrollSlot => {
        const existing = state.chatScroll.get(chatId);
        if (existing) {return existing;}
        const created: ChatScrollSlot = {scrollTop: 0, follow: true, newActivity: false, fingerprint: ''};
        state.chatScroll.set(chatId, created);
        return created;
    };
    const maxBodyScrollTop = (): number => Math.max(0, body.scrollHeight - body.clientHeight);
    const bodyAtBottom = (): boolean => maxBodyScrollTop() - body.scrollTop <= 24;
    const captureCurrentChatScroll = (): void => {
        const chatId = state.chatId;
        if (chatId === null || attachedViewId !== CHAT_DOCUMENT_ID) {return;}
        const slot = chatScrollSlot(chatId);
        slot.scrollTop = body.scrollTop;
        slot.follow = bodyAtBottom();
        if (slot.follow) {slot.newActivity = false;}
    };
    const acceptWorkbenchChat = (chat: WorkbenchChatDocument, forceFollow = false): void => {
        if (chat.chatId !== state.chatId) {return;}
        const slot = chatScrollSlot(chat.chatId);
        // The first load has no rendered Chat geometry yet. Capturing body
        // scroll at that point would interpret the initial scrollTop=0 as an
        // intentional upward anchor and disable the default bottom-follow.
        if (slot.fingerprint.length > 0) {
            captureCurrentChatScroll();
        }
        const fingerprint = JSON.stringify(chat.blocks);
        const changed = slot.fingerprint.length > 0 && slot.fingerprint !== fingerprint;
        if (forceFollow) {
            slot.follow = true;
            slot.newActivity = false;
        } else if (changed && !slot.follow) {
            slot.newActivity = true;
        }
        slot.fingerprint = fingerprint;
        state.workbenchChat = {status: 'ready', chat};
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
        const chatId = state.chatId;
        if (chatId === null) {return;}
        const slot = chatScrollSlot(chatId);
        if (slot.follow && slot.newActivity) {
            slot.newActivity = false;
            body.querySelector('[data-rpa-product-action="new-activity"]')?.remove();
        }
    });

    const chatLoadGenerations = new Map<string, number>();
    const nextChatLoadGeneration = (chatId: string): number => {
        const generation = (chatLoadGenerations.get(chatId) ?? 0) + 1;
        chatLoadGenerations.set(chatId, generation);
        return generation;
    };
    const loadChatFull = (chatId: string, generation: number): void => {
        if (!workbenchDocuments) {return;}
        void workbenchDocuments.getChat(chatId).then((chat) => {
            if (chatLoadGenerations.get(chatId) !== generation) {return;}
            if (state.chatId !== chatId) {return;}
            acceptWorkbenchChat(chat);
            renderAll();
        }).catch(() => {
            if (chatLoadGenerations.get(chatId) !== generation) {return;}
            if (state.chatId !== chatId) {return;}
            state.workbenchChat = { status: 'error', message: 'The conversation could not be loaded.' };
            renderAll();
        });
    };
    const loadChat = (chatId: string): void => {
        loadChatFull(chatId, nextChatLoadGeneration(chatId));
    };

    const upsertIndexed = <T>(
        source: readonly T[],
        upserts: readonly Readonly<{index: number; value: T}>[],
        identity: (value: T) => string,
    ): T[] => {
        const next = [...source];
        for (const upsert of upserts) {
            const key = identity(upsert.value);
            const existing = next.findIndex((value) => identity(value) === key);
            if (existing >= 0) {next.splice(existing, 1);}
            const target = Math.max(0, Math.min(upsert.index, next.length));
            next.splice(target, 0, upsert.value);
        }
        return next;
    };
    const applyChatDelta = (
        current: WorkbenchChatDocument,
        delta: WorkbenchChatDelta,
    ): WorkbenchChatDocument | null => {
        if (
            delta.status !== 'delta'
            || current.chatId !== delta.chatId
            || current.lastSeq === undefined
            || delta.afterSeq !== current.lastSeq
            || delta.lastSeq <= current.lastSeq
        ) {return null;}
        return {
            ...current,
            title: delta.title,
            updatedAt: delta.updatedAt,
            lastSeq: delta.lastSeq,
            activeBranchId: delta.activeBranchId,
            branches: upsertIndexed(
                current.branches ?? [],
                delta.branchUpserts.map((item) => ({index: item.index, value: item.branch})),
                (branch) => branch.branchId,
            ),
            turns: upsertIndexed(
                current.turns ?? [],
                delta.turnUpserts.map((item) => ({index: item.index, value: item.turn})),
                (turn) => turn.turnId,
            ),
            blocks: upsertIndexed(
                current.blocks,
                delta.blockUpserts.map((item) => ({index: item.index, value: item.block})),
                (block) => block.blockId,
            ),
        };
    };
    const refreshChatFromSummary = (summary: WorkbenchChatSummary): void => {
        if (!workbenchDocuments || state.chatId !== summary.chatId) {return;}
        const current = state.workbenchChat.status === 'ready' ? state.workbenchChat.chat : null;
        if (current?.chatId !== summary.chatId || current.lastSeq === undefined) {
            loadChat(summary.chatId);
            return;
        }
        if (summary.lastSeq <= current.lastSeq) {return;}

        const generation = nextChatLoadGeneration(summary.chatId);
        const fallback = (): void => {
            if (chatLoadGenerations.get(summary.chatId) !== generation) {return;}
            if (state.chatId !== summary.chatId) {return;}
            loadChatFull(summary.chatId, generation);
        };
        void workbenchDocuments.chatEvents(summary.chatId, current.lastSeq).then((delta) => {
            if (chatLoadGenerations.get(summary.chatId) !== generation) {return;}
            if (state.chatId !== summary.chatId) {return;}
            if (delta.status !== 'delta') {fallback(); return;}
            const latest = state.workbenchChat.status === 'ready' ? state.workbenchChat.chat : null;
            if (latest === null) {fallback(); return;}
            const next = applyChatDelta(latest, delta);
            if (next?.lastSeq === undefined || next.lastSeq < summary.lastSeq) {
                fallback();
                return;
            }
            acceptWorkbenchChat(next);
            renderAll();
        }).catch(fallback);
    };

    /** Restore presentation choice only while the Chat still exists. */
    const snapshotChatId = (snapshot: WorkbenchSnapshot): string | null => {
        const preferred = state.presentation.tabs.activeChatId;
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
        const selectionGeneration = nextChatSelectionGeneration();
        void fetchWorkbenchSnapshot().then((snapshot) => {
            if (snapshot === null) {return;}
            if (state.chatId !== null || activeChatSelectionGeneration !== selectionGeneration) {return;}
            applyWorkbenchSnapshot(snapshot);
            const chatId = snapshotChatId(snapshot);
            selectChat(chatId);
            if (chatId === null) {
                state.workbenchChat = { status: 'error', message: 'No conversation is available yet.' };
                renderAll();
                return;
            }
            if (presentationLoaded) {restoreComposerDraft(chatId, state.composerMode);}
            loadChat(chatId);
            for (const run of snapshot.runs) {
                if (!isWorkbenchRunTerminal(run.status)) {bindServiceRun(run, false);}
            }
            if (snapshot.runs.some((run) => !isWorkbenchRunTerminal(run.status))) {renderAll();}
        }).catch(() => {
            if (state.chatId !== null || activeChatSelectionGeneration !== selectionGeneration) {return;}
            state.workbenchChat = { status: 'error', message: 'The conversation could not be loaded.' };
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

    const loadModelSettings = (): void => {
        const service = opts.modelSettings;
        if (!service || state.modelSettings.loading || state.modelSettings.loaded) {return;}
        state.modelSettings.loading = true;
        state.modelSettings.error = null;
        void service.read().then((status) => {
            state.modelSettings = {
                ...state.modelSettings,
                loaded: true,
                loading: false,
                configured: status.configured,
                credentialConfigured: status.credentialConfigured,
                provider: status.provider ?? 'openai-compatible',
                model: status.model ?? '',
                baseUrl: status.baseUrl ?? '',
                thinkingLevel: status.thinkingLevel ?? 'off',
                dirty: false,
                error: null,
            };
            trustedCredentialDraft = '';
            renderGlobalOverlay();
        }).catch((error: unknown) => {
            state.modelSettings.loading = false;
            state.modelSettings.error = error instanceof Error ? error.message : 'Could not load model settings.';
            renderGlobalOverlay();
        });
    };

    const saveModelSettings = (): void => {
        const service = opts.modelSettings;
        const settings = state.modelSettings;
        if (!service?.save || settings.saving || !settings.model.trim() || !settings.baseUrl.trim()) {return;}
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
        settings.saving = true;
        settings.error = null;
        renderGlobalOverlay();
        void service.save(submitted).then((status) => {
            const latest = state.modelSettings;
            if (modelSettingsInputGeneration === inputGeneration) {
                state.modelSettings = {
                    ...latest,
                    saving: false,
                    loaded: true,
                    configured: status.configured,
                    credentialConfigured: status.credentialConfigured,
                    provider: status.provider ?? submitted.provider,
                    model: status.model ?? submitted.model,
                    baseUrl: status.baseUrl ?? submitted.baseUrl,
                    thinkingLevel: status.thinkingLevel ?? submitted.thinkingLevel,
                    dirty: false,
                    error: null,
                };
            } else {
                state.modelSettings = {
                    ...latest,
                    saving: false,
                    loaded: true,
                    configured: status.configured,
                    credentialConfigured: status.credentialConfigured,
                    dirty: true,
                    error: null,
                };
            }
            if (trustedCredentialGeneration === credentialGeneration) {trustedCredentialDraft = '';}
            renderGlobalOverlay();
        }).catch((error: unknown) => {
            const latest = state.modelSettings;
            latest.saving = false;
            if (modelSettingsInputGeneration === inputGeneration) {
                latest.error = error instanceof Error ? error.message : 'Could not save model settings.';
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
            // While the reservation is not yet held (setup), the overlay is
            // dismissible; once the activity owns the workspace, leaving goes
            // through the activity's own Stop/Discard actions.
            if (state.view.reservation !== overlay) {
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
                    if (state.menuOpen) {loadModelSettings();}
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

    const createSettingsView = (): SettingsView => {
        const menu = el('div', 'rpa-menu');
        menu.dataset.rpaProductMenu = 'true';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', 'Settings');
        const heading = el('div', 'rpa-settings-heading');
        heading.append(productIcon('settings'), el('span', 'rpa-settings-title', ['Settings']));
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'rpa-symbol-button';
        close.append(productIcon('close'));
        close.setAttribute('aria-label', 'Close Settings');
        close.addEventListener('click', () => {
            state.menuOpen = false;
            renderGlobalOverlay();
            restoreOverlayReturnFocus();
        });
        heading.append(close);
        menu.append(heading);
        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'rpa-settings-search';
        search.dataset.rpaProductField = 'settings-search';
        search.placeholder = 'Search settings';
        search.setAttribute('aria-label', 'Search settings');
        search.autocomplete = 'off';
        search.spellcheck = false;
        search.value = state.settingsQuery;
        menu.append(search);

        const section = el('section', 'rpa-settings-section');
        section.dataset.rpaSettingsSearch = 'model provider model id base url api key credential thinking reasoning connection';
        const modelTitle = el('h3', 'rpa-settings-section-title', ['Model']);
        const connection = muted('');
        const modelContent = el('div', 'rpa-settings-model-content');
        section.append(modelTitle, connection, modelContent);
        menu.append(section);

        const keybindingsSection = el('section', 'rpa-settings-section');
        keybindingsSection.dataset.rpaSettingsSearch = `keybindings keyboard shortcuts ${WORKBENCH_KEYBINDING_DEFINITIONS.map((definition) => `${definition.label} ${definition.category}`).join(' ')}`;
        keybindingsSection.append(el('h3', 'rpa-settings-section-title', ['Keybindings']));
        const keybindingRows = new Map<string, Readonly<{capture: HTMLButtonElement; reset: HTMLButtonElement}>>();
        for (const definition of WORKBENCH_KEYBINDING_DEFINITIONS) {
            const row = el('div', 'rpa-settings-keybinding-row');
            const copy = el('div', 'rpa-settings-toggle-copy');
            copy.append(
                el('span', 'rpa-settings-label', [definition.label]),
                el('span', 'rpa-settings-description', [definition.category]),
            );
            const capture = document.createElement('button');
            capture.type = 'button';
            capture.className = 'rpa-settings-keybinding';
            capture.dataset.rpaProductKeybinding = definition.id;
            capture.setAttribute('aria-label', `Change keybinding for ${definition.label}`);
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
            reset.setAttribute('aria-label', `Reset ${definition.label} keybinding`);
            reset.setAttribute('title', `Reset to ${formatKeybinding(definition.defaultBinding)}`);
            reset.append(productIcon('restart'));
            reset.addEventListener('click', () => {
                resetKeybinding(definition.id);
                renderAll();
            });
            row.append(copy, capture, reset);
            keybindingsSection.append(row);
            keybindingRows.set(definition.id, Object.freeze({capture, reset}));
        }
        const keybindingError = el('div', 'rpa-settings-error');
        keybindingError.hidden = true;
        keybindingsSection.append(keybindingError);
        menu.append(keybindingsSection);

        const advanced = el('section', 'rpa-settings-section');
        advanced.dataset.rpaSettingsSearch = 'advanced developer mode diagnostics session context cache token tool repair';
        advanced.append(el('h3', 'rpa-settings-section-title', ['Advanced']));
        const developerRow = el('div', 'rpa-settings-toggle-row');
        const developerCopy = el('div', 'rpa-settings-toggle-copy');
        developerCopy.append(
            el('span', 'rpa-settings-label', ['Developer mode']),
            el('span', 'rpa-settings-description', ['Show sanitized session, context, cache and Agent diagnostics.']),
        );
        const developerToggle = document.createElement('button');
        developerToggle.type = 'button';
        developerToggle.className = 'rpa-settings-toggle';
        developerToggle.setAttribute('role', 'switch');
        developerToggle.setAttribute('aria-label', 'Developer mode');
        developerToggle.append(el('span', 'rpa-settings-toggle-thumb'));
        developerToggle.addEventListener('click', () => {
            state.ui.devEnabled = !state.ui.devEnabled;
            state.ui.devConfirm = false;
            if (state.ui.devEnabled) {commands.openDeveloper();} else {commands.closeDeveloper();}
            renderAll();
        });
        developerRow.append(developerCopy, developerToggle);
        advanced.append(developerRow);
        menu.append(advanced);
        const noResults = el('div', 'rpa-settings-empty', ['No settings match your search.']);
        noResults.hidden = true;
        menu.append(noResults);

        type ModelVariant = 'unavailable' | 'loading' | 'readonly' | 'trusted';
        let modelVariant: ModelVariant | null = null;
        let modelInput: HTMLInputElement | null = null;
        let baseUrlInput: HTMLInputElement | null = null;
        let thinkingSelect: HTMLSelectElement | null = null;
        let credentialInput: HTMLInputElement | null = null;
        let credentialState: HTMLElement | null = null;
        let applyButton: HTMLButtonElement | null = null;
        let modelError: HTMLElement | null = null;

        const inputIsActive = (input: HTMLElement): boolean => {
            return (input.getRootNode() as Document | ShadowRoot).activeElement === input;
        };

        const field = (
            label: string,
            kind: 'text' | 'password',
            onInput: (value: string) => void,
        ): Readonly<{wrap: HTMLElement; input: HTMLInputElement}> => {
            const wrap = el('label', 'rpa-settings-field');
            wrap.append(el('span', 'rpa-settings-label', [label]));
            const input = document.createElement('input');
            input.type = kind;
            input.className = 'rpa-settings-input';
            input.autocomplete = kind === 'password' ? 'new-password' : 'off';
            input.spellcheck = false;
            input.addEventListener('input', () => {
                onInput(input.value);
                modelSettingsInputGeneration += 1;
                if (kind === 'password') {trustedCredentialGeneration += 1;}
                state.modelSettings.dirty = true;
                if (applyButton) {
                    applyButton.disabled = state.modelSettings.saving
                        || !state.modelSettings.model.trim()
                        || !state.modelSettings.baseUrl.trim();
                }
            });
            wrap.append(input);
            return Object.freeze({wrap, input});
        };

        const buildModelVariant = (variant: ModelVariant): void => {
            modelVariant = variant;
            modelInput = null;
            baseUrlInput = null;
            thinkingSelect = null;
            credentialInput = null;
            credentialState = null;
            applyButton = null;
            modelError = null;
            modelContent.replaceChildren();
            if (variant === 'unavailable') {
                modelContent.append(muted('Model settings are unavailable on this surface.'));
                return;
            }
            if (variant === 'loading') {
                modelContent.append(muted('Loading model settings…'));
                return;
            }
            if (variant === 'readonly') {
                const footer = el('div', 'rpa-settings-inline-state');
                credentialState = el('span', 'rpa-settings-credential-state');
                footer.append(
                    credentialState,
                    button('Open Model Settings', () => {commands.openModelSettings();}, 'ghost', {dataAction: 'open-model-settings'}),
                );
                modelContent.append(footer);
                return;
            }

            const modelField = field('Model ID', 'text', (value) => {state.modelSettings.model = value;});
            const baseField = field('Base URL', 'text', (value) => {state.modelSettings.baseUrl = value;});
            const thinkingWrap = el('label', 'rpa-settings-field');
            thinkingWrap.append(el('span', 'rpa-settings-label', ['Thinking']));
            const select = document.createElement('select');
            select.className = 'rpa-settings-input';
            select.dataset.rpaProductModelThinking = 'true';
            for (const level of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
                const option = document.createElement('option');
                option.value = level;
                option.textContent = level === 'off' ? 'Off' : level === 'xhigh' ? 'XHigh' : level === 'max' ? 'Max' : `${level[0].toUpperCase()}${level.slice(1)}`;
                select.append(option);
            }
            select.addEventListener('change', () => {
                state.modelSettings.thinkingLevel = select.value as ModelThinkingLevel;
                modelSettingsInputGeneration += 1;
                state.modelSettings.dirty = true;
            });
            thinkingWrap.append(select);
            const credentialField = field('API Key', 'password', (value) => {trustedCredentialDraft = value;});
            const footer = el('div', 'rpa-settings-inline-state');
            credentialState = el('span', 'rpa-settings-credential-state');
            const apply = document.createElement('button');
            apply.type = 'button';
            apply.className = 'rpa-symbol-button rpa-settings-apply';
            apply.append(productIcon('check'));
            apply.dataset.rpaProductAction = 'apply-model-settings';
            apply.setAttribute('aria-label', 'Apply model settings');
            apply.setAttribute('title', 'Apply model settings');
            apply.addEventListener('click', saveModelSettings);
            footer.append(credentialState, apply);
            modelError = el('div', 'rpa-settings-error');
            modelError.hidden = true;
            modelContent.append(modelField.wrap, baseField.wrap, thinkingWrap, credentialField.wrap, footer, modelError);
            modelInput = modelField.input;
            baseUrlInput = baseField.input;
            thinkingSelect = select;
            credentialInput = credentialField.input;
            applyButton = apply;
        };

        const applySettingsFilter = (): void => {
            const query = state.settingsQuery.trim().toLocaleLowerCase();
            let visible = 0;
            for (const candidate of [section, keybindingsSection, advanced]) {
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
            connection.textContent = `Agent connection: ${state.view.connection === 'connected' ? 'Connected' : 'Disconnected'}`;
            const variant: ModelVariant = !opts.modelSettings
                ? 'unavailable'
                : !state.modelSettings.loaded
                    ? 'loading'
                    : opts.modelSettings.save ? 'trusted' : 'readonly';
            if (variant !== modelVariant) {buildModelVariant(variant);}

            if (variant === 'readonly' && credentialState) {
                credentialState.textContent = state.modelSettings.credentialConfigured ? 'Credential configured' : 'Credential missing';
            } else if (variant === 'trusted' && modelInput && baseUrlInput && thinkingSelect && credentialInput && credentialState && applyButton && modelError) {
                if (!state.modelSettings.dirty) {
                    if (!inputIsActive(modelInput)) {modelInput.value = state.modelSettings.model;}
                    if (!inputIsActive(baseUrlInput)) {baseUrlInput.value = state.modelSettings.baseUrl;}
                    thinkingSelect.value = state.modelSettings.thinkingLevel;
                    if (!inputIsActive(credentialInput)) {credentialInput.value = trustedCredentialDraft;}
                }
                credentialState.textContent = state.modelSettings.credentialConfigured ? 'Credential stored locally' : 'API key required';
                applyButton.disabled = state.modelSettings.saving
                    || !state.modelSettings.model.trim()
                    || !state.modelSettings.baseUrl.trim();
                modelError.textContent = state.modelSettings.error ?? '';
                modelError.hidden = state.modelSettings.error === null;
            }

            const resolvedBindings = currentKeybindings();
            for (const definition of WORKBENCH_KEYBINDING_DEFINITIONS) {
                const row = keybindingRows.get(definition.id);
                if (!row) {continue;}
                const capturing = state.keybindingCapture === definition.id;
                row.capture.classList.toggle('rpa-settings-keybinding--capture', capturing);
                row.capture.textContent = capturing ? 'Press keys…' : formatKeybinding(resolvedBindings[definition.id]);
                row.reset.disabled = state.keybindingOverrides[definition.id] === undefined;
            }
            keybindingError.textContent = state.keybindingError ?? '';
            keybindingError.hidden = state.keybindingError === null;

            developerToggle.classList.toggle('rpa-settings-toggle--on', state.ui.devEnabled);
            developerToggle.dataset.rpaProductAction = state.ui.devEnabled ? 'disable-dev' : 'enable-dev';
            developerToggle.setAttribute('aria-checked', state.ui.devEnabled ? 'true' : 'false');

            if (!inputIsActive(search) && search.value !== state.settingsQuery) {search.value = state.settingsQuery;}
            applySettingsFilter();
        };

        update();
        return Object.freeze({root: menu, update, destroy: () => {menu.remove();}});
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

    const dispatchEditorShortcut = (
        commandId: 'editor.goToDefinition' | 'editor.findReferences' | 'editor.rename',
    ): void => {
        state.paletteOpen = false;
        renderGlobalOverlay();
        queueMicrotask(() => {
            const editor = body.querySelector('.rpa-editor-input');
            if (!(editor instanceof HTMLElement)) {return;}
            editor.focus({preventScroll: true});
            const shortcut = keyboardEventInitFromKeybinding(currentKeybindings()[commandId]);
            editor.dispatchEvent(new KeyboardEvent('keydown', {
                bubbles: true,
                cancelable: true,
                ...shortcut,
            }));
        });
    };

    const renderGlobalOverlay = (): void => {
        if (!state.menuOpen) {
            state.keybindingCapture = null;
            state.keybindingError = null;
        }
        if (!state.paletteOpen && !state.menuOpen && !state.resourceClosePrompt) {
            globalOverlayHost.replaceChildren();
            return;
        }
        let backdrop = globalOverlayHost.querySelector<HTMLElement>(':scope > .rpa-global-overlay-backdrop');
        if (!backdrop) {
            backdrop = el('div', 'rpa-global-overlay-backdrop');
            backdrop.dataset.rpaProductOverlayBackdrop = 'true';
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
                    title: chat.chatId === state.chatId && state.workbenchChat.status === 'ready'
                        ? state.workbenchChat.chat.title
                        : chat.title,
                    active: chat.chatId === state.chatId,
                })),
                runs: workbenchDocuments
                    ? state.recentRuns.map((run) => ({
                        runId: run.runId,
                        title: run.automation.name ?? run.automation.id,
                        endedAt: run.endedAt ?? run.startedAt,
                    }))
                    : state.view.history.map((entry) => ({
                        runId: entry.taskId,
                        title: entry.title,
                        endedAt: entry.endedAt,
                    })),
                rerender: renderGlobalOverlay,
                now,
                actions: {
                    openChat: (chatId) => { workbenchActions.switchChat(chatId); },
                    openAutomation: (name) => { workbenchActions.openAutomation(name); },
                    openResource: (kind, name) => { workbenchActions.openResource(kind, name); },
                    openRecentRun: (taskId) => { workbenchActions.openRecentRun(taskId); },
                    openTeach: () => { commands.openTeach(); },
                    openAnnotate: () => { commands.openAnnotate(); },
                    openSettings: () => {
                        state.paletteOpen = false;
                        state.menuOpen = true;
                        loadModelSettings();
                        renderGlobalOverlay();
                    },
                    newDraft: programDocuments.available
                        ? () => {
                              state.paletteOpen = false;
                              workbenchActions.createDraft();
                          }
                        : undefined,
                    ...(hasLanguageEditor ? {
                        goToDefinition: () => {dispatchEditorShortcut('editor.goToDefinition');},
                        findReferences: () => {dispatchEditorShortcut('editor.findReferences');},
                        renameSymbol: () => {dispatchEditorShortcut('editor.rename');},
                        expandSelection: () => {
                            state.paletteOpen = false;
                            renderGlobalOverlay();
                            queueMicrotask(() => {
                                const editor = body.querySelector('.rpa-editor-input');
                                if (!(editor instanceof HTMLElement)) {return;}
                                editor.focus({preventScroll: true});
                                editor.dispatchEvent(new KeyboardEvent('keydown', {
                                    key: 'ArrowRight', altKey: true, shiftKey: true, bubbles: true, cancelable: true,
                                }));
                            });
                        },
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
            const menu = renderMenu();
            if (backdrop.firstElementChild !== menu) {backdrop.replaceChildren(menu);}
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
        opts.renderDeveloperSurface?.(surfaceRoot);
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
        scriptDocumentEpoch,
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
        programDocuments,
        ...(opts.languageService ? {languageService: opts.languageService} : {}),
        scriptBusy: state.scriptBusy,
        scriptError: state.scriptError,
        workbenchChat: state.workbenchChat,
        chatId: state.chatId,
        chatIds: (state.workbenchSnapshot?.chats ?? []).map((chat) => chat.chatId),
        ...(activeChatTurn() === undefined ? {} : {activeChatTurn: activeChatTurn()}),
        chatTurnMachine: activeChatTurnMachine(),
        chatControlBusy: currentChatControlBusy(),
        chatMutations: {
            pending: chatMutationPending,
            errors: currentChatMutationErrors(),
        },
        chatNewActivity: state.chatId === null ? false : chatScrollSlot(state.chatId).newActivity,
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
        if (active.kind === 'chat' && state.chatId !== null) {
            const slot = chatScrollSlot(state.chatId);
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
        ...(workbenchDocuments && state.chatId !== null ? {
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
            if (state.chatId !== null) {
                restoreComposerDraft(state.chatId, mode);
            }
            renderComposerHost();
        },
        openSettings: () => {
            captureOverlayReturnFocus();
            state.menuOpen = true;
            state.paletteOpen = false;
            loadModelSettings();
            renderGlobalOverlay();
        },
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
        launcher.append(productIcon('script'));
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

    const clearChatControl = (pending: ChatControlPending): void => {
        if (state.chatControlBusy !== pending) {return;}
        state.chatControlBusy = null;
        renderAll();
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

    let resourceGenerationCounter = 0;
    const resourceLoadGenerations = new Map<string, number>();
    const resourceMutationGenerations = new Map<string, number>();
    const resourceClosingGenerations = new Map<string, number>();
    const nextResourceGeneration = (): number => ++resourceGenerationCounter;
    const beginResourceLoad = (id: string): number => {
        const generation = nextResourceGeneration();
        resourceLoadGenerations.set(id, generation);
        return generation;
    };
    const resourceLoadOwned = (id: string, generation: number): boolean =>
        resourceLoadGenerations.get(id) === generation;
    const currentResourceMutation = (id: string): number => resourceMutationGenerations.get(id) ?? 0;
    const markResourceMutation = (id: string): number => {
        const generation = nextResourceGeneration();
        resourceMutationGenerations.set(id, generation);
        return generation;
    };
    const beginResourceClose = (id: string): number => {
        const generation = nextResourceGeneration();
        resourceClosingGenerations.set(id, generation);
        return generation;
    };
    const resourceCloseOwned = (id: string, generation: number): boolean =>
        resourceClosingGenerations.get(id) === generation;
    const clearResourceClose = (id: string, generation: number): void => {
        if (resourceCloseOwned(id, generation)) {resourceClosingGenerations.delete(id);}
    };
    const retireResourceIdentity = (id: string): void => {
        resourceLoadGenerations.set(id, nextResourceGeneration());
        resourceMutationGenerations.set(id, nextResourceGeneration());
        resourceClosingGenerations.delete(id);
        state.resourceDocuments.delete(id);
    };
    const migrateResourceGeneration = (map: Map<string, number>, id: string, newId: string): void => {
        const generation = map.get(id);
        map.set(id, nextResourceGeneration());
        if (generation !== undefined) {map.set(newId, generation);}
    };
    const mergeLatestResourceDraft = (
        backend: WorkbenchResourceDocument,
        latest: Extract<WorkbenchResourceState, {status: 'ready'}>,
    ): WorkbenchResourceDocument => {
        if (backend.edit.kind !== 'dsl_source'
            || latest.document.edit.kind !== 'dsl_source'
            || latest.document.draftSource === undefined) {return backend;}
        return {
            ...backend,
            draftSource: latest.document.draftSource,
            dirty: latest.document.dirty,
            diagnostics: latest.document.diagnostics,
            saveConflict: latest.document.saveConflict,
        };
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
        state.documents = applyTabPreferences(renamed, state.presentation.tabs);
        mutatePresentation((preferences) => rememberPresentationDocument(preferences, state.documents.activeId));
        const resourceState = state.resourceDocuments.get(id);
        if (resourceState) {
            state.resourceDocuments.delete(id);
            state.resourceDocuments.set(newId, resourceState);
        }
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
        migrateResourceGeneration(resourceLoadGenerations, id, newId);
        migrateResourceGeneration(resourceMutationGenerations, id, newId);
        const closingGeneration = resourceClosingGenerations.get(id);
        if (closingGeneration !== undefined) {
            resourceClosingGenerations.delete(id);
            resourceClosingGenerations.set(newId, closingGeneration);
        }
        return newId;
    };

    const validateResourceDraft = async (id: string, source: string): Promise<WorkbenchResourceDocument | null> => {
        const current = state.resourceDocuments.get(id);
        if (!workbenchDocuments || current?.status !== 'ready' || current.document.edit.kind !== 'dsl_source') {return null;}
        try {
            const updated = await workbenchDocuments.updateResourceDraft(current.document.documentId, source);
            const document = await workbenchDocuments.validateResource(updated.documentId);
            const latest = state.resourceDocuments.get(id);
            if (latest?.status === 'ready' && latest.document.draftSource === source) {
                state.resourceDocuments.set(id, {...latest, document, error: undefined});
                syncResourceTab(id, document);
                renderTabs();
            }
            return document;
        } catch (error) {
            const latest = state.resourceDocuments.get(id);
            if (latest?.status === 'ready' && latest.document.draftSource === source) {
                state.resourceDocuments.set(id, {
                    ...latest,
                    error: error instanceof Error ? error.message : 'Validation failed.',
                });
            }
            return null;
        }
    };

    const saveResourceDraft = async (id: string, source: string): Promise<WorkbenchResourceDocument | null> => {
        const current = state.resourceDocuments.get(id);
        if (!workbenchDocuments || current?.status !== 'ready' || current.document.edit.kind !== 'dsl_source') {return null;}
        try {
            const updated = await workbenchDocuments.updateResourceDraft(current.document.documentId, source);
            const result = await workbenchDocuments.saveResource(updated.documentId);
            const latest = state.resourceDocuments.get(id);
            if (latest?.status === 'ready' && latest.document.draftSource === source) {
                state.resourceDocuments.set(id, {
                    status: 'ready',
                    document: result.document,
                    ...(result.ok && result.document.draftSource !== undefined
                        ? {savedSource: result.document.draftSource}
                        : {savedSource: latest.savedSource}),
                    busy: null,
                    ...(result.ok ? {} : {
                        error: result.code === 'ERR_RESOURCE_CONFLICT'
                            ? 'This resource changed on disk. Reload before saving.'
                            : result.code === 'ERR_RESOURCE_INVALID'
                                ? 'Fix validation errors before saving.'
                                : 'The resource could not be saved.',
                    }),
                });
                syncResourceTab(id, result.document);
                renderTabs();
            }
            return result.document;
        } catch (error) {
            const latest = state.resourceDocuments.get(id);
            if (latest?.status === 'ready' && latest.document.draftSource === source) {
                state.resourceDocuments.set(id, {
                    ...latest,
                    error: error instanceof Error ? error.message : 'Saving failed.',
                });
            }
            return null;
        }
    };

    const renameResource = (id: string, rawName: string): void => {
        const current = state.resourceDocuments.get(id);
        const tab = findDocument(state.documents, id);
        if (!workbenchDocuments || current?.status !== 'ready' || tab?.kind !== 'resource' || current.busy !== null || resourceClosingGenerations.has(id)) {return;}
        const newName = rawName.trim();
        if (!newName) {
            state.resourceDocuments.set(id, {...current, error: 'Resource name cannot be empty.'});
            renderAll();
            return;
        }
        if (newName === current.document.name) {return;}
        const targetId = resourceDocumentId(tab.resourceKind, newName);
        if (targetId !== id && findDocument(state.documents, targetId)) {
            state.resourceDocuments.set(id, {...current, error: 'A resource with that name is already open.'});
            renderAll();
            return;
        }
        const loadGeneration = resourceLoadGenerations.get(id) ?? 0;
        const mutationGeneration = currentResourceMutation(id);
        state.resourceDocuments.set(id, {...current, busy: 'renaming', error: undefined});
        renderAll();
        void workbenchDocuments.renameResource(current.document.documentId, newName).then((result) => {
            if (!resourceLoadOwned(id, loadGeneration)) {return;}
            const latest = state.resourceDocuments.get(id);
            if (latest?.status !== 'ready') {return;}
            const mutationChanged = currentResourceMutation(id) !== mutationGeneration;
            if (!result.ok) {
                state.resourceDocuments.set(id, {
                    ...latest,
                    document: mutationChanged ? latest.document : result.document,
                    busy: null,
                    error: result.code === 'ERR_RESOURCE_DIRTY'
                        ? 'Save or discard changes before renaming.'
                        : result.code === 'ERR_RESOURCE_CONFLICT'
                            ? 'The resource changed or the target name already exists.'
                            : 'The resource name is invalid or its references cannot be rewritten safely.',
                });
                renderAll();
                return;
            }
            const document = mutationChanged ? mergeLatestResourceDraft(result.document, latest) : result.document;
            state.resourceDocuments.set(id, {
                status: 'ready',
                document,
                ...(result.document.draftSource === undefined ? {} : {savedSource: result.document.draftSource}),
                busy: null,
            });
            const migratedId = migrateResourceIdentity(id, document);
            if (!migratedId) {
                state.resourceDocuments.set(id, {
                    status: 'ready',
                    document,
                    ...(result.document.draftSource === undefined ? {} : {savedSource: result.document.draftSource}),
                    busy: null,
                    error: 'The resource was renamed, but its open tab could not be reidentified.',
                });
            }
            renderAll();
        }).catch((error: unknown) => {
            if (!resourceLoadOwned(id, loadGeneration)) {return;}
            const latest = state.resourceDocuments.get(id);
            if (latest?.status === 'ready') {
                state.resourceDocuments.set(id, {
                    ...latest,
                    busy: null,
                    error: error instanceof Error ? error.message : 'The resource could not be renamed.',
                });
            }
            renderAll();
        });
    };

    const reattachResourceAfterInterruptedClose = async (
        id: string,
        tab: Extract<WorkbenchDocument, {kind: 'resource'}>,
        closeGeneration: number,
    ): Promise<void> => {
        if (!workbenchDocuments) {return;}
        const kind = tab.resourceKind;
        if (kind !== 'procedure' && kind !== 'recovery' && kind !== 'page_knowledge') {return;}
        const loadGeneration = beginResourceLoad(id);
        let reopened: WorkbenchResourceDocument;
        try {
            reopened = await workbenchDocuments.openResource(kind, tab.name);
        } catch (error) {
            if (!resourceCloseOwned(id, closeGeneration)) {return;}
            const latest = state.resourceDocuments.get(id);
            clearResourceClose(id, closeGeneration);
            closeOthersQueue = null;
            if (latest?.status === 'ready') {
                state.resourceDocuments.set(id, {
                    ...latest,
                    error: error instanceof Error
                        ? `The resource was closed but could not be re-opened: ${error.message}`
                        : 'The resource was closed but could not be re-opened.',
                });
            }
            renderAll();
            return;
        }
        const stillOwned = (): boolean =>
            resourceCloseOwned(id, closeGeneration)
            && resourceLoadOwned(id, loadGeneration)
            && findDocument(state.documents, id)?.kind === 'resource';
        if (!stillOwned()) {
            void workbenchDocuments.closeResource(reopened.documentId, true).catch(() => undefined);
            return;
        }
        const persistedSource = reopened.draftSource;
        let attached = reopened;
        let attachError: string | undefined;
        const beforeAttach = state.resourceDocuments.get(id);
        if (beforeAttach?.status === 'ready'
            && beforeAttach.document.edit.kind === 'dsl_source'
            && reopened.edit.kind === 'dsl_source'
            && beforeAttach.document.draftSource !== undefined
            && beforeAttach.document.draftSource !== reopened.draftSource) {
            try {
                attached = await workbenchDocuments.updateResourceDraft(reopened.documentId, beforeAttach.document.draftSource);
            } catch (error) {
                attachError = error instanceof Error ? error.message : 'The newer draft could not be reattached.';
            }
        }
        if (!stillOwned()) {
            void workbenchDocuments.closeResource(reopened.documentId, true).catch(() => undefined);
            return;
        }
        const latest = state.resourceDocuments.get(id);
        if (latest?.status !== 'ready') {
            void workbenchDocuments.closeResource(reopened.documentId, true).catch(() => undefined);
            clearResourceClose(id, closeGeneration);
            return;
        }
        const document = mergeLatestResourceDraft(attached, latest);
        state.resourceDocuments.set(id, {
            status: 'ready',
            document,
            ...(persistedSource === undefined ? {} : {savedSource: persistedSource}),
            busy: null,
            ...(attachError ? {error: `The resource was re-opened, but the newer draft could not be synchronized: ${attachError}`} : {}),
        });
        state.resourceClosePrompt = null;
        clearResourceClose(id, closeGeneration);
        closeOthersQueue = null;
        syncResourceTab(id, document);
        renderAll();
    };

    const closeResourceTab = (id: string, discardChanges: boolean): void => {
        const current = state.resourceDocuments.get(id);
        const tab = findDocument(state.documents, id);
        if (!workbenchDocuments || current?.status !== 'ready' || tab?.kind !== 'resource' || resourceClosingGenerations.has(id)) {return;}
        const loadGeneration = resourceLoadGenerations.get(id) ?? 0;
        const mutationGeneration = currentResourceMutation(id);
        const closeGeneration = beginResourceClose(id);
        void workbenchDocuments.closeResource(current.document.documentId, discardChanges).then((closed) => {
            if (!resourceCloseOwned(id, closeGeneration) || !resourceLoadOwned(id, loadGeneration)) {return;}
            const latest = state.resourceDocuments.get(id);
            if (!closed.ok) {
                clearResourceClose(id, closeGeneration);
                if (latest?.status === 'ready') {
                    state.resourceDocuments.set(id, {
                        ...latest,
                        error: 'Save or discard the current changes before closing.',
                    });
                }
                renderGlobalOverlay();
                return;
            }
            if (currentResourceMutation(id) !== mutationGeneration) {
                void reattachResourceAfterInterruptedClose(id, tab, closeGeneration);
                return;
            }
            state.resourceClosePrompt = null;
            clearResourceClose(id, closeGeneration);
            retireResourceIdentity(id);
            const closedTab = closeDocument(state.documents, id);
            if (closedTab.ok) {
                state.documents = closedTab.state;
                mutatePresentation((preferences) => rememberPresentationDocument(preferences, state.documents.activeId));
            }
            if (closeOthersQueue !== null) {continueCloseOthersQueue();}
            else {renderAll();}
        }).catch((error: unknown) => {
            if (!resourceCloseOwned(id, closeGeneration) || !resourceLoadOwned(id, loadGeneration)) {return;}
            closeOthersQueue = null;
            const latest = state.resourceDocuments.get(id);
            clearResourceClose(id, closeGeneration);
            if (latest?.status === 'ready') {
                state.resourceDocuments.set(id, {
                    ...latest,
                    error: error instanceof Error ? error.message : 'The resource could not be closed.',
                });
            }
            renderGlobalOverlay();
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
                retireResourceIdentity(id);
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
        const editor = view?.root.querySelector<HTMLElement>('[data-rpa-product-field="script-source"]') as SourceEditorInputElement | null;
        if (!editor) {return;}
        const offsetAt = (line: number, column: number): number => {
            const lines = editor.value.split('\n');
            const row = Math.max(1, Math.min(line, lines.length));
            let offset = 0;
            for (let index = 0; index < row - 1; index += 1) {
                offset += (lines[index]?.length ?? 0) + 1;
            }
            return offset + Math.max(0, Math.min(column - 1, lines[row - 1]?.length ?? 0));
        };
        const start = offsetAt(location.line, location.column);
        const end = Math.max(start, offsetAt(location.endLine, location.endColumn));
        editor.focus({preventScroll: true});
        editor.setSelectionRange(start, end);
        editor.scrollTop = Math.max(0, (location.line - 3) * 20);
        editor.dispatchEvent(new Event('scroll'));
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
            state.scriptError = `Run source belongs to ${automationName}. Save or discard the current Script edits before opening it.`;
            activateDocument(SCRIPT_DOCUMENT_ID);
            return;
        }
        if (!programDocuments.available) {
            state.scriptError = `Run source belongs to ${automationName}, but that Automation source is unavailable.`;
            activateDocument(SCRIPT_DOCUMENT_ID);
            return;
        }
        const request = beginScriptRequest(automationName);
        state.scriptBusy = 'reloading';
        state.scriptError = null;
        renderAll();
        void programDocuments.openProgram(automationName).then((document) => {
            if (!ownsScriptRequest(request)) {return;}
            state.scriptBusy = null;
            if (!ownsScriptSource(request)) {
                renderAll();
                return;
            }
            state.ui.automationName = '';
            replaceScriptDocument(document);
            syncScriptTab();
            activateAndFocus();
        }).catch(() => {
            if (!ownsScriptRequest(request)) {return;}
            state.scriptBusy = null;
            if (request.sourceGeneration === scriptSourceGeneration) {
                state.scriptError = `The Run source Automation ${automationName} could not be opened.`;
            }
            activateDocument(SCRIPT_DOCUMENT_ID);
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
            const request = beginScriptRequest(name);
            state.scriptBusy = null;
            state.scriptError = null;
            void programDocuments.openProgram(name).then((document) => {
                if (!ownsScriptSource(request)) {return;}
                state.ui.automationName = '';
                replaceScriptDocument(document);
                syncScriptTab();
                state.documents = { ...state.documents, activeId: SCRIPT_DOCUMENT_ID };
                renderAll();
            }).catch(() => {
                if (!ownsScriptSource(request)) {return;}
                state.scriptError = 'The automation source could not be loaded.';
                renderAll();
            });
            state.documents = { ...state.documents, activeId: SCRIPT_DOCUMENT_ID };
            renderAll();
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
            if (workbenchDocuments && (kind === 'procedure' || kind === 'recovery' || kind === 'page_knowledge')) {
                const loadGeneration = beginResourceLoad(id);
                state.resourceDocuments.set(id, {status: 'loading'});
                void workbenchDocuments.openResource(kind, name).then((document) => {
                    if (!resourceLoadOwned(id, loadGeneration) || findDocument(state.documents, id)?.kind !== 'resource') {return;}
                    state.resourceDocuments.set(id, {
                        status: 'ready',
                        document,
                        ...(document.draftSource === undefined ? {} : {savedSource: document.draftSource}),
                        busy: null,
                    });
                    syncResourceTab(id, document);
                    renderAll();
                }).catch((error: unknown) => {
                    if (!resourceLoadOwned(id, loadGeneration) || findDocument(state.documents, id)?.kind !== 'resource') {return;}
                    state.resourceDocuments.set(id, {
                        status: 'error',
                        message: error instanceof Error ? error.message : 'The resource could not be loaded.',
                    });
                    renderAll();
                });
            }
            renderAll();
        },
        editResourceSource: (id, source) => {
            const current = state.resourceDocuments.get(id);
            if (current?.status !== 'ready' || current.document.edit.kind !== 'dsl_source') {return;}
            if (current.document.draftSource !== source) {markResourceMutation(id);}
            const document: WorkbenchResourceDocument = {
                ...current.document,
                draftSource: source,
                dirty: source !== current.savedSource,
                diagnostics: [],
                saveConflict: null,
            };
            state.resourceDocuments.set(id, {...current, document, error: undefined});
            syncResourceTab(id, document);
            renderTabs();
        },
        validateResource: (id) => {
            const current = state.resourceDocuments.get(id);
            if (!workbenchDocuments || current?.status !== 'ready' || current.busy !== null || current.document.draftSource === undefined) {return;}
            state.resourceDocuments.set(id, {...current, busy: 'validating', error: undefined});
            renderAll();
            void workbenchDocuments.updateResourceDraft(current.document.documentId, current.document.draftSource)
                .then((updated) => workbenchDocuments.validateResource(updated.documentId))
                .then((document) => {
                    state.resourceDocuments.set(id, {...current, document, busy: null, error: undefined});
                    renderAll();
                }).catch((error: unknown) => {
                    state.resourceDocuments.set(id, {...current, busy: null, error: error instanceof Error ? error.message : 'Validation failed.'});
                    renderAll();
                });
        },
        saveResource: (id) => {
            const current = state.resourceDocuments.get(id);
            if (!workbenchDocuments || current?.status !== 'ready' || current.busy !== null || current.document.draftSource === undefined) {return;}
            state.resourceDocuments.set(id, {...current, busy: 'saving', error: undefined});
            renderAll();
            void workbenchDocuments.updateResourceDraft(current.document.documentId, current.document.draftSource)
                .then((updated) => workbenchDocuments.saveResource(updated.documentId))
                .then((result) => {
                    state.resourceDocuments.set(id, {
                        status: 'ready',
                        document: result.document,
                        ...(result.ok && result.document.draftSource !== undefined
                            ? {savedSource: result.document.draftSource}
                            : {savedSource: current.savedSource}),
                        busy: null,
                        ...(result.ok ? {} : {error: result.code === 'ERR_RESOURCE_CONFLICT' ? 'This resource changed on disk. Reload before saving.' : 'The resource could not be saved.'}),
                    });
                    renderAll();
                }).catch((error: unknown) => {
                    state.resourceDocuments.set(id, {...current, busy: null, error: error instanceof Error ? error.message : 'Saving failed.'});
                    renderAll();
                });
        },
        validateResourceDraft,
        saveResourceDraft,
        renameResource,
        reloadResource: (id) => {
            const current = state.resourceDocuments.get(id);
            if (!workbenchDocuments || current?.status !== 'ready' || current.busy !== null) {return;}
            state.resourceDocuments.set(id, {...current, busy: 'reloading', error: undefined});
            renderAll();
            void workbenchDocuments.reloadResource(current.document.documentId).then((document) => {
                state.resourceDocuments.set(id, {
                    status: 'ready',
                    document,
                    ...(document.draftSource === undefined ? {} : {savedSource: document.draftSource}),
                    busy: null,
                });
                renderAll();
            }).catch((error: unknown) => {
                state.resourceDocuments.set(id, {...current, busy: null, error: error instanceof Error ? error.message : 'Reload failed.'});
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
            const previous = state.script;
            applyScriptSourceEdit(previous, source);
            if (previous.automationName === undefined && previous.source !== source && programDocuments.available) {
                const sourceGeneration = scriptSourceGeneration;
                void programDocuments.updateDraft(source).catch((error: unknown) => {
                    const current = state.script;
                    if (current?.automationName !== undefined || scriptSourceGeneration !== sourceGeneration || current?.source !== source) {return;}
                    state.scriptError = error instanceof Error ? error.message : 'The Untitled Script draft could not be persisted.';
                    renderAll();
                });
            }
            // Only the tab dirty marker re-renders; the editor keeps focus.
            syncScriptTab();
            renderTabs();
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
            applyScriptSourceEdit(current, review.baseSource);
            state.buildReview = null;
            state.buildError = null;
            syncScriptTab();
            renderAll();
        },
        validateScript: () => {
            if (!state.script || state.scriptBusy !== null) {
                return;
            }
            const request = beginScriptRequest();
            const source = state.script.source;
            state.scriptBusy = 'validating';
            renderAll();
            void programDocuments.validateProgram(source).then((diagnostics) => {
                if (!ownsScriptRequest(request)) {return;}
                state.scriptBusy = null;
                if (ownsScriptSource(request) && state.script) {
                    state.script = {
                        ...state.script,
                        diagnostics,
                        compileState: diagnostics.some((diagnostic) => diagnostic.severity === 'error') ? 'invalid' : 'valid',
                    };
                }
                renderAll();
            }).catch(() => {
                if (!ownsScriptRequest(request)) {return;}
                state.scriptBusy = null;
                if (request.sourceGeneration === scriptSourceGeneration) {state.scriptError = 'Validation is unavailable.';}
                renderAll();
            });
        },
        saveScript: () => {
            if (!state.script || state.scriptBusy !== null) {
                return;
            }
            const submitted = state.script;
            const request = beginScriptRequest();
            const name = submitted.automationName ?? state.ui.automationName.trim();
            state.scriptBusy = 'saving';
            state.scriptError = null;
            renderAll();
            void programDocuments.saveProgram(submitted, name || undefined).then((document) => {
                if (!ownsScriptRequest(request) || !state.script) {return;}
                const current = state.script;
                state.scriptBusy = null;
                state.ui.automationName = '';
                if (request.sourceGeneration === scriptSourceGeneration) {
                    state.script = document;
                } else {
                    state.script = {
                        ...current,
                        automationName: document.automationName ?? current.automationName,
                        savedSource: document.savedSource,
                        revision: document.revision,
                    };
                }
                syncScriptTab();
                renderAll();
            }).catch((error: unknown) => {
                if (!ownsScriptRequest(request)) {return;}
                state.scriptBusy = null;
                if (request.sourceGeneration === scriptSourceGeneration) {
                    state.scriptError = error instanceof Error ? error.message : 'Saving failed.';
                }
                renderAll();
            });
        },
        reloadScript: () => {
            // Reload replaces the buffer with the persisted source (discarding
            // unsaved edits) and refreshes the revision identity.
            const name = state.script?.automationName;
            if (!programDocuments.available || state.scriptBusy !== null || name === undefined) {
                return;
            }
            const request = beginScriptRequest(name);
            state.scriptBusy = 'reloading';
            renderAll();
            void programDocuments.openProgram(name).then((document) => {
                if (!ownsScriptRequest(request)) {return;}
                state.scriptBusy = null;
                if (!ownsScriptSource(request)) {
                    renderAll();
                    return;
                }
                state.ui.automationName = '';
                replaceScriptDocument(document);
                syncScriptTab();
                renderAll();
            }).catch(() => {
                if (!ownsScriptRequest(request)) {return;}
                state.scriptBusy = null;
                if (request.sourceGeneration === scriptSourceGeneration) {state.scriptError = 'The automation source could not be loaded.';}
                renderAll();
            });
        },
        discardScriptDraft: () => {
            const current = state.script;
            if (current?.automationName === undefined && programDocuments.available) {
                state.scriptBusy = 'reloading';
                renderAll();
                void programDocuments.discardDraft().then(() => {
                    if (state.script !== current) {return;}
                    replaceScriptDocument(null);
                    state.scriptBusy = null;
                    state.scriptError = null;
                    syncScriptTab();
                    renderAll();
                }).catch((error: unknown) => {
                    if (state.script !== current) {return;}
                    state.scriptBusy = null;
                    state.scriptError = error instanceof Error ? error.message : 'The Untitled Script draft could not be discarded.';
                    renderAll();
                });
                return;
            }
            replaceScriptDocument(null);
            state.scriptError = null;
            syncScriptTab();
            renderAll();
        },
        createDraft: () => {
            const local = programDocuments.createDraft();
            replaceScriptDocument(local);
            state.scriptError = null;
            syncScriptTab();
            state.documents = { ...state.documents, activeId: SCRIPT_DOCUMENT_ID };
            renderAll();
            if (!programDocuments.available || local.automationName !== undefined) {return;}
            const hydrationRequestGeneration = scriptRequestGeneration;
            void programDocuments.loadDraft().then((document) => {
                if (state.script !== local || scriptRequestGeneration !== hydrationRequestGeneration) {return;}
                scriptSourceGeneration += 1;
                state.script = document;
                syncScriptTab();
                renderAll();
            }).catch((error: unknown) => {
                if (state.script !== local || scriptRequestGeneration !== hydrationRequestGeneration) {return;}
                state.scriptError = error instanceof Error ? error.message : 'The Untitled Script draft could not be restored.';
                renderAll();
            });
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
            startServiceRunSource(script.source, script.automationName);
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
        restartRun: (runId) => {
            if (!workbenchDocuments) {return;}
            executeRunMutation(runId, 'restart', () => workbenchDocuments.restartRun(runId), (result) => {
                if (result.ok) {
                    updateServiceRun(result.previousRun);
                    bindServiceRun(result.run);
                } else if (result.run) {
                    updateServiceRun(result.run);
                }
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
            const intentGeneration = nextChatSelectionGeneration();
            saveComposerDraft();
            executeChatMutation(null, 'create', () => workbenchDocuments.createChat(), (chat) => {
                if (activeChatSelectionGeneration !== intentGeneration) {return;}
                selectChat(chat.chatId);
                mutateTabPreferences((preferences) => rememberActiveChat(preferences, chat.chatId));
                acceptWorkbenchChat(chat, true);
                if (state.workbenchSnapshot !== null) {
                    state.workbenchSnapshot = {...state.workbenchSnapshot, defaultChatId: chat.chatId};
                }
                restoreComposerDraft(chat.chatId, state.composerMode);
                state.documents = {...state.documents, activeId: CHAT_DOCUMENT_ID};
            }, 'A new conversation could not be created.', String(intentGeneration));
        },
        switchChat: (chatId) => {
            if (!workbenchDocuments || chatId === state.chatId) {return;}
            saveComposerDraft();
            captureCurrentChatScroll();
            selectChat(chatId);
            mutateTabPreferences((preferences) => rememberActiveChat(preferences, chatId));
            restoreComposerDraft(chatId, state.composerMode);
            state.workbenchChat = {status: 'loading'};
            state.documents = {...state.documents, activeId: CHAT_DOCUMENT_ID};
            renderAll();
            loadChat(chatId);
        },
        renameChat: (title) => {
            const chatId = state.chatId;
            const normalized = title.trim();
            if (!workbenchDocuments || chatId === null || !normalized) {return;}
            executeChatMutation(chatId, 'rename', () => workbenchDocuments.renameChat(chatId, normalized), (chat) => {
                if (state.chatId !== chatId) {return;}
                acceptWorkbenchChat(chat);
            }, 'The conversation could not be renamed.');
        },
        archiveChat: () => {
            const chatId = state.chatId;
            if (!workbenchDocuments || chatId === null || state.workbenchSnapshot === null) {return;}
            if (state.workbenchSnapshot.chats.length <= 1 || activeChatTurn() !== undefined) {return;}
            const selectionGeneration = activeChatSelectionGeneration;
            saveComposerDraft();
            executeChatMutation(chatId, 'archive', () => workbenchDocuments.archiveChat(chatId), async (archived) => {
                if (!archived) {throw new Error('The conversation could not be archived.');}
                retireChatBackingState(chatId);
                if (activeChatSelectionGeneration !== selectionGeneration) {return;}
                const snapshot = await fetchWorkbenchSnapshot();
                if (snapshot === null || activeChatSelectionGeneration !== selectionGeneration) {return;}
                applyWorkbenchSnapshot(snapshot);
                const nextChatId = snapshotChatId(snapshot);
                selectChat(nextChatId);
                mutateTabPreferences((preferences) => rememberActiveChat(preferences, nextChatId));
                if (nextChatId === null) {
                    state.workbenchChat = {status: 'error', message: 'No conversation is available yet.'};
                    renderAll();
                    return;
                }
                restoreComposerDraft(nextChatId, state.composerMode);
                state.workbenchChat = {status: 'loading'};
                renderAll();
                loadChat(nextChatId);
            }, 'The conversation could not be archived.');
        },
        branchChatTurn: (turnId) => {
            const chatId = state.chatId;
            const branchChat = workbenchDocuments?.branchChat;
            if (!workbenchDocuments || !branchChat || chatId === null || activeChatTurn() !== undefined) {return;}
            executeChatMutation(chatId, 'branch', () => branchChat(chatId, turnId), (chat) => {
                if (state.chatId !== chatId) {return;}
                acceptWorkbenchChat(chat, true);
            }, 'The conversation branch could not be created.');
        },
        selectChatBranch: (branchId) => {
            const chatId = state.chatId;
            const selectBranch = workbenchDocuments?.selectChatBranch;
            if (!workbenchDocuments || !selectBranch || chatId === null || activeChatTurn() !== undefined) {return;}
            captureCurrentChatScroll();
            executeChatMutation(chatId, 'selectBranch', () => selectBranch(chatId, branchId), (chat) => {
                if (state.chatId !== chatId) {return;}
                acceptWorkbenchChat(chat, true);
            }, 'The conversation branch could not be selected.');
        },
        editChatTurn: (turnId, text) => {
            const chatId = state.chatId;
            const editUserMessage = workbenchDocuments?.editUserMessage;
            const normalized = text.trim();
            if (!workbenchDocuments || !editUserMessage || chatId === null || !normalized || activeChatTurn() !== undefined) {return;}
            executeChatMutation(chatId, 'edit', () => editUserMessage(chatId, turnId, normalized), async (result) => {
                if (state.chatId !== chatId) {return;}
                acceptWorkbenchChat(result.chat, true);
                const snapshot = await fetchWorkbenchSnapshot();
                if (state.chatId !== chatId) {return;}
                if (snapshot !== null) {applyWorkbenchSnapshot(snapshot);}
                if (state.chatId !== chatId) {return;}
            }, 'The message could not be edited.');
        },
        regenerateChatTurn: (turnId) => {
            const chatId = state.chatId;
            const regenerateAssistant = workbenchDocuments?.regenerateAssistant;
            if (!workbenchDocuments || !regenerateAssistant || chatId === null || activeChatTurn() !== undefined) {return;}
            executeChatMutation(chatId, 'regenerate', () => regenerateAssistant(chatId, turnId), async (result) => {
                if (state.chatId !== chatId) {return;}
                acceptWorkbenchChat(result.chat, true);
                const snapshot = await fetchWorkbenchSnapshot();
                if (state.chatId !== chatId) {return;}
                if (snapshot !== null) {applyWorkbenchSnapshot(snapshot);}
                if (state.chatId !== chatId) {return;}
            }, 'The response could not be regenerated.');
        },
        pauseChatTurn: () => {
            const turn = activeChatTurn();
            if (!workbenchDocuments || turn?.state !== 'running' || currentChatControlBusy() !== null) {return;}
            const pending: ChatControlPending = {operation: 'pausing', chatId: turn.chatId, sessionId: turn.sessionId};
            state.chatControlBusy = pending;
            renderComposerHost();
            void workbenchDocuments.pauseChatTurn(turn.sessionId).then(() => {
                clearChatControl(pending);
                return fetchWorkbenchSnapshot();
            }).then((snapshot) => {
                if (snapshot === null) {return;}
                applyWorkbenchSnapshot(snapshot);
                renderAll();
            }).catch(() => {
                clearChatControl(pending);
            });
        },
        resumeChatTurn: () => {
            const turn = activeChatTurn();
            if (!workbenchDocuments || turn?.state !== 'paused' || !turn.resumable || currentChatControlBusy() !== null) {return;}
            const pending: ChatControlPending = {operation: 'resuming', chatId: turn.chatId, sessionId: turn.sessionId};
            state.chatControlBusy = pending;
            renderComposerHost();
            void workbenchDocuments.resumeChatTurn(turn.sessionId).then(() => {
                clearChatControl(pending);
                return fetchWorkbenchSnapshot();
            }).then((snapshot) => {
                if (snapshot === null) {return;}
                applyWorkbenchSnapshot(snapshot);
                renderAll();
            }).catch(() => {
                clearChatControl(pending);
            });
        },
        stopChatTurn: () => {
            const turn = activeChatTurn();
            if (!workbenchDocuments || turn === undefined || currentChatControlBusy() !== null) {return;}
            const pending: ChatControlPending = {operation: 'stopping', chatId: turn.chatId, sessionId: turn.sessionId};
            state.chatControlBusy = pending;
            renderComposerHost();
            void workbenchDocuments.stopChatTurn(turn.sessionId).then(() => {
                clearChatControl(pending);
                return fetchWorkbenchSnapshot();
            }).then((snapshot) => {
                if (snapshot === null) {return;}
                applyWorkbenchSnapshot(snapshot);
                renderAll();
            }).catch(() => {
                clearChatControl(pending);
            });
        },
        followChat: () => {
            const chatId = state.chatId;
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
                state.runStartError = `Automation "${name}" no longer exists.`;
            } else {
                state.runStartError = `Automation "${name}" changed since it was loaded. Refresh and try again.`;
            }
            renderAll();
        }).catch(() => {
            state.runStartError = 'The run could not be started.';
            renderAll();
        });
    };

    /** Freeze and run the exact editor buffer without persisting it first. */
    const startServiceRunSource = (source: string, automationName?: string): void => {
        if (!workbenchDocuments) {return;}
        state.runStartError = null;
        const breakpointKey = automationName ? `automation:${automationName}` : 'draft';
        const breakpoints = [...(state.scriptBreakpoints.get(breakpointKey) ?? new Map<number, ScriptBreakpointState>()).entries()]
            .filter(([, breakpoint]) => breakpoint.enabled)
            .map(([line, breakpoint]) => breakpoint.condition ? {line, condition: breakpoint.condition} : {line})
            .sort((a, b) => a.line - b.line);
        void workbenchDocuments.startRunSource(source, automationName, breakpoints).then((result) => {
            if (result.status === 'started') {
                bindServiceRun(result.run);
            } else if (result.status === 'duplicate') {
                void workbenchDocuments.getRun(result.runId).then((run) => {
                    if (run) {bindServiceRun(run);}
                    renderAll();
                }).catch(() => undefined);
            } else if (result.status === 'not_found') {
                state.runStartError = 'The frozen Script could not be started.';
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

    const executeChatMutation = <T>(
        chatId: string | null,
        operation: WorkbenchChatMutationOperation,
        task: () => Promise<T>,
        onSuccess: (result: T) => void | Promise<void>,
        fallbackError: string,
        targetId?: string,
    ): void => {
        const key = beginChatMutation(chatId, operation, targetId);
        if (key === null) {return;}
        void (async () => {
            try {
                const result = await task();
                await onSuccess(result);
                completeChatMutation(key);
                renderAll();
            } catch (error) {
                failChatMutation(key, error, fallbackError);
            }
        })();
    };

    const resolveChatId = async (): Promise<string> => {
        if (!workbenchDocuments) {throw new Error('Workbench document service is unavailable.');}
        if (state.chatId !== null) {return state.chatId;}
        const selectionGeneration = nextChatSelectionGeneration();
        const snapshot = await workbenchDocuments.snapshot();
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- another async completion can select a Chat while snapshot() is pending.
        if (state.chatId !== null) {return state.chatId;}
        if (activeChatSelectionGeneration !== selectionGeneration) {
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
            script = programDocuments.createDraft();
            replaceScriptDocument(script);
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
                if (state.chatId === chatId) {acceptWorkbenchChat(proposal.chat);}
                const current = state.script;
                const contextMatches = current !== null
                    && current.source === baseSource
                    && current.automationName === baseName;
                if (!contextMatches) {
                    const chat = await workbenchDocuments.buildDiscard(
                        proposal.proposalId,
                        'The Script changed while Build was authoring, so the proposed source was not applied.',
                    );
                    if (state.chatId === chatId) {
                        acceptWorkbenchChat(chat);
                        state.buildError = 'Build did not overwrite your newer Script edit.';
                    }
                    return;
                }
                const chat = await workbenchDocuments.buildCommit(proposal.proposalId);
                if (state.chatId === chatId) {acceptWorkbenchChat(chat);}
                rememberComposerInput(chatId, 'build', instruction);
                const buildDraftKey = composerDraftKey(chatId, 'build');
                const storedBuildDraft = state.composerDrafts.get(buildDraftKey);
                if (storedBuildDraft?.trim() === instruction) {setComposerDraftForKey(buildDraftKey, '');}
                if (state.chatId === chatId && state.composerMode === 'build' && state.ui.composer.trim() === instruction) {
                    state.ui.composer = '';
                }
                if (proposal.changed) {
                    applyScriptSourceEdit(current, proposal.source);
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
        const service = workbenchDocuments;
        const submittedText = prompt.trim();
        const submittedMode = state.composerMode;
        const submittedAttachmentIds = new Set(attachments.map((attachment) => attachment.attachmentId));
        let requestChatId = state.chatId;
        if (requestChatId !== null) {state.chatSendError.delete(composerDraftKey(requestChatId, submittedMode));}
        void resolveChatId()
            .then(async (chatId) => {
                requestChatId = chatId;
                const payloads: WorkbenchChatAttachmentPayload[] = [];
                for (const reference of attachments) {payloads.push(await attachmentStaging.resolve(reference));}
                return {chatId, result: await service.appendUserMessage(chatId, prompt, payloads)};
            })
            .then(({chatId, result}) => {
                const draftKey = composerDraftKey(chatId, submittedMode);
                rememberComposerInput(chatId, submittedMode, submittedText);
                const storedDraft = state.composerDrafts.get(draftKey);
                if (storedDraft?.trim() === submittedText) {setComposerDraftForKey(draftKey, '');}
                const retainedAttachments = (state.composerAttachmentDrafts.get(draftKey) ?? [])
                    .filter((attachment) => !submittedAttachmentIds.has(attachment.attachmentId));
                setComposerAttachmentsForKey(draftKey, retainedAttachments);
                for (const reference of attachments) {void attachmentStaging.release(reference).catch(() => undefined);}
                state.composerAttachmentError.delete(draftKey);
                state.chatSendError.delete(draftKey);
                opts.onWorkbenchActivityChange?.(true);
                if (state.chatId === chatId) {
                    acceptWorkbenchChat(result.chat, true);
                    if (state.composerMode === submittedMode && state.ui.composer.trim() === submittedText) {state.ui.composer = '';}
                }
                renderAll();
            })
            .catch(() => {
                if (requestChatId !== null) {
                    state.chatSendError.set(composerDraftKey(requestChatId, submittedMode), 'The message could not be sent.');
                }
                renderAll();
            });
    };

    /** Add text to the currently running Agent turn through Pi steer(). */
    const amendCurrentChat = (prompt: string): void => {
        const service = workbenchDocuments;
        const chatId = state.chatId;
        const text = prompt.trim();
        if (!service || chatId === null || !text) {return;}
        const amendMode = state.composerMode;
        const amendKey = composerDraftKey(chatId, amendMode);
        if (state.chatAmendBusy.has(amendKey)) {return;}
        state.chatAmendBusy.add(amendKey);
        state.chatAmendError.delete(amendKey);
        renderComposerHost();
        void service.amendChatTurn(chatId, text)
            .then((result) => {
                if (!result.ok) {
                    state.chatAmendError.set(amendKey, result.reason === 'no_active_turn'
                        ? 'The current turn has already finished.'
                        : result.reason === 'not_running'
                            ? 'Additional instructions are available only while the Agent is running.'
                            : 'The Agent could not accept this instruction.');
                    return;
                }
                if (state.chatId !== chatId) {return;}
                acceptWorkbenchChat(result.chat, true);
                rememberComposerInput(chatId, amendMode, text);
                if (state.composerMode === amendMode && state.ui.composer.trim() === text) {
                    state.ui.composer = '';
                    setComposerDraftForKey(amendKey, '');
                }
                opts.onWorkbenchActivityChange?.(true);
            })
            .catch(() => {
                state.chatAmendError.set(amendKey, 'The instruction could not be added to the current turn.');
            })
            .finally(() => {
                state.chatAmendBusy.delete(amendKey);
                renderAll();
            });
    };

    // Compat adapter: the legacy page-router CommandPort verbs map onto
    // document/workbench actions so the existing controller keeps working
    // unchanged (no backend or transport changes).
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
            if (state.view.reservation === 'teach' || state.view.reservation === 'annotate') {
                state.overlay = state.view.reservation;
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
        collapse: () => {
            collapsePanel();
            opts.commands.collapse();
        },
        navigate: (surface: ProductSurface) => {
            switch (surface) {
                case 'home':
                    activateDocument(CHAT_DOCUMENT_ID);
                    break;
                case 'task': {
                    const liveRun = state.liveRunTaskId ? runDocumentId(state.liveRunTaskId) : null;
                    activateDocument(liveRun && findDocument(state.documents, liveRun) ? liveRun : CHAT_DOCUMENT_ID);
                    break;
                }
                case 'library':
                case 'history':
                    captureOverlayReturnFocus();
                    loadRecentRuns();
                    state.paletteOpen = true;
                    renderAll();
                    break;
                case 'teach':
                    commands.openTeach();
                    break;
                case 'annotate':
                    commands.openAnnotate();
                    break;
                case 'developer':
                    if (state.ui.devEnabled) {
                        renderAll();
                    }
                    break;
            }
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
        mutatePresentation((preferences) => rememberPresentationWidth(preferences, state.width));
        opts.commands.resize(state.width);
    };
    const onWindowResize = (): void => {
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
            } else if (state.overlay && state.view.reservation !== state.overlay) {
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
            if (active?.kind === 'script' && state.view.connection === 'connected' && state.view.reservation === 'idle') {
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
        const previousReservation = state.view.reservation;
        const enteringAnnotate = previousReservation !== 'annotate' && view.reservation === 'annotate';
        const leavingAnnotate = previousReservation === 'annotate' && view.reservation !== 'annotate';
        const wasCollapsed = state.collapsed;
        state.view = view;
        // Authoring overlays persist through the idle setup phase: they clear
        // only when the matching reservation resolves (activity ended) or a
        // different activity takes over — never on intermediate idle snapshots.
        if (view.reservation === 'teach' || view.reservation === 'annotate') {
            state.overlay = view.reservation;
        } else if (view.reservation === 'task' || view.reservation === 'playback') {
            state.overlay = null;
        } else if (state.overlay && previousReservation === state.overlay) {
            state.overlay = null;
        }
        if (enteringAnnotate && !wasCollapsed) {
            state.documentBeforeAnnotate = state.documents.activeId;
            state.annotateAutoCollapsed = true;
            collapsePanel();
            return;
        }
        if (leavingAnnotate && state.annotateAutoCollapsed) {
            const restore = state.documentBeforeAnnotate;
            state.annotateAutoCollapsed = false;
            state.documentBeforeAnnotate = undefined;
            state.overlay = null;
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
        if (state.chatId === null) {
            const chatId = snapshotChatId(snapshot);
            if (chatId !== null) {selectChat(chatId);}
        }
        if (state.chatId !== null) {
            const summary = snapshot.chats.find((chat) => chat.chatId === state.chatId);
            if (summary !== undefined) {refreshChatFromSummary(summary);}
        }
        renderAll();
    };

    const setDeveloperEnabled = (enabled: boolean): void => {
        state.ui.devEnabled = enabled;
        state.ui.devConfirm = false;
        renderAll();
    };

    const setLocale = (locale: UiLocale): void => {
        const restoreComposerFocus = composerHasFocus();
        setUiLocale(locale);
        renderAll();
        if (restoreComposerFocus) {
            focusComposer();
        }
    };

    const loadPresentation = (): void => {
        const store = opts.presentation;
        if (!store) {return;}
        void store.read().then((stored) => {
            const pending = pendingPresentationMutations;
            pendingPresentationMutations = [];
            let preferences = stored;
            for (const mutation of pending) {preferences = mutation(preferences);}
            state.presentation = preferences;
            presentationLoaded = true;
            state.width = preferences.width;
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
            if (preferredChatId !== null && preferredChatId !== state.chatId) {
                selectChat(preferredChatId);
                state.workbenchChat = {status: 'loading'};
                loadChat(preferredChatId);
            }
            if (state.chatId !== null) {restoreComposerDraft(state.chatId, state.composerMode);}
            applyPanelWidth();
            renderAll();
            if (pending.length > 0) {persistPresentation();}
        }).catch(() => {
            pendingPresentationMutations = [];
            presentationLoaded = true;
            persistPresentation();
        });
    };

    const loadKeybindings = (): void => {
        const store = opts.keybindings;
        if (!store) {return;}
        void store.read().then((stored) => {
            const pending = pendingKeybindingMutations;
            pendingKeybindingMutations = [];
            let overrides: WorkbenchKeybindingOverrides = stored;
            for (const mutation of pending) {overrides = mutation(overrides);}
            state.keybindingOverrides = overrides;
            keybindingsLoaded = true;
            renderAll();
            if (pending.length > 0) {persistKeybindings();}
        }).catch(() => {
            pendingKeybindingMutations = [];
            keybindingsLoaded = true;
            persistKeybindings();
        });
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
        for (const view of documentViews.values()) {view.destroy?.();}
        documentViews.clear();
        tabBarView?.destroy();
        paletteView?.destroy();
        settingsView?.destroy();
        host.remove();
    };

    syncDocuments(opts.view);
    if (opts.view.reservation === 'teach' || opts.view.reservation === 'annotate') {
        state.overlay = opts.view.reservation;
    }
    renderAll();
    if (state.menuOpen) {loadModelSettings();}
    loadPresentation();
    loadKeybindings();
    loadInitialWorkbench();

    return {
        setView,
        setWorkbenchSnapshot,
        setDeveloperEnabled,
        setLocale,
        unmount,
        open: openPanel,
        close: collapsePanel,
    };
};
