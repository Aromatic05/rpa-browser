/**
 * Shared Agent Composer (AgentProductUI §4): fixed to the bottom of the
 * Workbench shell, visible across Script/Chat/Run/Resource documents — it is
 * NOT part of the Chat tab. Agent and Build are Composer interaction modes
 * (W6), never top-level pages.
 *
 * Mutation guard (spec §4.4): while a browser-mutating activity owns the
 * workspace reservation, Send stays disabled but the Composer remains visible
 * and editable. Until Task Amendment exists, new instructions wait for the
 * current activity instead of being queued.
 */
import { uiText } from '../../shared/ui_locale.js';
import type { CommandPort, WorkspaceProductView } from '../model/contracts.js';
import { isActiveActivity } from '../model/projection.js';
import { button, el, hint, muted, type UiState } from './common.js';

export type ComposerMode = 'agent' | 'build';

export type ComposerContext = {
    view: WorkspaceProductView;
    commands: CommandPort;
    ui: UiState;
    mode: ComposerMode;
    /**
     * Build context identity: the name of the open Script document (or the
     * unsaved-draft label). Undefined means no Script buffer is open; Build
     * then shows it truthfully instead of promising an auto-created draft.
     */
    buildContextName?: string;
    setMode(mode: ComposerMode): void;
    rerender: () => void;
};

export const COMPOSER_FIELD = 'rpa-product-composer';

type SendGuard =
    | { ok: true }
    | { ok: false; reason: 'empty' | 'disconnected' | 'model' | 'busy' | 'error' };

const sendGuard = (ctx: ComposerContext): SendGuard => {
    if (ctx.view.connection !== 'connected') {
        return { ok: false, reason: 'disconnected' };
    }
    if (ctx.view.modelConfigured === false) {
        return { ok: false, reason: 'model' };
    }
    if (ctx.view.startError !== undefined) {
        return { ok: false, reason: 'error' };
    }
    if (isActiveActivity(ctx.view)) {
        return { ok: false, reason: 'busy' };
    }
    if (ctx.ui.composer.trim().length === 0) {
        return { ok: false, reason: 'empty' };
    }
    return { ok: true };
};

const guardHint = (ctx: ComposerContext, guard: SendGuard): string | null => {
    if (guard.ok) {
        return null;
    }
    switch (guard.reason) {
        case 'disconnected':
            return uiText('Disconnected — showing last known state.');
        case 'model':
            return uiText('Connect a model once, then send your instruction.');
        case 'error':
            return ctx.view.startError?.kind === 'workspace'
                ? uiText('No active workspace for this tab.')
                : uiText('The agent could not start. See the notice above.');
        case 'busy':
            return uiText('The workspace is busy. Wait for the current activity or stop it.');
        case 'empty':
            return ctx.mode === 'build'
                ? uiText('Describe the automation to build or change.')
                : uiText('Ask or tell the agent what to do on this page.');
    }
};

const send = (ctx: ComposerContext): void => {
    const text = ctx.ui.composer.trim();
    if (text.length === 0) {
        return;
    }
    // Compat mapping: the current backend exposes a single typed intent
    // (startTask) for Agent instructions. Build mode shares it until a
    // dedicated Build channel exists; the mode is still tracked so the
    // document context binding can be wired later without changing the UI.
    ctx.commands.startTask(text);
};

export const renderComposer = (root: HTMLElement, ctx: ComposerContext): void => {
    const wrap = el('div', 'rpa-composer');
    wrap.dataset.rpaProductComposerRoot = ctx.mode;

    const textarea = window.document.createElement('textarea');
    textarea.className = 'rpa-textarea rpa-composer-input';
    textarea.placeholder = uiText(
        ctx.mode === 'build' ? 'Describe the automation to build or change…' : 'Give the agent an instruction…',
    );
    textarea.setAttribute('data-rpa-product-composer', 'true');
    textarea.setAttribute('aria-label', uiText('Agent composer'));
    textarea.value = ctx.ui.composer;
    textarea.rows = 2;

    const controls = el('div', 'rpa-composer-controls');
    const modeSelect = window.document.createElement('select');
    modeSelect.className = 'rpa-select rpa-composer-mode';
    modeSelect.dataset.rpaProductField = 'composer-mode';
    modeSelect.setAttribute('aria-label', uiText('Interaction mode'));
    for (const mode of ['agent', 'build'] as const) {
        const option = window.document.createElement('option');
        option.value = mode;
        option.textContent = uiText(mode === 'agent' ? 'Agent' : 'Build');
        modeSelect.append(option);
    }
    modeSelect.value = ctx.mode;
    modeSelect.addEventListener('change', () => {
        ctx.setMode(modeSelect.value === 'build' ? 'build' : 'agent');
    });

    const guard = sendGuard(ctx);
    const sendButton = button(
        '↑',
        () => { send(ctx); },
        'primary',
        {
            disabled: !guard.ok,
            className: 'rpa-composer-send',
            dataAction: 'send',
            ariaLabel: ctx.mode === 'build' ? 'Send build instruction' : 'Send to agent',
        },
    );

    textarea.addEventListener('input', () => {
        ctx.ui.composer = textarea.value;
        sendButton.disabled = !sendGuard(ctx).ok;
    });
    textarea.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (sendGuard(ctx).ok) {
                send(ctx);
            }
        }
    });

    controls.append(modeSelect, sendButton);
    wrap.append(textarea, controls);

    // Build's primary context is the current Script document/draft; when none
    // is open the messaging stays truthful instead of promising an
    // auto-created draft.
    if (ctx.mode === 'build') {
        const context = el('div', 'rpa-composer-context');
        context.dataset.rpaProductBlock = 'build-context';
        context.append(
            muted(
                ctx.buildContextName !== undefined
                    ? uiText(`Build context: ${ctx.buildContextName}`)
                    : uiText('Build context: none'),
            ),
        );
        wrap.append(context);
    }

    if (ctx.view.modelConfigured === false) {
        wrap.append(
            button('Model settings', () => { ctx.commands.openModelSettings(); }, 'ghost', {
                dataAction: 'model-settings',
            }),
        );
    }
    const note = guardHint(ctx, guard);
    if (note) {
        wrap.append(hint(note));
    }
    root.append(wrap);
};
