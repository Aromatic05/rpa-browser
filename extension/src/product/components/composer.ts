/**
 * Persistent composer shared by every Workbench document. The layout is kept
 * stable across Agent / Build / Run so switching semantics never shifts focus
 * or moves the primary action.
 */
import type { CommandPort, WorkspaceProductView } from '../model/contracts.js';
import { isActiveActivity } from '../model/projection.js';
import { el, productIcon, type UiState } from './common.js';

export type ComposerMode = 'agent' | 'build' | 'run';

export type ComposerContext = {
    view: WorkspaceProductView;
    commands: CommandPort;
    ui: UiState;
    mode: ComposerMode;
    busy?: boolean;
    sendInstruction(text: string): void;
    buildContextName?: string;
    setMode(mode: ComposerMode): void;
    openSettings(): void;
    rerender: () => void;
};

export const COMPOSER_FIELD = 'rpa-product-composer';

type SendGuard = {ok: true} | {ok: false; reason: string};

const sendGuard = (ctx: ComposerContext): SendGuard => {
    if (ctx.busy === true) {return {ok: false, reason: 'Busy'};}
    if (ctx.view.connection !== 'connected') {return {ok: false, reason: 'Disconnected'};}
    if (ctx.mode !== 'run' && ctx.view.modelConfigured === false) {return {ok: false, reason: 'Model not configured'};}
    if (ctx.view.startError !== undefined) {return {ok: false, reason: 'Unavailable'};}
    if (isActiveActivity(ctx.view)) {return {ok: false, reason: 'Workspace busy'};}
    if (ctx.mode !== 'run' && ctx.ui.composer.trim().length === 0) {return {ok: false, reason: 'Empty'};}
    return {ok: true};
};

const placeholderFor = (mode: ComposerMode): string => {
    if (mode === 'build') {return 'Describe the change to make…';}
    if (mode === 'run') {return 'Run inputs or context…';}
    return 'Ask or tell the agent what to do…';
};

const send = (ctx: ComposerContext): void => {
    if (!sendGuard(ctx).ok) {return;}
    ctx.sendInstruction(ctx.ui.composer.trim());
};

const modeButton = (ctx: ComposerContext, mode: ComposerMode, label: string): HTMLButtonElement => {
    const node = window.document.createElement('button');
    node.type = 'button';
    node.className = `rpa-composer-mode${ctx.mode === mode ? ' rpa-composer-mode--active' : ''}`;
    node.textContent = label;
    node.dataset.rpaProductMode = mode;
    node.setAttribute('aria-pressed', ctx.mode === mode ? 'true' : 'false');
    node.addEventListener('mousedown', (event) => {
        // Keep the editor/composer focus stable while mode changes.
        event.preventDefault();
    });
    node.addEventListener('click', () => {ctx.setMode(mode);});
    return node;
};

export const renderComposer = (root: HTMLElement, ctx: ComposerContext): void => {
    const wrap = el('div', 'rpa-composer');
    wrap.dataset.rpaProductComposerRoot = ctx.mode;

    const textarea = window.document.createElement('textarea');
    textarea.className = 'rpa-composer-input';
    textarea.placeholder = placeholderFor(ctx.mode);
    textarea.setAttribute('data-rpa-product-composer', 'true');
    textarea.setAttribute('aria-label', 'Workbench composer');
    textarea.value = ctx.ui.composer;
    textarea.rows = 1;
    textarea.spellcheck = false;

    const controls = el('div', 'rpa-composer-controls');
    const modes = el('div', 'rpa-composer-modes');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', 'Interaction mode');
    modes.append(
        modeButton(ctx, 'agent', 'Agent'),
        modeButton(ctx, 'build', 'Build'),
        modeButton(ctx, 'run', 'Run'),
    );

    const sendButton = window.document.createElement('button');
    sendButton.type = 'button';
    sendButton.className = 'rpa-symbol-button rpa-composer-send';
    sendButton.append(productIcon('send'));
    sendButton.dataset.rpaProductAction = 'send';
    sendButton.setAttribute('aria-label', ctx.mode === 'run' ? 'Run current script' : 'Send');
    sendButton.setAttribute('title', ctx.mode === 'run' ? 'Run current script' : 'Send');

    const refresh = (): void => {
        const guard = sendGuard(ctx);
        sendButton.disabled = !guard.ok;
        sendButton.title = guard.ok
            ? (ctx.mode === 'run' ? 'Run current script' : 'Send')
            : guard.reason;
        textarea.style.height = 'auto';
        textarea.style.height = `${String(Math.min(128, Math.max(34, textarea.scrollHeight)))}px`;
    };
    sendButton.addEventListener('click', () => {send(ctx);});
    textarea.addEventListener('input', () => {
        ctx.ui.composer = textarea.value;
        refresh();
    });
    textarea.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.isComposing) {return;}
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            send(ctx);
        }
    });

    controls.append(modes, sendButton);
    wrap.append(textarea, controls);

    if (ctx.mode === 'build' && ctx.buildContextName !== undefined) {
        const context = el('div', 'rpa-composer-context');
        context.textContent = `@${ctx.buildContextName}`;
        wrap.prepend(context);
    }
    if (ctx.view.modelConfigured === false && ctx.mode !== 'run') {
        const notice = el('button', 'rpa-composer-notice', ['Model not configured · Open Settings']);
        notice.dataset.rpaProductAction = 'model-settings';
        notice.addEventListener('click', () => {ctx.openSettings();});
        wrap.append(notice);
    }

    refresh();
    root.append(wrap);
};
