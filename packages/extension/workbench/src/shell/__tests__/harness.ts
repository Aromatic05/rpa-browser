import { JSDOM } from 'jsdom';
import { mountProductUI } from '../mount.js';
import type { ProductUIHandle, ProductUIOptions } from '../mount.js';
import type { WorkbenchPageFactories } from '../context.js';
import { renderAnnotateOverlay, renderTeachOverlay } from '../../pages/authoring.js';
import { createChatDocumentView } from '../../pages/chat.js';
import { createResourceDocumentView } from '../../pages/resource.js';
import { createRunDocumentView, createServiceRunDocumentView } from '../../pages/run.js';
import { createScriptDocumentView } from '../../editor/script.js';
import type {
    AgentTaskView,
    CommandPort,
    InteractionRequest,
    LibrarySummary,
    WorkspaceActivityKind,
    WorkspaceProductView,
} from "../../contracts/product";
import type { ProgramDocumentService } from '../programDocument.js';
import type { WorkbenchDocumentService } from '../workbenchDocuments.js';
import type {RpaLanguageService} from "../../contracts/language";
import type {WorkbenchPresentationStore} from '../presentation.js';
import type {WorkbenchAttachmentStagingStore} from '../attachmentStaging.js';

const workbenchPages: WorkbenchPageFactories = {
    createScriptDocumentView,
    createChatDocumentView,
    createResourceDocumentView,
    createRunDocumentView,
    createServiceRunDocumentView,
    renderTeachOverlay,
    renderAnnotateOverlay,
};

export type CommandCall = { name: string; args: unknown[] };

export const createCommandRecorder = (): { commands: CommandPort; calls: CommandCall[] } => {
    const calls: CommandCall[] = [];
    const record = (name: string) => (...args: unknown[]): void => {
        calls.push({ name, args });
    };
    const commands: CommandPort = {
        startTask: record('startTask'),
        pauseTask: record('pauseTask'),
        resumeTask: record('resumeTask'),
        stopTask: record('stopTask'),
        retryTask: record('retryTask'),
        openHistoryTask: record('openHistoryTask'),
        closeHistoryTask: record('closeHistoryTask'),
        openTeach: record('openTeach'),
        openAnnotate: record('openAnnotate'),
        closeAnnotate: record('closeAnnotate'),
        openCurrentActivity: record('openCurrentActivity'),
        startTeach: record('startTeach'),
        stopTeach: record('stopTeach'),
        saveTeach: record('saveTeach'),
        discardTeach: record('discardTeach'),
        newTask: record('newTask'),
        saveAutomation: record('saveAutomation'),
        runAutomation: record('runAutomation'),
        replayDemonstration: record('replayDemonstration'),
        editPageKnowledge: record('editPageKnowledge'),
        approve: record('approve'),
        deny: record('deny'),
        answerClarification: record('answerClarification'),
        chooseRecovery: record('chooseRecovery'),
        beginHumanGuidance: record('beginHumanGuidance'),
        returnControl: record('returnControl'),
        reconnect: record('reconnect'),
        openModelSettings: record('openModelSettings'),
        openInteractionConfirmation: record('openInteractionConfirmation'),
    };
    return { commands, calls };
};

export type MountOptions = {
    initialWidth?: number;
    now?: () => number;
    renderDeveloperSurface?: ProductUIOptions['renderDeveloperSurface'];
    programDocuments?: ProgramDocumentService;
    workbenchDocuments?: WorkbenchDocumentService;
    languageService?: Promise<RpaLanguageService>;
    presentation?: WorkbenchPresentationStore;
    attachmentStaging?: WorkbenchAttachmentStagingStore;
    keybindings?: ProductUIOptions['keybindings'];
    pageContextLabel?: string;
    modelSettings?: ProductUIOptions['modelSettings'];
    locale?: ProductUIOptions['locale'];
    initialModelSettingsOpen?: boolean;
    autoOpenModelSettingsWhenUnconfigured?: boolean;
    trustedInteractionSurface?: boolean;
    /** Test seam over the production page-factory injection contract. */
    pages?: Partial<WorkbenchPageFactories>;
};

export type MountResult = {
    dom: JSDOM;
    handle: ProductUIHandle;
    root: HTMLElement;
    shadow: ShadowRoot;
    host: HTMLElement;
    launcher: HTMLButtonElement;
    panel: HTMLElement;
    body: HTMLElement;
    composerHost: HTMLElement;
    commands: CommandPort;
    calls: CommandCall[];
    cleanup: () => void;
};

export const mount = (view: WorkspaceProductView, opts: MountOptions = {}): MountResult => {
    const domOptions = {
        url: 'https://example.test/orders',
        pretendToBeVisual: true,
    };
    const dom = new JSDOM('<!doctype html><html><body></body></html>', domOptions);
    let nextAnimationFrameId = 1;
    let animationFramesClosed = false;
    const animationFrames = new Map<number, ReturnType<typeof setTimeout>>();
    dom.window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
        const id = nextAnimationFrameId++;
        if (animationFramesClosed) {return id;}
        const timer = setTimeout(() => {
            animationFrames.delete(id);
            if (animationFramesClosed) {return;}
            callback(Date.now());
        }, 0);
        animationFrames.set(id, timer);
        return id;
    };
    dom.window.cancelAnimationFrame = (id: number): void => {
        const timer = animationFrames.get(id);
        if (timer !== undefined) {clearTimeout(timer);}
        animationFrames.delete(id);
    };
    const previous = {
        window: globalThis.window,
        Window: globalThis.Window,
        document: globalThis.document,
        HTMLElement: globalThis.HTMLElement,
        HTMLButtonElement: globalThis.HTMLButtonElement,
        HTMLInputElement: globalThis.HTMLInputElement,
        HTMLSelectElement: globalThis.HTMLSelectElement,
        HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
        HTMLOptionElement: globalThis.HTMLOptionElement,
        Event: globalThis.Event,
        KeyboardEvent: globalThis.KeyboardEvent,
        MutationObserver: globalThis.MutationObserver,
        Node: globalThis.Node,
        Range: globalThis.Range,
        location: globalThis.location,
    };
    Object.assign(globalThis, {
        window: dom.window,
        Window: dom.window.Window,
        document: dom.window.document,
        HTMLElement: dom.window.HTMLElement,
        HTMLButtonElement: dom.window.HTMLButtonElement,
        HTMLInputElement: dom.window.HTMLInputElement,
        HTMLSelectElement: dom.window.HTMLSelectElement,
        HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
        HTMLOptionElement: dom.window.HTMLOptionElement,
        Event: dom.window.Event,
        KeyboardEvent: dom.window.KeyboardEvent,
        MutationObserver: dom.window.MutationObserver,
        Node: dom.window.Node,
        Range: dom.window.Range,
        location: dom.window.location,
    });
    if (typeof dom.window.Range.prototype.getClientRects !== 'function') {
        Object.defineProperty(dom.window.Range.prototype, 'getClientRects', {
            configurable: true,
            value: () => [],
        });
    }
    if (typeof dom.window.Range.prototype.getBoundingClientRect !== 'function') {
        Object.defineProperty(dom.window.Range.prototype, 'getBoundingClientRect', {
            configurable: true,
            value: () => ({
                x: 0,
                y: 0,
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                width: 0,
                height: 0,
                toJSON: () => ({}),
            }),
        });
    }
    const { commands, calls } = createCommandRecorder();
    // eslint-disable-next-line @typescript-eslint/unbound-method -- intentionally restored below and invoked with the mounted element via .call().
    const nativeAttachShadow = dom.window.Element.prototype.attachShadow;
    const mountedShadow: {value: ShadowRoot | null} = {value: null};
    dom.window.Element.prototype.attachShadow = function(this: Element, init: ShadowRootInit): ShadowRoot {
        const created = nativeAttachShadow.call(this, init);
        if (this instanceof dom.window.HTMLElement && this.id === 'rpa-product-panel') {mountedShadow.value = created;}
        return created;
    };
    let handle: ProductUIHandle;
    try {
        handle = mountProductUI({
            view,
            commands,
            pages: {...workbenchPages, ...opts.pages},
            initialWidth: opts.initialWidth,
            now: opts.now,
            renderDeveloperSurface: opts.renderDeveloperSurface,
            programDocuments: opts.programDocuments,
            workbenchDocuments: opts.workbenchDocuments,
            presentation: opts.presentation,
            attachmentStaging: opts.attachmentStaging,
            keybindings: opts.keybindings,
            pageContextLabel: opts.pageContextLabel,
            languageService: opts.languageService,
            modelSettings: opts.modelSettings,
            locale: opts.locale,
            initialModelSettingsOpen: opts.initialModelSettingsOpen,
            autoOpenModelSettingsWhenUnconfigured: opts.autoOpenModelSettingsWhenUnconfigured,
            trustedInteractionSurface: opts.trustedInteractionSurface,
        });
    } finally {
        dom.window.Element.prototype.attachShadow = nativeAttachShadow;
    }
    const host = document.getElementById('rpa-product-panel') as HTMLElement;
    const shadow = mountedShadow.value;
    if (shadow === null) {throw new Error('Workbench ShadowRoot was not created');}
    const launcher = shadow.querySelector('[data-rpa-product-launcher]') as HTMLButtonElement;
    const panel = shadow.querySelector('[data-rpa-product-panel]') as HTMLElement;
    const body = shadow.querySelector('.rpa-body') as HTMLElement;
    const composerHost = shadow.querySelector('.rpa-composer-host') as HTMLElement;
    return {
        dom,
        handle,
        root: shadow.querySelector('.rpa-root') as HTMLElement,
        shadow,
        host,
        launcher,
        panel,
        body,
        composerHost,
        commands,
        calls,
        cleanup: () => {
            animationFramesClosed = true;
            handle.unmount();
            for (const timer of animationFrames.values()) {clearTimeout(timer);}
            animationFrames.clear();
            Object.assign(globalThis, previous);
            dom.window.close();
        },
    };
};

export const flush = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
};

export const openPanel = (fixture: MountResult): void => {
    fixture.launcher.click();
};

export const bodyText = (fixture: MountResult): string => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
    return fixture.body.textContent ?? '';
};

export const composerText = (fixture: MountResult): string => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
    return fixture.composerHost.textContent ?? '';
};

/** Labels of the document tabs, left to right. */
export const tabLabels = (fixture: MountResult): string[] =>
    Array.from(fixture.shadow.querySelectorAll('[data-rpa-product-tab] .rpa-tab-activate')).map(
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        (node) => node.textContent ?? '',
    );

export const activeDocumentKind = (fixture: MountResult): string =>
    fixture.body.dataset.rpaProductDocument ?? '';

export const clickTab = (fixture: MountResult, id: string): void => {
    const tab = fixture.shadow.querySelector(`[data-rpa-product-tab="${id}"]`);
    if (!tab) {
        throw new Error(`tab ${id} not found`);
    }
    const activate = tab.querySelector('.rpa-tab-activate');
    if (!activate) {
        throw new Error(`tab ${id} has no activation control`);
    }
    (activate as HTMLElement).click();
};

export const clickAction = (fixture: MountResult, action: string): void => {
    const node = fixture.shadow.querySelector(`[data-rpa-product-action="${action}"]`);
    if (!node) {
        throw new Error(`action ${action} not found`);
    }
    (node as HTMLButtonElement).click();
};

export const composerInput = (fixture: MountResult): HTMLTextAreaElement => {
    const node = fixture.shadow.querySelector('[data-rpa-product-composer]');
    if (!node) {
        throw new Error('composer not found');
    }
    return node as HTMLTextAreaElement;
};

export const typeIntoComposer = (fixture: MountResult, value: string): void => {
    const input = composerInput(fixture);
    input.value = value;
    input.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
};

export const typeInto = (fixture: MountResult, field: string, value: string): void => {
    const found = fixture.shadow.querySelector(`[data-rpa-product-field="${field}"]`);
    if (!found) {
        throw new Error(`field ${field} not found`);
    }
    const input = found as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    input.value = value;
    input.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
};

export const keydown = (fixture: MountResult, key: string, opts: { ctrl?: boolean; meta?: boolean; shift?: boolean } = {}): void => {
    fixture.dom.window.document.dispatchEvent(
        new fixture.dom.window.KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ctrlKey: opts.ctrl ?? false,
            metaKey: opts.meta ?? false,
            shiftKey: opts.shift ?? false,
        }),
    );
};

export const emptyLibrary = (): LibrarySummary => ({
    automations: [],
    procedures: [],
    recoveries: [],
    demonstrations: [],
    pageKnowledge: [],
});

export const idleView = (): WorkspaceProductView => ({
    workspace: 'ws-1',
    activity: {revision: 1, kind: 'idle', humanControl: 'none'},
    connection: 'connected',
    librarySummary: emptyLibrary(),
    history: [],
});

export const runningTask = (overrides: Partial<AgentTaskView> = {}): AgentTaskView => ({
    taskId: 'task-1',
    status: 'running',
    phase: undefined,
    title: 'Order form fill',
    promptSummary: 'Fill the order form and submit the delivery address',
    timeline: [
        { kind: 'task_created', summary: 'Fill the order form and submit the delivery address', at: 1000 },
        { kind: 'assistant_output', text: 'On it — filling the form.', at: 2000 },
    ],
    reportAvailable: false,
    resumable: false,
    ...overrides,
});

export const runningView = (overrides: Partial<AgentTaskView> = {}): WorkspaceProductView => ({
    workspace: 'ws-1',
    activity: {revision: 1, kind: 'agent', humanControl: 'none', ownerTaskId: 'task-1', phase: 'active'},
    connection: 'connected',
    activeTask: runningTask(overrides),
    librarySummary: emptyLibrary(),
    history: [],
});

export const waitingView = (interaction: InteractionRequest): WorkspaceProductView => ({
    workspace: 'ws-1',
    activity: {revision: 1, kind: 'agent', humanControl: 'none', ownerTaskId: 'task-1', phase: 'waiting'},
    connection: 'connected',
    activeTask: runningTask({ status: 'waiting_for_user', interaction }),
    librarySummary: emptyLibrary(),
    history: [],
});

export const libraryView = (activityKind: WorkspaceActivityKind = 'idle'): WorkspaceProductView => ({
    workspace: 'ws-1',
    activity: {
        revision: 1,
        kind: activityKind,
        humanControl: 'none',
        ...(activityKind === 'agent' ? {ownerTaskId: 'task-1', phase: 'active' as const} : {}),
    },
    connection: 'connected',
    ...(activityKind === 'agent' ? { activeTask: runningTask() } : {}),
    librarySummary: {
        automations: [{ name: 'Submit weekly report', description: 'Generates and sends the weekly report.' }],
        procedures: [{ name: 'Ensure login', health: 'needs_review' }],
        recoveries: [{ name: 'Renew session' }],
        demonstrations: [{ name: 'New vendor onboarding', stepCount: 12 }],
        pageKnowledge: [
            { profileName: 'orders', label: 'Orders page', pageKind: 'form', urlPattern: '/orders', entityCount: 1 },
        ],
    },
    history: [],
});
