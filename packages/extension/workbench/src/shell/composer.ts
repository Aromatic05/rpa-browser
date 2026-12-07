/**
 * Persistent composer shared by every Workbench document. The layout is kept
 * stable across Agent / Build / Run so switching semantics never shifts focus
 * or moves the primary action (spec §2.3, §7.1). The component is created once
 * and updated in place: the textarea node, its draft, focus and caret survive
 * streaming, document switches, mode changes, collapse and overlay cycles.
 */
import {t, translatePhrase as uiText} from '../i18n/index.js';
import type { CommandPort, WorkspaceProductView } from "../contracts/product";
import { isActiveActivity } from './projection.js';
import type {WorkbenchActiveTurn} from './workbenchDocuments.js';
import type {WorkbenchStagedAttachmentReference} from './attachmentStaging.js';
import type {ChatTurnMachine} from './chatMachine.js';
import { el, productIcon, type UiState } from "../ui/common";
import {readableAttachmentSize} from './attachments.js';

export type ComposerMode = 'agent' | 'build' | 'run';

export type ComposerAttachment = WorkbenchStagedAttachmentReference;

export const LARGE_PASTE_THRESHOLD = 2_000;

export type ComposerContext = {
    view: WorkspaceProductView;
    commands: CommandPort;
    ui: UiState;
    mode: ComposerMode;
    busy?: boolean;
    activeChatTurn?: WorkbenchActiveTurn;
    chatTurnMachine?: ChatTurnMachine;
    chatControlBusy?: 'pausing' | 'resuming' | 'stopping' | null;
    sendInstruction(text: string, attachments: readonly ComposerAttachment[]): void;
    amendInstruction?(text: string): void;
    restorePreviousInput?(): void;
    pauseChatTurn?(): void;
    resumeChatTurn?(): void;
    stopChatTurn?(): void;
    contextTokens?: readonly string[];
    attachments?: readonly ComposerAttachment[];
    attachmentError?: string | null;
    addTextAttachment?(content: string): void;
    addAttachmentFiles?(files: readonly File[]): void;
    removeAttachment?(attachmentId: string): void;
    clearAttachmentError?(): void;
    draftChanged?(text: string): void;
    setMode(mode: ComposerMode): void;
    openSettings(): void;
    rerender: () => void;
};

export type ComposerView = Readonly<{
    root: HTMLElement;
    update(ctx: ComposerContext): void;
}>;

export const COMPOSER_FIELD = 'rpa-product-composer';

type SendGuard = {ok: true} | {ok: false; reason: string};

const sendGuard = (ctx: ComposerContext): SendGuard => {
    if (ctx.busy === true) {return {ok: false, reason: t('composer.reason.busy')};}
    if (ctx.view.connection !== 'connected') {return {ok: false, reason: t('common.disconnected')};}
    if (ctx.mode !== 'run' && ctx.view.modelConfigured === false) {return {ok: false, reason: t('composer.reason.modelNotConfigured')};}
    if (ctx.view.startFault !== undefined) {return {ok: false, reason: t('composer.reason.unavailable')};}
    if (ctx.mode === 'agent' && ctx.chatTurnMachine?.active === true) {return {ok: false, reason: uiText(ctx.chatTurnMachine.label)};}
    if (isActiveActivity(ctx.view)) {return {ok: false, reason: t('composer.reason.workspaceBusy')};}
    if (ctx.mode !== 'run' && ctx.ui.composer.trim().length === 0 && (ctx.attachments?.length ?? 0) === 0) {
        return {ok: false, reason: t('composer.reason.empty')};
    }
    return {ok: true};
};

const AMENDABLE_CHAT_STATES = new Set(['pending_model', 'thinking', 'tool_running', 'responding']);

const canAmendCurrentTurn = (ctx: ComposerContext): boolean =>
    ctx.mode === 'agent'
    && ctx.activeChatTurn?.state === 'running'
    && ctx.chatTurnMachine !== undefined
    && AMENDABLE_CHAT_STATES.has(ctx.chatTurnMachine.state)
    && ctx.amendInstruction !== undefined;

const amendGuard = (ctx: ComposerContext): SendGuard => {
    if (!canAmendCurrentTurn(ctx)) {return {ok: false, reason: t('composer.reason.cannotAmend')};}
    if (ctx.busy === true) {return {ok: false, reason: t('composer.reason.busy')};}
    if (ctx.view.connection !== 'connected') {return {ok: false, reason: t('common.disconnected')};}
    if ((ctx.attachments?.length ?? 0) > 0) {return {ok: false, reason: t('composer.reason.amendTextOnly')};}
    if (ctx.ui.composer.trim().length === 0) {return {ok: false, reason: t('composer.reason.typeInstruction')};}
    return {ok: true};
};

const modeLabel = (mode: ComposerMode): string =>
    mode === 'agent' ? t('composer.mode.agent') : mode === 'build' ? t('composer.mode.build') : t('composer.mode.run');

const placeholderFor = (ctx: ComposerContext): string => {
    if (ctx.mode === 'build') {return t('composer.placeholder.build');}
    if (ctx.mode === 'run') {return '';}
    if (canAmendCurrentTurn(ctx)) {return t('composer.placeholder.agentRunning');}
    return t('composer.placeholder.agent');
};

const modeButton = (mode: ComposerMode, label: string): HTMLButtonElement => {
    const node = window.document.createElement('button');
    node.type = 'button';
    node.className = 'rpa-composer-mode';
    node.textContent = label;
    node.dataset.rpaProductMode = mode;
    node.setAttribute('aria-pressed', 'false');
    node.addEventListener('mousedown', (event) => {
        // Keep the editor/composer focus stable while mode changes.
        event.preventDefault();
    });
    return node;
};

export const createComposer = (initial: ComposerContext): ComposerView => {
    let ctx = initial;
    const wrap = el('div', 'rpa-composer');
    wrap.dataset.rpaProductComposerRoot = ctx.mode;

    const textarea = window.document.createElement('textarea');
    textarea.className = 'rpa-composer-input';
    textarea.placeholder = placeholderFor(ctx);
    textarea.setAttribute('data-rpa-product-composer', 'true');
    textarea.setAttribute('aria-label', t('composer.aria'));
    textarea.value = ctx.ui.composer;
    textarea.rows = 1;
    textarea.spellcheck = false;

    const controls = el('div', 'rpa-composer-controls');
    const modes = el('div', 'rpa-composer-modes');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', t('composer.modeGroupAria'));
    const modeButtons: Array<{mode: ComposerMode; node: HTMLButtonElement}> = [];
    for (const mode of ['agent', 'build', 'run'] as const) {
        const node = modeButton(mode, modeLabel(mode));
        node.addEventListener('click', () => {ctx.setMode(mode);});
        modeButtons.push({mode, node});
        modes.append(node);
    }

    const primaryButton = window.document.createElement('button');
    primaryButton.type = 'button';
    primaryButton.className = 'rpa-symbol-button rpa-composer-send';
    primaryButton.dataset.rpaProductAction = 'send';

    const amendButton = window.document.createElement('button');
    amendButton.type = 'button';
    amendButton.className = 'rpa-symbol-button rpa-composer-amend';
    amendButton.dataset.rpaProductAction = 'amend-chat-turn';
    amendButton.append(productIcon('send'));
    amendButton.setAttribute('aria-label', t('composer.action.amendTitle'));

    const primaryActions = el('div', 'rpa-composer-primary-actions');

    const attachmentInput = window.document.createElement('input');
    attachmentInput.type = 'file';
    attachmentInput.multiple = true;
    attachmentInput.accept = 'text/*,application/json,application/xml,application/yaml,application/x-yaml,application/toml,image/png,image/jpeg,image/webp';
    attachmentInput.hidden = true;
    attachmentInput.dataset.rpaProductAttachmentInput = 'true';
    const attachmentButton = window.document.createElement('button');
    attachmentButton.type = 'button';
    attachmentButton.className = 'rpa-symbol-button rpa-composer-attach';
    attachmentButton.dataset.rpaProductAction = 'attach';
    attachmentButton.setAttribute('aria-label', t('composer.action.attach'));
    attachmentButton.title = t('composer.action.attach');
    attachmentButton.append(productIcon('attachment'));
    attachmentButton.addEventListener('mousedown', (event) => {event.preventDefault();});
    attachmentButton.addEventListener('click', () => {
        ctx.clearAttachmentError?.();
        attachmentInput.click();
    });
    attachmentInput.addEventListener('change', () => {
        const files = attachmentInput.files ? Array.from(attachmentInput.files) : [];
        attachmentInput.value = '';
        if (files.length > 0) {ctx.addAttachmentFiles?.(files);}
    });

    let contextHost: HTMLElement | null = null;
    let settingsNotice: HTMLElement | null = null;
    let attachmentHost: HTMLElement | null = null;
    let attachmentNotice: HTMLElement | null = null;

    const refresh = (): void => {
        const machine = ctx.mode === 'agent' ? ctx.chatTurnMachine : undefined;
        const amendment = amendGuard(ctx);
        amendButton.hidden = !canAmendCurrentTurn(ctx);
        amendButton.disabled = !amendment.ok;
        amendButton.setAttribute('aria-label', t('composer.action.amendTitle'));
        amendButton.title = amendment.ok ? t('composer.action.amendTitle') : amendment.reason;
        primaryButton.replaceChildren();
        if (machine?.primaryAction === 'stop') {
            primaryButton.append(productIcon('stop'));
            primaryButton.dataset.rpaProductAction = machine.state === 'stopping' ? 'stopping-chat-turn' : 'stop-chat-turn';
            primaryButton.setAttribute('aria-label', machine.state === 'stopping' ? t('composer.action.stopping') : t('composer.action.stop'));
            primaryButton.title = machine.state === 'stopping' ? uiText(machine.label) : t('composer.action.stop');
            primaryButton.disabled = machine.primaryDisabled;
        } else if (machine?.primaryAction === 'continue') {
            primaryButton.append(productIcon('continue'));
            primaryButton.dataset.rpaProductAction = machine.state === 'resuming' ? 'resuming-chat-turn' : 'resume-chat-turn';
            primaryButton.setAttribute('aria-label', machine.state === 'resuming' ? t('composer.action.continuing') : t('composer.action.continue'));
            primaryButton.title = machine.state === 'resuming' ? uiText(machine.label) : t('composer.action.continue');
            primaryButton.disabled = machine.primaryDisabled;
        } else {
            primaryButton.append(productIcon(ctx.mode === 'run' ? 'run' : 'send'));
            primaryButton.dataset.rpaProductAction = 'send';
            primaryButton.setAttribute('aria-label', ctx.mode === 'run' ? t('composer.action.runCurrentScript') : t('composer.action.send'));
            const guard = sendGuard(ctx);
            primaryButton.disabled = !guard.ok;
            primaryButton.title = guard.ok
                ? (ctx.mode === 'run' ? t('composer.action.runCurrentScript') : t('composer.action.send'))
                : guard.reason;
        }
        textarea.style.height = 'auto';
        textarea.style.height = `${String(Math.min(128, Math.max(34, textarea.scrollHeight)))}px`;
    };

    const send = (): void => {
        if (canAmendCurrentTurn(ctx)) {
            if (!amendGuard(ctx).ok) {return;}
            ctx.amendInstruction?.(ctx.ui.composer.trim());
            return;
        }
        if (!sendGuard(ctx).ok) {return;}
        ctx.sendInstruction(ctx.ui.composer.trim(), ctx.mode === 'agent' ? (ctx.attachments ?? []) : []);
    };

    amendButton.addEventListener('click', send);

    primaryButton.addEventListener('click', () => {
        const machine = ctx.mode === 'agent' ? ctx.chatTurnMachine : undefined;
        if (machine?.primaryAction === 'stop') {
            ctx.stopChatTurn?.();
            return;
        }
        if (machine?.primaryAction === 'continue') {
            ctx.resumeChatTurn?.();
            return;
        }
        send();
    });
    textarea.addEventListener('input', () => {
        ctx.ui.composer = textarea.value;
        ctx.draftChanged?.(textarea.value);
        refresh();
    });
    textarea.addEventListener('paste', (event: ClipboardEvent) => {
        if (ctx.mode !== 'agent') {return;}
        const files = event.clipboardData?.files ? Array.from(event.clipboardData.files) : [];
        if (files.length > 0 && ctx.addAttachmentFiles) {
            event.preventDefault();
            ctx.addAttachmentFiles(files);
            return;
        }
        const pasted = event.clipboardData?.getData('text/plain') ?? '';
        if (pasted.length >= LARGE_PASTE_THRESHOLD && ctx.addTextAttachment) {
            event.preventDefault();
            ctx.addTextAttachment(pasted);
        }
    });
    textarea.addEventListener('dragover', (event: DragEvent) => {
        if (ctx.mode !== 'agent' || !ctx.addAttachmentFiles || !event.dataTransfer?.types.includes('Files')) {return;}
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
    });
    textarea.addEventListener('drop', (event: DragEvent) => {
        if (ctx.mode !== 'agent' || !ctx.addAttachmentFiles) {return;}
        const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
        if (files.length === 0) {return;}
        event.preventDefault();
        ctx.addAttachmentFiles(files);
    });
    textarea.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.isComposing) {return;}
        if (event.key === 'ArrowUp' && textarea.value.length === 0 && ctx.restorePreviousInput) {
            event.preventDefault();
            ctx.restorePreviousInput();
            return;
        }
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            send();
        }
    });

    const syncMode = (): void => {
        wrap.dataset.rpaProductComposerRoot = ctx.mode;
        textarea.hidden = ctx.mode === 'run';
        textarea.setAttribute('aria-hidden', ctx.mode === 'run' ? 'true' : 'false');
        textarea.setAttribute('aria-label', t('composer.aria'));
        modes.setAttribute('aria-label', t('composer.modeGroupAria'));
        for (const {mode, node} of modeButtons) {
            node.textContent = modeLabel(mode);
            node.classList.toggle('rpa-composer-mode--active', ctx.mode === mode);
            node.setAttribute('aria-pressed', ctx.mode === mode ? 'true' : 'false');
        }
        attachmentButton.setAttribute('aria-label', t('composer.action.attach'));
        attachmentButton.title = t('composer.action.attach');
    };

    const syncContext = (): void => {
        const tokens = ctx.mode === 'run' ? [] : (ctx.contextTokens ?? []);
        if (tokens.length === 0) {
            contextHost?.remove();
            contextHost = null;
            return;
        }
        contextHost ??= el('div', 'rpa-composer-contexts');
        if (!contextHost.isConnected) {wrap.prepend(contextHost);}
        contextHost.replaceChildren(...tokens.map((token) => {
            const chip = el('span', 'rpa-composer-context', [token]);
            chip.dataset.rpaComposerContext = token;
            return chip;
        }));
    };

    const syncAttachments = (): void => {
        const attachments = ctx.mode === 'agent' ? (ctx.attachments ?? []) : [];
        if (attachments.length === 0) {
            attachmentHost?.remove();
            attachmentHost = null;
        } else {
            attachmentHost ??= el('div', 'rpa-composer-attachments');
            if (!attachmentHost.isConnected) {wrap.prepend(attachmentHost);}
            attachmentHost.replaceChildren(...attachments.map((attachment) => {
                const chip = el('div', 'rpa-composer-attachment');
                chip.dataset.rpaComposerAttachment = attachment.attachmentId;
                chip.append(
                    productIcon(attachment.kind === 'image' ? 'page' : 'attachment'),
                    el('span', 'rpa-composer-attachment-name', [attachment.name]),
                    el('span', 'rpa-composer-attachment-size', [readableAttachmentSize(attachment.size)]),
                );
                const remove = window.document.createElement('button');
                remove.type = 'button';
                remove.className = 'rpa-symbol-button rpa-composer-attachment-remove';
                remove.dataset.rpaProductAction = `remove-attachment:${attachment.attachmentId}`;
                remove.setAttribute('aria-label', t('composer.action.removeAttachment', {name: attachment.name}));
                remove.title = t('composer.action.removeAttachment', {name: attachment.name});
                remove.append(productIcon('close'));
                remove.addEventListener('click', () => {ctx.removeAttachment?.(attachment.attachmentId);});
                chip.append(remove);
                return chip;
            }));
        }
        const message = ctx.mode === 'agent' ? ctx.attachmentError : null;
        if (message) {
            attachmentNotice ??= el('div', 'rpa-composer-attachment-error');
            attachmentNotice.textContent = message;
            if (!attachmentNotice.isConnected) {wrap.prepend(attachmentNotice);}
        } else {
            attachmentNotice?.remove();
            attachmentNotice = null;
        }
        attachmentButton.hidden = ctx.mode !== 'agent' || !ctx.addAttachmentFiles;
    };

    const syncSettingsNotice = (): void => {
        const show = ctx.view.modelConfigured === false && ctx.mode !== 'run';
        if (show) {
            if (!settingsNotice) {
                settingsNotice = el('button', 'rpa-composer-notice', [t('composer.notice.modelNotConfigured')]);
                settingsNotice.dataset.rpaProductAction = 'model-settings';
                settingsNotice.addEventListener('click', () => {ctx.openSettings();});
                wrap.append(settingsNotice);
            } else {
                settingsNotice.textContent = t('composer.notice.modelNotConfigured');
            }
        } else if (settingsNotice) {
            settingsNotice.remove();
            settingsNotice = null;
        }
    };

    const update = (next: ComposerContext): void => {
        ctx = next;
        if (textarea.value !== ctx.ui.composer) {
            // External change (send cleared the draft, newTask reset it) — do
            // not clobber while the user is actively typing into this element.
            textarea.value = ctx.ui.composer;
        }
        textarea.placeholder = placeholderFor(ctx);
        syncMode();
        syncContext();
        syncAttachments();
        syncSettingsNotice();
        refresh();
    };

    primaryActions.append(amendButton, primaryButton);
    controls.append(attachmentButton, modes, primaryActions);
    wrap.append(attachmentInput, textarea, controls);

    syncMode();
    syncContext();
    syncAttachments();
    syncSettingsNotice();
    refresh();
    return {root: wrap, update};
};