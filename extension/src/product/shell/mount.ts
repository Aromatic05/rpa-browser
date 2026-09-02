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
    sectionTitle,
    statusLine,
    type UiState,
} from '../components/common.js';
import { renderComposer, type ComposerMode } from '../components/composer.js';
import { renderPalette } from '../components/palette.js';
import { renderTabBar } from '../components/tabs.js';
import { renderAnnotateOverlay, renderTeachOverlay } from '../documents/authoring.js';
import { renderChatDocument } from '../documents/chat.js';
import type { DocumentContext, WorkbenchActions, WorkbenchChatState } from '../documents/context.js';
import { renderResourceDocument } from '../documents/resource.js';
import { renderRunDocument, renderServiceRunDocument } from '../documents/run.js';
import { renderScriptDocument } from '../documents/script.js';
import type { CommandPort, ProductSurface, WorkspaceProductView } from '../model/contracts.js';
import {
    CHAT_DOCUMENT_ID,
    closeDocument,
    createDocumentsState,
    findDocument,
    openDocument,
    removeDocuments,
    runDocumentId,
    SCRIPT_DOCUMENT_ID,
    setScriptDirty,
    togglePinned,
    updateDocument,
    type ResourceKind,
    type WorkbenchDocumentsState,
} from '../model/documents.js';
import {
    applySourceEdit,
    isProgramDirty,
    unavailableProgramDocuments,
    type ProgramDocumentService,
    type ProgramDocumentState,
} from '../model/programDocument.js';
import { interactionWaitingKind, isTerminalStatus } from '../model/projection.js';
import {
    isWorkbenchRunTerminal,
    type WorkbenchAutomationRun,
    type WorkbenchDocumentService,
    type WorkbenchRunControlResult,
    type WorkbenchSnapshot,
} from '../model/workbenchDocuments.js';
import { productStyles } from './styles.js';
import {
    DEFAULT_UI_LOCALE,
    setUiLocale,
    uiText,
    type UiLocale,
} from '../../shared/ui_locale.js';

const ROOT_ID = 'rpa-product-panel';
const DEFAULT_WIDTH = 420;
const MIN_WIDTH = 340;
const MAX_WIDTH = 720;

const clampWidth = (width: number): number => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));

export type ProductUIOptions = {
    view: WorkspaceProductView;
    commands: CommandPort;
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

export const mountProductUI = (opts: ProductUIOptions): ProductUIHandle => {
    if (document.getElementById(ROOT_ID)) {
        return noopHandle();
    }

    setUiLocale(opts.initialLocale ?? DEFAULT_UI_LOCALE);

    const state: {
        view: WorkspaceProductView;
        ui: UiState;
        documents: WorkbenchDocumentsState;
        width: number;
        collapsed: boolean;
        composerMode: ComposerMode;
        paletteOpen: boolean;
        menuOpen: boolean;
        overlay: AuthoringOverlay | null;
        annotateAutoCollapsed: boolean;
        documentBeforeAnnotate?: string;
        script: ProgramDocumentState | null;
        scriptBusy: 'saving' | 'validating' | 'reloading' | null;
        scriptError: string | null;
        pendingRunName: string | null;
        liveRunTaskId: string | null;
        historyRunTaskId: string | null;
        workbenchChat: WorkbenchChatState;
        chatId: string | null;
        serviceRuns: Map<string, WorkbenchAutomationRun>;
        runStartError: string | null;
        buildBusy: boolean;
        buildError: string | null;
        entityNotice: string | null;
    } = {
        view: opts.view,
        ui: createUiState(),
        documents: createDocumentsState(),
        width: clampWidth(opts.initialWidth ?? DEFAULT_WIDTH),
        collapsed: true,
        composerMode: 'agent',
        paletteOpen: false,
        menuOpen: false,
        overlay: null,
        annotateAutoCollapsed: false,
        script: null,
        scriptBusy: null,
        scriptError: null,
        pendingRunName: null,
        liveRunTaskId: null,
        historyRunTaskId: null,
        workbenchChat: opts.workbenchDocuments ? { status: 'loading' } : { status: 'disabled' },
        chatId: null,
        serviceRuns: new Map(),
        runStartError: null,
        buildBusy: false,
        buildError: null,
        entityNotice: null,
    };

    const now = opts.now ?? (() => Date.now());
    const programDocuments = opts.programDocuments ?? unavailableProgramDocuments();
    const workbenchDocuments = opts.workbenchDocuments ?? null;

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

    const shadow = host.attachShadow({ mode: 'open' });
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
    panel.hidden = true;

    const resizeHandle = el('div', 'rpa-resize');
    resizeHandle.dataset.rpaProductResize = 'true';
    const connectionBanner = el('div', 'rpa-connection-banner');
    connectionBanner.hidden = true;
    const tabHost = el('div', 'rpa-tabhost');
    const body = el('div', 'rpa-body');
    const composerHost = el('div', 'rpa-composer-host');

    panel.append(resizeHandle, connectionBanner, tabHost, body, composerHost);
    root.append(launcher, panel);
    document.documentElement.appendChild(host);

    const applyPanelWidth = (): void => {
        const viewport = typeof window.innerWidth === 'number' ? window.innerWidth : DEFAULT_WIDTH;
        const effective = viewport < 640 ? Math.min(state.width, Math.max(MIN_WIDTH, viewport)) : state.width;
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

    const syncDocuments = (view: WorkspaceProductView): void => {
        // Bind a just-started automation run to a live Run tab (spec §14). Only
        // runs started from this Workbench auto-open a tab; other agent turns
        // stay in the Chat transcript.
        if (state.pendingRunName && view.activeTask && view.reservation === 'task') {
            const task = view.activeTask;
            state.documents = openDocument(state.documents, {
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
        // A history detail projection opens as a read-only Run tab (spec §20).
        if (view.historyDetail) {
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
            state.documents = openDocument(state.documents, {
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
    const bindServiceRun = (run: WorkbenchAutomationRun): void => {
        state.serviceRuns.set(run.runId, run);
        state.documents = openDocument(state.documents, {
            kind: 'run',
            id: runDocumentId(run.runId),
            pinned: false,
            title: `Run: ${run.automation.name ?? run.automation.id}`,
            status: run.status,
            source: 'service',
            runId: run.runId,
        });
    };

    /** Refresh a bound run in place without changing tab activation. */
    const updateServiceRun = (run: WorkbenchAutomationRun): void => {
        state.serviceRuns.set(run.runId, run);
        state.documents = updateDocument(state.documents, runDocumentId(run.runId), (document) =>
            document.kind === 'run' && document.source === 'service' ? { ...document, status: run.status } : document,
        );
    };

    const applyWorkbenchSnapshot = (snapshot: WorkbenchSnapshot): void => {
        for (const run of snapshot.runs) {
            if (state.serviceRuns.has(run.runId)) {
                updateServiceRun(run);
            }
        }
    };

    const loadChat = (chatId: string): void => {
        if (!workbenchDocuments) {
            return;
        }
        void workbenchDocuments.getChat(chatId).then((chat) => {
            state.workbenchChat = { status: 'ready', chat };
            renderAll();
        }).catch(() => {
            state.workbenchChat = { status: 'error', message: 'The conversation could not be loaded.' };
            renderAll();
        });
    };

    /** Default chat selection: the backend-declared default, else the first. */
    const snapshotChatId = (snapshot: WorkbenchSnapshot): string | null => {
        if (snapshot.defaultChatId !== undefined) {
            return snapshot.defaultChatId;
        }
        return snapshot.chats.length > 0 ? snapshot.chats[0] : null;
    };

    /** Single initial async load: snapshot → default chat (spec §5). */
    const loadInitialWorkbench = (): void => {
        if (!workbenchDocuments) {
            return;
        }
        void workbenchDocuments.snapshot().then((snapshot) => {
            applyWorkbenchSnapshot(snapshot);
            const chatId = snapshotChatId(snapshot);
            state.chatId = chatId;
            if (chatId === null) {
                state.workbenchChat = { status: 'error', message: 'No conversation is available yet.' };
                renderAll();
                return;
            }
            loadChat(chatId);
        }).catch(() => {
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

    const renderTabs = (): void => {
        tabHost.innerHTML = '';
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
            tabHost.append(titleRow);
            return;
        }
        renderTabBar(tabHost, {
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
                    state.documents = state.documents.activeId === id
                        ? state.documents
                        : { ...state.documents, activeId: id, mru: [...state.documents.mru.filter((entry) => entry !== id), id] };
                    state.paletteOpen = false;
                    state.menuOpen = false;
                    renderAll();
                },
                close: (id) => {
                    const document = findDocument(state.documents, id);
                    if (document?.kind === 'run' && document.source === 'history') {
                        commands.closeHistoryTask();
                    }
                    const result = closeDocument(state.documents, id);
                    if (result.ok) {
                        state.documents = result.state;
                        if (state.liveRunTaskId && id === runDocumentId(state.liveRunTaskId)) {
                            state.liveRunTaskId = null;
                        }
                        renderAll();
                    }
                },
                togglePin: (id) => {
                    state.documents = togglePinned(state.documents, id);
                    renderAll();
                },
                openPalette: () => {
                    state.paletteOpen = !state.paletteOpen;
                    state.menuOpen = false;
                    renderAll();
                },
                toggleMenu: () => {
                    state.menuOpen = !state.menuOpen;
                    state.paletteOpen = false;
                    renderAll();
                },
                collapse: () => { collapsePanel(); },
            },
        });
        if (state.menuOpen) {
            tabHost.append(renderMenu());
        }
    };

    const renderMenu = (): HTMLElement => {
        const menu = el('div', 'rpa-menu');
        menu.dataset.rpaProductMenu = 'true';
        menu.setAttribute('role', 'menu');
        const connection = state.view.connection === 'connected' ? 'Connected' : 'Disconnected';
        menu.append(muted(uiText(`Connection: ${connection}`)));
        menu.append(
            button('Model settings', () => {
                state.menuOpen = false;
                commands.openModelSettings();
            }, 'ghost', { dataAction: 'model-settings', ariaLabel: 'Model settings' }),
        );
        if (state.ui.devEnabled) {
            menu.append(
                button('Disable developer mode', () => {
                    state.ui.devEnabled = false;
                    state.ui.devConfirm = false;
                    state.menuOpen = false;
                    commands.closeDeveloper();
                    renderAll();
                }, 'ghost', { dataAction: 'disable-dev', ariaLabel: 'Disable developer mode' }),
            );
        } else {
            menu.append(
                button(state.ui.devConfirm ? 'Confirm developer mode' : 'Developer mode', () => {
                    if (state.ui.devConfirm) {
                        state.ui.devEnabled = true;
                        state.ui.devConfirm = false;
                        state.menuOpen = false;
                        commands.openDeveloper();
                    } else {
                        state.ui.devConfirm = true;
                    }
                    renderAll();
                }, 'ghost', { dataAction: 'enable-dev', ariaLabel: 'Developer mode' }),
            );
        }
        return menu;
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
        documents: state.documents,
        script: state.script,
        programDocuments,
        scriptBusy: state.scriptBusy,
        scriptError: state.scriptError,
        workbenchChat: state.workbenchChat,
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

    const renderBody = (): void => {
        body.innerHTML = '';
        const ctx = documentContext();
        const overlay = activeOverlay();
        if (overlay === 'teach') {
            body.dataset.rpaProductDocument = 'teach-overlay';
            renderTeachOverlay(body, ctx);
            return;
        }
        if (overlay === 'annotate') {
            body.dataset.rpaProductDocument = 'annotate-overlay';
            renderAnnotateOverlay(body, ctx);
            return;
        }
        if (state.ui.devEnabled) {
            renderDeveloperDocument(body);
            return;
        }
        if (state.paletteOpen) {
            body.dataset.rpaProductDocument = 'palette';
            renderPalette(body, {
                view: state.view,
                ui: state.ui,
                rerender: renderAll,
                now,
            actions: {
                openAutomation: (name) => { workbenchActions.openAutomation(name); },
                openResource: (kind, name) => { workbenchActions.openResource(kind, name); },
                openRecentRun: (taskId) => { workbenchActions.openRecentRun(taskId); },
                openTeach: () => { commands.openTeach(); },
                openAnnotate: () => { commands.openAnnotate(); },
                newDraft: programDocuments.available
                    ? () => {
                          state.paletteOpen = false;
                          workbenchActions.createDraft();
                      }
                    : undefined,
                close: () => {
                    state.paletteOpen = false;
                    renderAll();
                },
            },
            });
            return;
        }
        const active = findDocument(state.documents, state.documents.activeId);
        if (!active) {
            return;
        }
        switch (active.kind) {
            case 'script':
                renderScriptDocument(body, ctx);
                break;
            case 'chat':
                renderChatDocument(body, ctx);
                break;
            case 'run': {
                if (active.source === 'service') {
                    const run = active.runId !== undefined ? state.serviceRuns.get(active.runId) : undefined;
                    if (run) {
                        renderServiceRunDocument(body, ctx, run, active.title);
                    } else {
                        body.dataset.rpaProductDocument = 'run';
                        const stale = el('div', 'rpa-card');
                        stale.append(
                            muted(uiText('This run is no longer available. Close the tab when you are done.')),
                        );
                        body.append(stale);
                    }
                    break;
                }
                const task = taskForRunDocument(active.id, active.source);
                if (task) {
                    renderRunDocument(body, ctx, task, active.source === 'history');
                } else {
                    body.dataset.rpaProductDocument = 'run';
                    const stale = el('div', 'rpa-card');
                    stale.append(
                        muted(uiText('This run is no longer part of the workspace projection. Close the tab when you are done.')),
                    );
                    body.append(stale);
                }
                break;
            }
            case 'resource':
                renderResourceDocument(body, ctx, active.resourceKind, active.name);
                break;
        }
    };

    const renderComposerHost = (): void => {
        composerHost.innerHTML = '';
        renderComposer(composerHost, {
            view: state.view,
            commands,
            ui: state.ui,
            mode: state.composerMode,
            busy: state.composerMode === 'build' && state.buildBusy,
            buildContextName: state.script === null
                ? undefined
                : (state.script.automationName ?? uiText('Untitled draft')),
            sendInstruction: (text) => {
                if (state.composerMode === 'build') {
                    sendBuildInstruction(text);
                } else {
                    commands.startTask(text);
                }
            },
            setMode: (mode) => {
                state.composerMode = mode;
                renderComposerHost();
            },
            rerender: renderAll,
        });
        if (state.runStartError !== null) {
            composerHost.append(hint(uiText(state.runStartError)));
        }
        if (state.buildError !== null) {
            composerHost.append(hint(uiText(state.buildError)));
        }
    };

    const renderLauncher = (): void => {
        launcher.innerHTML = '';
        launcher.textContent = uiText('Workbench');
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
        if (waiting) {
            launcher.append(el('span', 'rpa-launcher-badge', ['1']));
        }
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
        renderLauncher();
        applyPanelWidth();
    };

    const focusComposer = (): void => {
        const composer = composerHost.querySelector<HTMLTextAreaElement>('[data-rpa-product-composer]');
        composer?.focus();
    };

    const composerHasFocus = (): boolean =>
        shadow.activeElement?.getAttribute('data-rpa-product-composer') === 'true';

    const openPanel = (): void => {
        state.collapsed = false;
        launcher.hidden = true;
        panel.hidden = false;
        applyPanelWidth();
        renderAll();
        if (!authoringLocked() && state.view.activeTask === undefined) {
            focusComposer();
        }
    };

    const collapsePanel = (): void => {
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

    const workbenchActions: WorkbenchActions = {
        activateDocument,
        closeDocument: (id) => {
            const document = findDocument(state.documents, id);
            if (document?.kind === 'run' && document.source === 'history') {
                commands.closeHistoryTask();
            }
            const result = closeDocument(state.documents, id);
            if (result.ok) {
                state.documents = result.state;
                renderAll();
            }
        },
        togglePin: (id) => {
            state.documents = togglePinned(state.documents, id);
            renderAll();
        },
        openPalette: () => {
            state.paletteOpen = true;
            state.menuOpen = false;
            renderAll();
        },
        closePalette: () => {
            state.paletteOpen = false;
            renderAll();
        },
        openAutomation: (name) => {
            state.paletteOpen = false;
            if (!programDocuments.available) {
                state.documents = openDocument(state.documents, {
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
            state.scriptBusy = null;
            state.scriptError = null;
            void programDocuments.openProgram(name).then((document) => {
                state.script = document;
                state.ui.automationName = '';
                syncScriptTab();
                state.documents = { ...state.documents, activeId: SCRIPT_DOCUMENT_ID };
                renderAll();
            }).catch(() => {
                state.scriptError = 'The automation source could not be loaded.';
                renderAll();
            });
            state.documents = { ...state.documents, activeId: SCRIPT_DOCUMENT_ID };
            renderAll();
        },
        openResource: (kind: ResourceKind, name: string) => {
            state.paletteOpen = false;
            const titles: Record<ResourceKind, string> = {
                procedure: `Procedure: ${name}`,
                recovery: `Recovery: ${name}`,
                page_knowledge: `Page: ${name}`,
                demonstration: `Demonstration: ${name}`,
                automation: `Automation: ${name}`,
            };
            state.documents = openDocument(state.documents, {
                kind: 'resource',
                id: `resource:${kind}:${name}`,
                pinned: false,
                resourceKind: kind,
                name,
                title: titles[kind],
            });
            renderAll();
        },
        openRecentRun: (taskId) => {
            state.paletteOpen = false;
            commands.openHistoryTask(taskId);
        },
        editScriptSource: (source) => {
            if (!state.script) {
                return;
            }
            state.script = applySourceEdit(state.script, source);
            // Only the tab dirty marker re-renders; the editor keeps focus.
            syncScriptTab();
            renderTabs();
        },
        validateScript: () => {
            if (!state.script || state.scriptBusy !== null) {
                return;
            }
            state.scriptBusy = 'validating';
            renderAll();
            void programDocuments.validateProgram(state.script.source).then((diagnostics) => {
                if (state.script) {
                    state.script = {
                        ...state.script,
                        diagnostics,
                        compileState: diagnostics.some((diagnostic) => diagnostic.severity === 'error') ? 'invalid' : 'valid',
                    };
                }
                state.scriptBusy = null;
                renderAll();
            }).catch(() => {
                state.scriptBusy = null;
                state.scriptError = 'Validation is unavailable.';
                renderAll();
            });
        },
        saveScript: () => {
            if (!state.script || state.scriptBusy !== null) {
                return;
            }
            const name = state.script.automationName ?? state.ui.automationName.trim();
            state.scriptBusy = 'saving';
            state.scriptError = null;
            renderAll();
            void programDocuments.saveProgram(state.script, name || undefined).then((document) => {
                state.script = document;
                state.ui.automationName = '';
                state.scriptBusy = null;
                syncScriptTab();
                renderAll();
            }).catch((error: unknown) => {
                state.scriptBusy = null;
                state.scriptError = error instanceof Error ? error.message : 'Saving failed.';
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
            state.scriptBusy = 'reloading';
            renderAll();
            void programDocuments.openProgram(name).then((document) => {
                state.script = document;
                state.ui.automationName = '';
                state.scriptBusy = null;
                syncScriptTab();
                renderAll();
            }).catch(() => {
                state.scriptBusy = null;
                state.scriptError = 'The automation source could not be loaded.';
                renderAll();
            });
        },
        discardScriptDraft: () => {
            state.script = null;
            state.scriptError = null;
            syncScriptTab();
            renderAll();
        },
        createDraft: () => {
            state.script = programDocuments.createDraft();
            state.scriptError = null;
            syncScriptTab();
            state.documents = { ...state.documents, activeId: SCRIPT_DOCUMENT_ID };
            renderAll();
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
        replayDemonstration: (name) => {
            state.paletteOpen = false;
            state.pendingRunName = name;
            commands.replayDemonstration(name);
        },
        pauseRun: (runId) => {
            if (!workbenchDocuments) {
                return;
            }
            void workbenchDocuments.pauseRun(runId).then(applyRunControlResult).catch(() => undefined);
        },
        resumeRun: (runId) => {
            if (!workbenchDocuments) {
                return;
            }
            void workbenchDocuments.resumeRun(runId).then(applyRunControlResult).catch(() => undefined);
        },
        stopRun: (runId) => {
            if (!workbenchDocuments) {
                return;
            }
            void workbenchDocuments.stopRun(runId).then(applyRunControlResult).catch(() => undefined);
        },
        retryRun: (runId) => {
            // Retry a failed saved run by starting a NEW run from the
            // automation name + pinned revision — never legacy retryTask.
            const run = state.serviceRuns.get(runId);
            const name = run?.automation.name;
            if (!workbenchDocuments || !run || name === undefined) {
                return;
            }
            startServiceRun(name, run.automation.revision);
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
        void workbenchDocuments.startRun(name, expectedRevision).then((result) => {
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

    const applyRunControlResult = (result: WorkbenchRunControlResult): void => {
        if (result.run) {
            updateServiceRun(result.run);
        }
        renderAll();
    };

    const resolveChatId = async (): Promise<string> => {
        if (!workbenchDocuments) {throw new Error('Workbench document service is unavailable.');}
        if (state.chatId !== null) {return state.chatId;}
        const snapshot = await workbenchDocuments.snapshot();
        const chatId = snapshotChatId(snapshot);
        if (chatId === null) {throw new Error('No conversation is available.');}
        state.chatId = chatId;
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
        if (state.script === null) {
            state.script = programDocuments.createDraft();
            syncScriptTab();
        }
        const baseSource = state.script.source;
        const baseName = state.script.automationName;
        state.buildBusy = true;
        state.buildError = null;
        state.entityNotice = null;
        state.ui.composer = '';
        state.documents = {...state.documents, activeId: SCRIPT_DOCUMENT_ID};
        renderAll();

        void resolveChatId()
            .then(async (chatId) => {
                const proposal = await workbenchDocuments.buildPropose(chatId, baseSource, instruction, baseName);
                state.workbenchChat = {status: 'ready', chat: proposal.chat};
                const current = state.script;
                const contextMatches = current !== null
                    && current.source === baseSource
                    && current.automationName === baseName;
                if (!contextMatches) {
                    const chat = await workbenchDocuments.buildDiscard(
                        proposal.proposalId,
                        'The Script changed while Build was authoring, so the proposed source was not applied.',
                    );
                    state.workbenchChat = {status: 'ready', chat};
                    state.buildError = 'Build did not overwrite your newer Script edit.';
                    return;
                }
                if (proposal.changed) {
                    state.script = applySourceEdit(current, proposal.source);
                    syncScriptTab();
                }
                const chat = await workbenchDocuments.buildCommit(proposal.proposalId);
                state.workbenchChat = {status: 'ready', chat};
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
    const appendToChat = (prompt: string): void => {
        if (!workbenchDocuments) {
            return;
        }
        const service = workbenchDocuments;
        void resolveChatId()
            .then((chatId) => service.appendUserMessage(chatId, prompt))
            .then((result) => {
                state.workbenchChat = { status: 'ready', chat: result.chat };
                state.ui.composer = '';
                renderAll();
            })
            .catch(() => {
                state.workbenchChat = { status: 'error', message: 'The message could not be sent.' };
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
        state.width = clampWidth(dragStartWidth + delta);
        applyPanelWidth();
    };
    const onPointerUp = (): void => {
        if (!dragging) {
            return;
        }
        dragging = false;
        opts.commands.resize(state.width);
    };
    const onWindowResize = (): void => {
        applyPanelWidth();
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('resize', onWindowResize);

    const onKeyDown = (event: KeyboardEvent): void => {
        if (state.collapsed) {
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
            event.preventDefault();
            state.paletteOpen = !state.paletteOpen;
            state.menuOpen = false;
            renderAll();
            return;
        }
        if ((event.ctrlKey || event.metaKey) && (event.key === '1' || event.key === '2')) {
            event.preventDefault();
            activateDocument(event.key === '1' ? SCRIPT_DOCUMENT_ID : CHAT_DOCUMENT_ID);
            return;
        }
        if (event.key !== 'Escape') {
            return;
        }
        if (state.ui.stopArmed) {
            state.ui.stopArmed = false;
            if (state.ui.stopArmTimer !== null) {
                clearTimeout(state.ui.stopArmTimer);
                state.ui.stopArmTimer = null;
            }
            renderAll();
            return;
        }
        if (state.ui.devConfirm) {
            state.ui.devConfirm = false;
            renderAll();
            return;
        }
        if (state.ui.denyOpen) {
            state.ui.denyOpen = false;
            renderAll();
            return;
        }
        if (state.menuOpen) {
            state.menuOpen = false;
            renderAll();
            return;
        }
        if (state.paletteOpen) {
            state.paletteOpen = false;
            renderAll();
            return;
        }
        if (state.overlay && state.view.reservation !== state.overlay) {
            state.overlay = null;
            renderAll();
            return;
        }
        if (shadow.activeElement?.getAttribute('data-rpa-product-composer') === 'true') {
            (shadow.activeElement as HTMLElement).blur();
            return;
        }
        collapsePanel();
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
        applyWorkbenchSnapshot(snapshot);
        state.chatId ??= snapshotChatId(snapshot);
        if (state.chatId !== null) {
            loadChat(state.chatId);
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

    const unmount = (): void => {
        if (state.ui.stopArmTimer !== null) {
            clearTimeout(state.ui.stopArmTimer);
        }
        document.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('resize', onWindowResize);
        host.remove();
    };

    syncDocuments(opts.view);
    if (opts.view.reservation === 'teach' || opts.view.reservation === 'annotate') {
        state.overlay = opts.view.reservation;
    }
    renderAll();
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
