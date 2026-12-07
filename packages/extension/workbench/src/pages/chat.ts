/**
 * Chat document (AgentProductUI §10): the shared Agent/Build transcript.
 * Renders semantic blocks only — user messages, provider-visible Thinking,
 * one growing assistant message, typed ToolCall/ToolOutput blocks, semantic
 * browser actions, interactions, artifacts and notices. Tool identity is used
 * only to dispatch a typed renderer; raw args/results, call indices and
 * durations never render here.
 *
 * The Chat view keeps one stable root; streaming re-renders rebuild block
 * content in place while preserving ToolCall disclosure, and the shell keeps
 * the scroll container untouched so the user is never yanked to the top.
 */
import { t, translatePhrase as uiText } from "../i18n/index.js";
import { button, el, emptyState, productIcon, statusLine, stopButton, taskControlTransition } from "../ui/common";
import type { ProductIconName } from "../ui/common";
import {copyText} from "../ui/clipboard";
import {readableAttachmentSize} from "../shell/attachments";
import {compactActivityTimeLabel} from "../shell/projection.js";
import { renderInteractionCard } from './interactions.js';
import { renderMarkdownInto, stripModelThinkingTags } from './markdown.js';
import {workbenchToolRenderers} from './toolRenderers.js';
import type {InteractionRequest} from "../contracts/product";
import type { ChatBlock } from './chatProjection.js';
import { projectChatTranscript } from './chatProjection.js';
import type { WorkbenchChatAttachment, WorkbenchChatBlock } from "../shell/workbenchDocuments";
import type { DocumentContext, DocumentView } from "../shell/context";

const messageActions = (
    actions: readonly Readonly<{label: string; icon: ProductIconName; action: string; run: () => void; disabled?: boolean}>[],
    visible = false,
): HTMLElement => {
    const row = el('div', `rpa-chat-message-actions${visible ? ' rpa-chat-message-actions--visible' : ''}`);
    for (const action of actions) {
        const actionButton = button('', action.run, 'ghost', {
            dataAction: action.action,
            className: 'rpa-chat-message-action',
            ariaLabel: action.label,
            disabled: action.disabled === true,
        });
        actionButton.title = uiText(action.label);
        actionButton.append(productIcon(action.icon));
        row.append(actionButton);
    }
    return row;
};

const renderMessageAttachments = (attachments: readonly WorkbenchChatAttachment[] | undefined): HTMLElement | null => {
    if (!attachments || attachments.length === 0) {return null;}
    const host = el('div', 'rpa-chat-attachments');
    for (const attachment of attachments) {
        const item = el('div', 'rpa-chat-attachment');
        item.append(
            productIcon(attachment.kind === 'image' ? 'page' : 'attachment'),
            el('span', 'rpa-chat-attachment-name', [attachment.name]),
            el('span', 'rpa-chat-attachment-size', [readableAttachmentSize(attachment.size)]),
        );
        host.append(item);
    }
    return host;
};

const beginUserMessageEdit = (
    node: HTMLElement,
    block: Extract<WorkbenchChatBlock, {kind: 'user_message'}>,
    ctx: DocumentContext,
    turnId: string,
): void => {
    const input = window.document.createElement('textarea');
    input.className = 'rpa-chat-message-editor';
    input.value = block.text;
    input.rows = Math.max(2, Math.min(10, block.text.split('\n').length + 1));
    input.setAttribute('aria-label', t('chat.editMessage'));
    const close = (): void => {
        // Poll updates preserve a node only while it owns an active editor.
        // Save/Cancel are explicit lifecycle transitions, so clear that marker
        // before rerendering instead of relying on an incidental full remount.
        input.classList.remove('rpa-chat-message-editor');
        ctx.rerender();
    };
    const save = (): void => {
        const text = input.value.trim();
        if (!text) {return;}
        if (text === block.text.trim()) {
            close();
            return;
        }
        close();
        ctx.actions.editChatTurn(turnId, text);
    };
    const controls = messageActions([
        {label: 'Cancel', icon: 'close', action: `cancel-edit-user:${block.blockId}`, run: close},
        {label: 'Send', icon: 'send', action: `save-edit-user:${block.blockId}`, run: save},
    ], true);
    input.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save();
        }
    });
    node.replaceChildren(input, controls);
    input.focus({preventScroll: true});
    input.setSelectionRange(input.value.length, input.value.length);
};

const appendStreamingCaret = (container: HTMLElement): void => {
    const caret = el('span', 'rpa-chat-caret');
    const lastChild = container.lastElementChild;
    if (lastChild && (lastChild.classList.contains('rpa-md-p') || lastChild.classList.contains('rpa-md-h'))) {
        lastChild.append(caret);
        return;
    }
    container.append(caret);
};

const normalizeFailureMatch = (value: string): string => value.replace(/\s+/gu, ' ').trim().toLowerCase();

const isFailureReasonShownInText = (
    bodyText: string,
    rawBodyText: string,
    errorMessage: string,
    rawErrorMessage: string,
    errorCode: string,
): boolean => {
    if (bodyText.trim().length === 0) {return false;}
    const normalizedBody = normalizeFailureMatch(bodyText);
    const normalizedRawBody = normalizeFailureMatch(rawBodyText);
    if (errorMessage.length > 0) {
        const needle = normalizeFailureMatch(errorMessage);
        const rawNeedle = normalizeFailureMatch(rawErrorMessage);
        return normalizedBody.includes(needle)
            || normalizedRawBody.includes(needle)
            || (rawNeedle.length > 0 && (normalizedBody.includes(rawNeedle) || normalizedRawBody.includes(rawNeedle)));
    }
    if (errorCode.length > 0) {
        const codeNeedle = normalizeFailureMatch(errorCode);
        return normalizedBody.includes(codeNeedle) || normalizedRawBody.includes(codeNeedle);
    }
    return true;
};

const renderFailureReason = (errorMessage: string, errorCode: string): HTMLElement => {
    const banner = el('div', 'rpa-chat-failure-reason');
    banner.setAttribute('role', 'status');
    banner.append(
        productIcon('error'),
        el('span', 'rpa-chat-failure-reason-label', [t('chat.failureReasonLabel')]),
    );
    if (errorMessage.length > 0) {
        banner.append(el('span', 'rpa-chat-failure-reason-text', [errorMessage]));
    }
    const showCode = errorCode.length > 0
        && (errorMessage.length === 0 || !errorMessage.toLowerCase().includes(errorCode.toLowerCase()));
    if (showCode) {
        banner.append(el('code', 'rpa-chat-failure-reason-code', [errorCode]));
    }
    return banner;
};

const formatFailureReasonCopy = (errorMessage: string, errorCode: string): string => {
    const detail = errorMessage.length > 0
        ? (errorCode.length > 0 && !errorMessage.toLowerCase().includes(errorCode.toLowerCase())
            ? `${errorMessage} (${errorCode})`
            : errorMessage)
        : errorCode;
    return detail.length > 0 ? `${t('chat.failureReasonLabel')}: ${detail}` : '';
};

const renderBlock = (block: ChatBlock): HTMLElement => {
    switch (block.kind) {
        case 'user_message': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--user');
            node.append(el('div', 'rpa-chat-text', [block.text]));
            return node;
        }
        case 'assistant_message': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--assistant');
            const text = el('div', 'rpa-chat-text rpa-chat-text--markdown');
            renderMarkdownInto(text, stripModelThinkingTags(block.text, {streaming: block.streaming}));
            if (block.streaming) {
                appendStreamingCaret(text);
            }
            node.append(text);
            return node;
        }
        case 'browser_action': {
            const node = el('details', `rpa-chat-tool${block.status === 'failed' ? ' rpa-chat-tool--failed' : ''}`);
            node.dataset.rpaProductBrowserAction = 'true';
            const summary = el('summary', 'rpa-chat-tool-summary');
            summary.append(
                productIcon('chevron-right'),
                el('span', 'rpa-chat-tool-kind', ['browser']),
                el('span', 'rpa-chat-tool-title', [block.summary]),
                productIcon(block.status === 'failed' ? 'error' : 'check'),
            );
            node.append(summary, el('div', 'rpa-chat-tool-detail', [block.summary]));
            return node;
        }
        case 'interaction_note': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--interaction');
            node.append(
                productIcon(block.resolved ? 'check' : 'chat'),
                el('span', 'rpa-chat-text', [
                    block.resolved ? uiText(`Resolved: ${block.summary}`) : block.summary,
                ]),
            );
            return node;
        }
        case 'artifact': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--artifact');
            node.append(productIcon('page'), el('span', 'rpa-chat-text', [uiText(block.label)]));
            return node;
        }
        case 'system_notice': {
            const node = el('div', `rpa-chat-block rpa-chat-block--notice rpa-chat-block--${block.tone}`);
            node.append(el('span', 'rpa-chat-text', [block.text]));
            return node;
        }
    }
};

/** Rebuild the transcript while restoring which Tool Call rows were open. */
const preserveDetails = (root: HTMLElement, build: () => void): void => {
    const open = Array.from(root.querySelectorAll<HTMLDetailsElement>('details')).map((node) => node.open);
    build();
    Array.from(root.querySelectorAll<HTMLDetailsElement>('details')).forEach((node, index) => {
        if (open[index]) {
            node.open = true;
        }
    });
};

const interactionRenderKey = (ctx: DocumentContext, interaction: InteractionRequest): string => {
    const localState = interaction.kind === 'approval'
        ? {denyOpen: ctx.ui.denyOpen, denyError: ctx.ui.denyError}
        : interaction.kind === 'clarification'
            ? {clarificationError: ctx.ui.clarificationError}
            : {};
    return JSON.stringify({interaction, localState, connection: ctx.view.connection});
};

const markInteractionRenderKey = (
    pending: HTMLElement,
    ctx: DocumentContext,
    interaction: InteractionRequest,
): void => {
    pending.dataset.rpaInteractionRenderKey = interactionRenderKey(ctx, interaction);
};

const directInteraction = (root: HTMLElement): HTMLElement | null =>
    Array.from(root.children).find((child): child is HTMLElement =>
        child instanceof HTMLElement && child.classList.contains('rpa-chat-interaction')) ?? null;

const directChildWithClass = (root: HTMLElement, className: string): HTMLElement | null =>
    Array.from(root.children).find((child): child is HTMLElement =>
        child instanceof HTMLElement && child.classList.contains(className)) ?? null;

const patchChildSequence = (
    root: HTMLElement,
    desired: readonly ChildNode[],
    preserved: ReadonlySet<ChildNode>,
): void => {
    for (const child of Array.from(root.childNodes)) {
        if (!preserved.has(child)) {child.remove();}
    }
    let cursor = root.firstChild;
    for (const child of desired) {
        if (child === cursor) {
            cursor = cursor.nextSibling;
            continue;
        }
        root.insertBefore(child, cursor);
        cursor = child.nextSibling;
    }
};

/** Update a transcript without ever disconnecting the block that owns an
 * active inline message editor. Keeping that exact DOM subtree connected is
 * what preserves focus, selection and browser IME composition state. */
const patchTranscript = (current: HTMLElement, next: HTMLElement): void => {
    const input = current.querySelector<HTMLTextAreaElement>('.rpa-chat-message-editor');
    const editing = input?.closest<HTMLElement>('[data-rpa-chat-block-id]') ?? null;
    if (editing?.parentElement !== current) {
        current.replaceChildren(...Array.from(next.childNodes));
        return;
    }
    const blockId = editing.dataset.rpaChatBlockId;
    if (!blockId) {
        current.replaceChildren(...Array.from(next.childNodes));
        return;
    }
    const nextEditing = Array.from(next.children).find((child): child is HTMLElement =>
        child instanceof HTMLElement && child.dataset.rpaChatBlockId === blockId);
    if (!nextEditing) {
        current.replaceChildren(...Array.from(next.childNodes));
        return;
    }
    const desired = Array.from(next.childNodes).map((child) => child === nextEditing ? editing : child);
    patchChildSequence(current, desired, new Set([editing]));
};

/** Keep an unchanged HITL card attached while poll/stream updates rebuild the transcript. */
const replaceChatContent = (root: HTMLElement, staging: HTMLElement): void => {
    const replacements = new Map<ChildNode, ChildNode>();
    const preserved = new Set<ChildNode>();

    const currentTranscript = directChildWithClass(root, 'rpa-chat-transcript');
    const nextTranscript = directChildWithClass(staging, 'rpa-chat-transcript');
    if (currentTranscript && nextTranscript) {
        patchTranscript(currentTranscript, nextTranscript);
        replacements.set(nextTranscript, currentTranscript);
        preserved.add(currentTranscript);
    }

    const currentHeader = directChildWithClass(root, 'rpa-chat-header');
    const nextHeader = directChildWithClass(staging, 'rpa-chat-header');
    const renameInput = currentHeader?.querySelector<HTMLInputElement>('.rpa-chat-rename-input') ?? null;
    if (currentHeader && nextHeader && renameInput && !renameInput.hidden) {
        replacements.set(nextHeader, currentHeader);
        preserved.add(currentHeader);
    }

    const currentInteraction = directInteraction(root);
    const nextInteraction = directInteraction(staging);
    const sameInteraction = currentInteraction !== null
        && nextInteraction !== null
        && currentInteraction.dataset.rpaInteractionRenderKey === nextInteraction.dataset.rpaInteractionRenderKey;
    if (sameInteraction) {
        replacements.set(nextInteraction, currentInteraction);
        preserved.add(currentInteraction);
    }

    const desired = Array.from(staging.childNodes).map((child) => replacements.get(child) ?? child);
    patchChildSequence(root, desired, preserved);
};

const renderEmptyChat = (ctx: DocumentContext): HTMLElement => {
    const empty = el('div', 'rpa-chat-empty');
    if (ctx.view.modelConfigured === false) {
        const card = el('div', 'rpa-chat-setup-card');
        card.append(
            el('p', 'rpa-chat-setup-title', [t('chat.empty.setupTitle')]),
            el('p', 'rpa-chat-setup-copy', [t('chat.empty.setupCopy')]),
            button(t('chat.empty.setupAction'), () => {ctx.actions.openSettings();}, 'primary', {
                dataAction: 'chat-empty-configure-model',
            }),
        );
        empty.append(card);
    } else {
        empty.append(emptyState(t('chat.empty.ready')));
    }
    return empty;
};

const renderChatContent = (root: HTMLElement, ctx: DocumentContext): void => {
    if (ctx.workbenchChat.status !== 'disabled') {
        renderWorkbenchChat(root, ctx);
        return;
    }
    const transcript = projectChatTranscript(ctx.view.activeTask, {
        trustedInteractionSurface: ctx.trustedInteractionSurface === true,
    });
    if (transcript.blocks.length === 0 && !transcript.pendingInteraction) {
        root.append(renderEmptyChat(ctx));
        return;
    }
    // The current activity strip keeps Pause/Stop reachable for an agent turn
    // (which has no Run tab); it reports status only, never fake progress.
    if (transcript.active && ctx.view.activeTask) {
        const bar = el('div', 'rpa-activity-bar');
        bar.dataset.rpaProductBlock = 'activity-bar';
        const transition = taskControlTransition(ctx);
        const task = ctx.view.activeTask;
        if (transition === 'pausing') {
            bar.append(statusLine('Ⅱ', 'Pausing at the next safe point…', 'info', true));
        } else if (transition === 'resuming') {
            bar.append(statusLine('●', 'Resuming…', 'info', true));
        } else if (transition === 'stopping') {
            bar.append(statusLine('⊘', 'Stopping…', 'muted', false));
        } else if (task.status === 'waiting_for_user') {
            bar.append(statusLine('●', 'Waiting for you', 'waiting', true));
        } else if (task.status === 'paused') {
            bar.append(statusLine('Ⅱ', 'Paused', 'info', false));
        } else {
            bar.append(statusLine('●', 'Running', 'running', true));
        }
        const controls = el('div', 'rpa-row');
        if (transition === 'pausing') {
            controls.append(button('Pausing…', () => undefined, 'ghost', { disabled: true, dataAction: 'pausing-task' }));
        } else if (transition === 'resuming') {
            controls.append(button('Resuming…', () => undefined, 'primary', { disabled: true, dataAction: 'resuming-task' }));
        } else if (task.status === 'running') {
            controls.append(button('Pause', () => { ctx.commands.pauseTask(); }, 'ghost', { dataAction: 'pause-task' }));
        } else if (task.status === 'paused') {
            controls.append(button('Resume', () => { ctx.commands.resumeTask(); }, 'primary', { dataAction: 'resume-task' }));
        }
        controls.append(stopButton(ctx));
        bar.append(controls);
        root.append(bar);
    }
    const list = el('div', 'rpa-chat-transcript');
    list.setAttribute('role', 'log');
    list.setAttribute('aria-live', 'polite');
    list.setAttribute('aria-label', uiText('Agent transcript'));
    for (const block of transcript.blocks) {
        list.append(renderBlock(block));
    }
    root.append(list);
    if (transcript.pendingInteraction) {
        const pending = el('div', 'rpa-chat-interaction');
        markInteractionRenderKey(pending, ctx, transcript.pendingInteraction);
        renderInteractionCard(pending, ctx, transcript.pendingInteraction);
        root.append(pending);
    } else if (transcript.outcome) {
        root.append(statusLine('●', transcript.outcome, 'muted'));
    }
};

export const createChatDocumentView = (): DocumentView => {
    const root = el('div', 'rpa-document-view');
    const update = (ctx: DocumentContext): void => {
        root.dataset.rpaProductDocument = 'chat';
        preserveDetails(root, () => {
            const staging = el('div');
            renderChatContent(staging, ctx);
            replaceChatContent(root, staging);
        });
    };
    return {kind: 'chat', root, update};
};

const renderWorkbenchBlock = (
    block: WorkbenchChatBlock,
    ctx: DocumentContext,
    turnId?: string,
    failedPrompt?: string,
): HTMLElement => {
    switch (block.kind) {
        case 'user_message': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--user');
            const actions = [
                {label: 'Copy', icon: 'copy' as const, action: `copy-user:${block.blockId}`, run: () => {void copyText(block.text);}},
                ...(turnId && ctx.activeChatTurn === undefined ? [
                    {label: 'Edit', icon: 'edit' as const, action: `edit-user:${block.blockId}`, run: () => {beginUserMessageEdit(node, block, ctx, turnId);}, disabled: ctx.chatMutations.pending('edit')},
                    {label: 'Branch', icon: 'branch' as const, action: `branch-user:${block.blockId}`, run: () => {ctx.actions.branchChatTurn(turnId);}, disabled: ctx.chatMutations.pending('branch')},
                ] : []),
            ];
            if (block.text) {node.append(el('div', 'rpa-chat-text', [block.text]));}
            const attachments = renderMessageAttachments(block.attachments);
            if (attachments) {node.append(attachments);}
            node.append(messageActions(actions));
            return node;
        }
        case 'user_amendment': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--user rpa-chat-block--amendment');
            node.dataset.rpaProductChatAmendment = 'true';
            node.append(
                el('div', 'rpa-chat-text', [block.text]),
                messageActions([
                    {label: 'Copy', icon: 'copy', action: `copy-amendment:${block.blockId}`, run: () => {void copyText(block.text);}},
                ]),
            );
            return node;
        }
        case 'assistant_message': {
            // One streaming assistant block grows in place (spec §10.1). The
            // transcript itself establishes speaker order; avoid a repeated
            // "Assistant" heading on every block.
            const failed = block.status === 'failed';
            const streaming = block.status === 'streaming';
            const node = el('div', `rpa-chat-block rpa-chat-block--assistant${failed ? ' rpa-chat-block--failed' : ''}`);
            const sanitizedText = stripModelThinkingTags(block.text, {streaming});
            const rawErrorMessage = block.error?.message.trim() ?? '';
            const errorMessage = rawErrorMessage.length > 0 ? uiText(rawErrorMessage) : '';
            const errorCode = block.error?.code.trim() ?? '';
            const hasErrorDetail = errorMessage.length > 0 || errorCode.length > 0;
            const hasBodyText = sanitizedText.trim().length > 0;

            const showFailureReason = failed
                && hasErrorDetail
                && !isFailureReasonShownInText(
                    hasBodyText ? uiText(sanitizedText) : '',
                    sanitizedText,
                    errorMessage,
                    rawErrorMessage,
                    errorCode,
                );

            const bodyTextValue = hasBodyText
                ? uiText(sanitizedText)
                : failed && !showFailureReason
                    ? t('chat.turnInterrupted')
                    : '';

            if (bodyTextValue.length > 0 || !failed) {
                const text = el('div', 'rpa-chat-text rpa-chat-text--markdown');
                renderMarkdownInto(text, bodyTextValue);
                if (streaming) {
                    appendStreamingCaret(text);
                }
                if (failed) {
                    text.setAttribute('role', 'status');
                }
                node.append(text);
            }

            let failureReasonCopy = '';
            if (showFailureReason) {
                node.append(renderFailureReason(errorMessage, errorCode));
                failureReasonCopy = formatFailureReasonCopy(errorMessage, errorCode);
            }

            const copyPayload = [bodyTextValue, failureReasonCopy].filter((part) => part.length > 0).join('\n\n');
            const actions = [
                {label: 'Copy', icon: 'copy' as const, action: `copy-assistant:${block.blockId}`, run: () => {void copyText(copyPayload);}},
                ...(turnId && !streaming && ctx.activeChatTurn === undefined ? [
                    {label: 'Regenerate', icon: 'restart' as const, action: `regenerate-assistant:${block.blockId}`, run: () => {ctx.actions.regenerateChatTurn(turnId);}, disabled: ctx.chatMutations.pending('regenerate')},
                    {label: 'Branch', icon: 'branch' as const, action: `branch-assistant:${block.blockId}`, run: () => {ctx.actions.branchChatTurn(turnId);}, disabled: ctx.chatMutations.pending('branch')},
                ] : []),
            ];
            node.append(messageActions(actions));

            const isModelRequestError = errorCode === 'ERR_AGENT_MODEL_REQUEST_FAILED';
            const retryPrompt = failedPrompt?.trim() ?? '';
            const canRetry = retryPrompt.length > 0 || turnId !== undefined;
            if (failed && (isModelRequestError || canRetry)) {
                const recoveryRow = el('div', 'rpa-chat-recovery-actions');
                const retryDisabled = ctx.activeChatTurn !== undefined
                    || ctx.view.connection !== 'connected'
                    || ctx.view.modelConfigured === false
                    || !canRetry;
                const retry = button(t('chat.retryAction'), () => {
                    if (retryPrompt) {
                        ctx.actions.retryChatPrompt(retryPrompt);
                    } else if (turnId) {
                        ctx.actions.regenerateChatTurn(turnId);
                    }
                }, 'primary', {
                    dataAction: isModelRequestError ? 'retry-chat-model-error' : 'retry-chat-turn',
                    className: 'rpa-chat-recovery-action',
                    disabled: retryDisabled,
                });
                retry.prepend(productIcon('restart'));
                recoveryRow.append(retry);
                if (isModelRequestError) {
                    const recovery = button(t('chat.modelSettingsRecovery'), () => {ctx.actions.openSettings();}, 'ghost', {
                        dataAction: 'open-model-settings-from-chat',
                        className: 'rpa-chat-recovery-action',
                    });
                    recovery.prepend(productIcon('settings'));
                    recoveryRow.append(recovery);
                }
                node.append(recoveryRow);
            }
            return node;
        }
        case 'thinking': {
            const node = el('details', `rpa-chat-thinking${block.status === 'streaming' ? ' rpa-chat-thinking--streaming' : ''}`);
            node.dataset.rpaProductThinking = block.status;
            if (block.status === 'streaming') {node.setAttribute('open', '');}
            const summary = el('summary', 'rpa-chat-thinking-summary');
            summary.append(
                productIcon('chevron-right'),
                el('span', 'rpa-chat-thinking-title', [t('chat.thinking')]),
                block.status === 'streaming' ? el('span', 'rpa-chat-tool-spinner') : productIcon('check'),
            );
            const text = el('div', 'rpa-chat-thinking-text', [block.text]);
            if (block.status === 'streaming') {text.append(el('span', 'rpa-chat-caret'));}
            node.append(summary, text);
            return node;
        }
        case 'tool_call':
        case 'tool_output':
            return workbenchToolRenderers.render(block);
        case 'browser_action': {
            const failed = block.action.status === 'failed';
            const node = el('details', `rpa-chat-tool${failed ? ' rpa-chat-tool--failed' : ''}`);
            node.dataset.rpaProductBrowserAction = 'true';
            const summary = el('summary', 'rpa-chat-tool-summary');
            summary.append(productIcon('chevron-right'), el('span', 'rpa-chat-tool-kind', [block.action.verb]));
            const actionText = el('span', 'rpa-chat-tool-title');
            const ref = block.action.entityRef;
            const revealTarget = ref?.revealTarget;
            if (revealTarget && ref.resolvable) {
                const entity = document.createElement('button');
                entity.type = 'button';
                entity.className = 'rpa-entity-chip';
                entity.dataset.rpaProductEntity = 'true';
                entity.textContent = ref.label;
                entity.setAttribute('aria-label', uiText(`Reveal ${ref.label} on page`));
                entity.addEventListener('mouseenter', () => {
                    ctx.actions.revealEntity(revealTarget, 'hover');
                });
                entity.addEventListener('click', () => {
                    ctx.actions.revealEntity(revealTarget, 'reveal');
                });
                actionText.append(entity);
            } else if (ref) {
                actionText.append(el('span', 'rpa-entity-label rpa-entity-label--stale', [ref.label]));
            } else if (block.action.entity) {
                actionText.append(el('span', 'rpa-entity-label', [block.action.entity]));
            }
            if (block.action.valuePresentation) {
                actionText.append(document.createTextNode(` ${block.action.valuePresentation}`));
            }
            summary.append(actionText);
            if (block.action.state === 'started') {
                summary.append(el('span', 'rpa-chat-tool-spinner'));
            } else {
                summary.append(productIcon(failed ? 'error' : 'check'));
            }
            node.append(summary);
            const detail = el('div', 'rpa-chat-tool-detail');
            if (ref?.pageOrTab) {
                detail.append(el('div', 'rpa-chat-tool-field', [
                    el('span', 'rpa-chat-tool-field-key', ['page']),
                    el('span', 'rpa-chat-tool-field-value', [ref.pageOrTab]),
                ]));
            }
            if (block.action.valuePresentation) {
                detail.append(el('div', 'rpa-chat-tool-field', [
                    el('span', 'rpa-chat-tool-field-key', ['value']),
                    el('span', 'rpa-chat-tool-field-value', [block.action.valuePresentation]),
                ]));
            }
            detail.append(el('div', 'rpa-chat-tool-field', [
                el('span', 'rpa-chat-tool-field-key', ['state']),
                el('span', 'rpa-chat-tool-field-value', [block.action.state === 'started' ? 'running' : failed ? 'failed' : 'completed']),
            ]));
            const entityLabel = ref?.label ?? block.action.entity;
            const summaryText = [block.action.verb, entityLabel, block.action.valuePresentation].filter(Boolean).join(' ');
            const sanitizedResult = [
                `Action: ${block.action.verb}`,
                ...(entityLabel ? [`Entity: ${entityLabel}`] : []),
                ...(block.action.valuePresentation ? [`Value: ${block.action.valuePresentation}`] : []),
                `State: ${block.action.state === 'started' ? 'running' : failed ? 'failed' : 'completed'}`,
            ].join('\n');
            detail.append(messageActions([
                {label: 'Copy summary', icon: 'copy', action: `copy-tool-summary:${block.blockId}`, run: () => {void copyText(summaryText);}},
                {label: 'Copy result', icon: 'copy', action: `copy-tool-result:${block.blockId}`, run: () => {void copyText(sanitizedResult);}},
            ]));
            node.append(detail);
            return node;
        }
        case 'program_change': {
            const node = el('details', 'rpa-chat-tool rpa-chat-tool--artifact');
            const summary = el('summary', 'rpa-chat-tool-summary');
            const kind = block.change.assetKind.replace('_', ' ');
            summary.append(
                productIcon('chevron-right'),
                el('span', 'rpa-chat-tool-kind', [kind]),
                el('span', 'rpa-chat-tool-title', [block.change.assetName ?? 'Program updated']),
                productIcon('check'),
            );
            const detail = el('div', 'rpa-chat-tool-detail');
            detail.append(el('div', 'rpa-chat-tool-field', [
                el('span', 'rpa-chat-tool-field-key', ['change']),
                el('span', 'rpa-chat-tool-field-value', [block.change.summary]),
            ]));
            if (block.change.revision) {
                detail.append(el('div', 'rpa-chat-tool-field', [
                    el('span', 'rpa-chat-tool-field-key', ['revision']),
                    el('span', 'rpa-chat-tool-field-value', [block.change.revision]),
                ]));
            }
            node.append(summary, detail);
            return node;
        }
        case 'interaction': {
            const resolved = block.interaction.status === 'resolved';
            const node = el('div', 'rpa-chat-block rpa-chat-block--interaction');
            const highRisk = block.interaction.kind === 'approval' || block.interaction.kind === 'recovery_decision';
            const headline = ctx.trustedInteractionSurface === true || !highRisk
                ? block.interaction.headline
                : block.interaction.kind === 'recovery_decision'
                  ? resolved ? 'Recovery confirmation resolved' : 'Recovery confirmation required'
                  : resolved ? 'Confirmation resolved' : 'Confirmation required';
            node.append(
                productIcon(resolved ? 'check' : 'chat'),
                el('span', 'rpa-chat-text', [
                    resolved && (ctx.trustedInteractionSurface === true || !highRisk)
                        ? uiText(`Resolved: ${headline}`)
                        : headline,
                ]),
            );
            return node;
        }
        case 'system_notice': {
            const node = el('div', `rpa-chat-block rpa-chat-block--notice rpa-chat-block--${block.level}`);
            node.append(el('span', 'rpa-chat-text', [block.text]));
            return node;
        }
    }
};

const renderChatHeader = (ctx: DocumentContext): HTMLElement => {
    const header = el('div', 'rpa-chat-header');
    header.dataset.rpaChatHeader = 'true';
    const select = window.document.createElement('select');
    select.className = 'rpa-chat-select';
    select.setAttribute('aria-label', t('chat.conversationAria'));
    const currentTitle = ctx.workbenchChat.status === 'ready' ? ctx.workbenchChat.chat.title : undefined;
    const renamePending = ctx.chatMutations.pending('rename');
    const archivePending = ctx.chatMutations.pending('archive');
    const branchPending = ctx.chatMutations.pending('selectBranch');
    const labels = ctx.chatIds.map((chatId, index) => {
        const summary = ctx.chatSummaries?.find((candidate) => candidate.chatId === chatId);
        const current = chatId === ctx.chatId && currentTitle ? currentTitle.trim() : '';
        const summaryTitle = summary?.title.trim() ?? '';
        const rawTitle = current || summaryTitle;
        return {
            chatId,
            summary,
            title: rawTitle ? uiText(rawTitle) : t('chat.defaultNumbered', {index: index + 1}),
        };
    });
    const titleCounts = new Map<string, number>();
    for (const entry of labels) {titleCounts.set(entry.title, (titleCounts.get(entry.title) ?? 0) + 1);}
    labels.forEach(({chatId, summary, title}) => {
        const option = window.document.createElement('option');
        option.value = chatId;
        option.textContent = (titleCounts.get(title) ?? 0) > 1 && summary
            ? `${title} · ${compactActivityTimeLabel(summary.updatedAt)}`
            : title;
        option.selected = chatId === ctx.chatId;
        select.append(option);
    });
    select.disabled = ctx.chatIds.length === 0;
    select.addEventListener('change', () => {ctx.actions.switchChat(select.value);});

    const create = button('+', () => {ctx.actions.createChat();}, 'ghost', {
        ariaLabel: t('chat.newChat'),
        dataAction: 'new-chat',
        className: 'rpa-chat-new',
    });
    create.title = t('chat.newChat');
    const renameInput = window.document.createElement('input');
    renameInput.className = 'rpa-chat-rename-input';
    renameInput.setAttribute('aria-label', t('chat.renameChat'));
    renameInput.hidden = true;
    const rename = button('✎', () => {
        if (currentTitle === undefined) {return;}
        select.hidden = true;
        rename.hidden = true;
        renameInput.hidden = false;
        renameInput.value = currentTitle;
        renameInput.focus({preventScroll: true});
        renameInput.select();
    }, 'ghost', {
        ariaLabel: t('chat.renameChat'),
        dataAction: 'rename-chat',
        className: 'rpa-chat-header-action',
        disabled: currentTitle === undefined || renamePending,
    });
    rename.title = t('chat.renameChat');
    const closeRename = (): void => {
        renameInput.hidden = true;
        rename.hidden = false;
        select.hidden = false;
    };
    renameInput.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            const title = renameInput.value.trim();
            closeRename();
            if (title) {ctx.actions.renameChat(title);}
        } else if (event.key === 'Escape') {
            event.preventDefault();
            closeRename();
        }
    });
    const archive = button('×', () => {ctx.actions.archiveChat();}, 'ghost', {
        ariaLabel: t('chat.archiveChat'),
        dataAction: 'archive-chat',
        className: 'rpa-chat-header-action',
        disabled: ctx.chatIds.length <= 1 || ctx.activeChatTurn !== undefined || archivePending,
    });
    archive.title = ctx.activeChatTurn !== undefined
        ? t('chat.archiveBlockedActive')
        : ctx.chatIds.length <= 1 ? t('chat.archiveBlockedLast') : t('chat.archiveChat');
    header.append(select, renameInput, create, rename, archive);
    if (ctx.workbenchChat.status === 'ready') {
        const branches = ctx.workbenchChat.chat.branches ?? [];
        const activeBranchId = ctx.workbenchChat.chat.activeBranchId;
        if (branches.length > 1 && activeBranchId) {
            const foundIndex = branches.findIndex((branch) => branch.branchId === activeBranchId);
            const activeIndex = foundIndex < 0 ? 0 : foundIndex;
            const nav = el('div', 'rpa-chat-branch-nav');
            nav.append(
                button('‹', () => {
                    const previous = branches.at((activeIndex - 1 + branches.length) % branches.length);
                    if (previous) {ctx.actions.selectChatBranch(previous.branchId);}
                }, 'ghost', {
                    ariaLabel: 'Previous branch',
                    dataAction: 'previous-chat-branch',
                    disabled: ctx.activeChatTurn !== undefined || branchPending,
                }),
                el('span', 'rpa-chat-branch-indicator', [`${String(activeIndex + 1)} / ${String(branches.length)}`]),
                button('›', () => {
                    const next = branches.at((activeIndex + 1) % branches.length);
                    if (next) {ctx.actions.selectChatBranch(next.branchId);}
                }, 'ghost', {
                    ariaLabel: 'Next branch',
                    dataAction: 'next-chat-branch',
                    disabled: ctx.activeChatTurn !== undefined || branchPending,
                }),
            );
            header.append(nav);
        }
    }
    const turnMachine = ctx.chatTurnMachine;
    if (turnMachine.active) {
        const paused = turnMachine.state === 'paused';
        const stopping = turnMachine.state === 'stopping';
        header.append(statusLine(
            paused ? 'Ⅱ' : stopping ? '⊘' : '●',
            turnMachine.label,
            paused ? 'info' : stopping ? 'muted' : 'running',
            !paused && !stopping,
        ));
    }
    if (turnMachine.canPause) {
        header.append(button('Ⅱ', () => {ctx.actions.pauseChatTurn();}, 'ghost', {
            ariaLabel: ctx.chatControlBusy === 'pausing' ? 'Pausing' : 'Pause',
            dataAction: ctx.chatControlBusy === 'pausing' ? 'pausing-chat-turn' : 'pause-chat-turn',
            className: 'rpa-chat-turn-control',
            disabled: ctx.chatControlBusy !== null,
        }));
    }
    return header;
};

/** Persistent Chat document: renders backend blocks directly (§10). */
const renderWorkbenchChat = (root: HTMLElement, ctx: DocumentContext): void => {
    const state = ctx.workbenchChat;
    root.append(renderChatHeader(ctx));
    if (ctx.chatMutations.errors.length > 0) {
        root.append(el('div', 'rpa-chat-mutation-error', [ctx.chatMutations.errors.join(' ')]));
    }
    if (state.status === 'loading') {
        root.append(emptyState(t('chat.loading')));
        return;
    }
    if (state.status === 'error') {
        root.append(emptyState(state.message));
        return;
    }
    if (state.status !== 'ready') {
        return;
    }
    if (state.chat.blocks.length === 0) {
        root.append(renderEmptyChat(ctx));
    } else {
        const list = el('div', 'rpa-chat-transcript');
        list.setAttribute('role', 'log');
        list.setAttribute('aria-live', 'polite');
        list.setAttribute('aria-label', t('chat.transcriptAria'));
        const turnByBlockId = new Map<string, string>();
        const userMessageIdByAssistantId = new Map<string, string>();
        for (const turn of state.chat.turns ?? []) {
            turnByBlockId.set(turn.userMessageId, turn.turnId);
            turnByBlockId.set(turn.assistantMessageId, turn.turnId);
            userMessageIdByAssistantId.set(turn.assistantMessageId, turn.userMessageId);
        }
        const userTextByBlockId = new Map<string, string>();
        for (const block of state.chat.blocks) {
            if (block.kind === 'user_message') {userTextByBlockId.set(block.blockId, block.text);}
        }
        let lastUserPrompt: string | undefined;
        for (const block of state.chat.blocks) {
            if (block.kind === 'user_message' && block.text.trim().length > 0) {
                lastUserPrompt = block.text;
            }
            const linkedUserId = userMessageIdByAssistantId.get(block.blockId);
            const failedPrompt = linkedUserId ? userTextByBlockId.get(linkedUserId) : lastUserPrompt;
            const rendered = renderWorkbenchBlock(block, ctx, turnByBlockId.get(block.blockId), failedPrompt);
            rendered.dataset.rpaChatBlockId = block.blockId;
            list.append(rendered);
        }
        root.append(list);
    }
    const activeTask = ctx.view.activeTask;
    if (
        activeTask !== undefined
        && ctx.activeChatTurn?.sessionId === activeTask.taskId
        && activeTask.status === 'waiting_for_user'
        && activeTask.interaction
    ) {
        const pending = el('div', 'rpa-chat-interaction');
        markInteractionRenderKey(pending, ctx, activeTask.interaction);
        renderInteractionCard(pending, ctx, activeTask.interaction);
        root.append(pending);
    }
    if (ctx.entityNotice) {
        root.append(statusLine('·', ctx.entityNotice, 'muted'));
    }
    if (ctx.chatNewActivity) {
        const row = el('div', 'rpa-chat-new-activity-row');
        row.append(button(t('chat.newActivity'), () => {ctx.actions.followChat();}, 'ghost', {
            ariaLabel: t('chat.newActivityAria'),
            dataAction: 'new-activity',
            className: 'rpa-chat-new-activity',
        }));
        root.append(row);
    }
};