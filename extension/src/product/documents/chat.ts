/**
 * Chat document (AgentProductUI §10): the shared Agent/Build transcript.
 * Renders semantic blocks only — user messages, one growing assistant message
 * per turn segment, semantic browser actions, interaction notes, artifacts and
 * system notices. Raw tool rows, call indices, args and durations never render
 * here (W10); the pending HITL interaction is an inline card at the bottom.
 */
import { uiText } from '../../shared/ui_locale.js';
import { button, el, emptyState, icon, statusLine, stopButton, taskControlTransition } from '../components/common.js';
import { renderInteractionCard } from '../components/interactions.js';
import type { ChatBlock } from '../model/chatProjection.js';
import { projectChatTranscript } from '../model/chatProjection.js';
import type { WorkbenchChatBlock } from '../model/workbenchDocuments.js';
import type { DocumentContext } from './context.js';

const renderBlock = (block: ChatBlock): HTMLElement => {
    switch (block.kind) {
        case 'user_message': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--user');
            node.append(el('div', 'rpa-chat-block-label', [uiText('You')]), el('div', 'rpa-chat-text', [block.text]));
            return node;
        }
        case 'assistant_message': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--assistant');
            node.append(el('div', 'rpa-chat-block-label', [uiText('Assistant')]));
            const text = el('div', 'rpa-chat-text', [block.text]);
            if (block.streaming) {
                text.append(el('span', 'rpa-chat-caret'));
            }
            node.append(text);
            return node;
        }
        case 'browser_action': {
            const node = el('div', `rpa-chat-block rpa-chat-block--action${block.status === 'failed' ? ' rpa-chat-block--failed' : ''}`);
            node.dataset.rpaProductBrowserAction = 'true';
            node.append(
                icon(block.status === 'failed' ? '×' : '✓'),
                el('span', 'rpa-chat-action-text', [block.summary]),
            );
            return node;
        }
        case 'interaction_note': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--interaction');
            node.append(
                icon(block.resolved ? '✓' : '❓'),
                el('span', 'rpa-chat-text', [
                    block.resolved ? uiText(`Resolved: ${block.summary}`) : block.summary,
                ]),
            );
            return node;
        }
        case 'artifact': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--artifact');
            node.append(icon('▣'), el('span', 'rpa-chat-text', [uiText(block.label)]));
            return node;
        }
        case 'system_notice': {
            const node = el('div', `rpa-chat-block rpa-chat-block--notice rpa-chat-block--${block.tone}`);
            node.append(el('span', 'rpa-chat-text', [block.text]));
            return node;
        }
    }
};

export const renderChatDocument = (root: HTMLElement, ctx: DocumentContext): void => {
    root.dataset.rpaProductDocument = 'chat';
    if (ctx.workbenchChat.status !== 'disabled') {
        renderWorkbenchChat(root, ctx);
        return;
    }
    const transcript = projectChatTranscript(ctx.view.activeTask);
    if (transcript.blocks.length === 0 && !transcript.pendingInteraction) {
        const empty = el('div', 'rpa-chat-empty');
        empty.append(emptyState('Ask or tell the agent what to do on this page.'));
        root.append(empty);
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
        renderInteractionCard(pending, ctx, transcript.pendingInteraction);
        root.append(pending);
    } else if (transcript.outcome) {
        root.append(statusLine('●', transcript.outcome, 'muted'));
    }
};

const renderWorkbenchBlock = (block: WorkbenchChatBlock, ctx: DocumentContext): HTMLElement => {
    switch (block.kind) {
        case 'user_message': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--user');
            node.append(el('div', 'rpa-chat-block-label', [uiText('You')]), el('div', 'rpa-chat-text', [block.text]));
            return node;
        }
        case 'assistant_message': {
            // One streaming assistant block grows in place (spec §10.1).
            const node = el('div', 'rpa-chat-block rpa-chat-block--assistant');
            node.append(el('div', 'rpa-chat-block-label', [uiText('Assistant')]));
            const text = el('div', 'rpa-chat-text', [block.text]);
            if (block.status === 'streaming') {
                text.append(el('span', 'rpa-chat-caret'));
            }
            node.append(text);
            return node;
        }
        case 'browser_action': {
            const failed = block.action.status === 'failed';
            const node = el('div', `rpa-chat-block rpa-chat-block--action${failed ? ' rpa-chat-block--failed' : ''}`);
            node.dataset.rpaProductBrowserAction = 'true';
            node.append(icon(block.action.state === 'started' ? '●' : failed ? '×' : '✓'));
            const actionText = el('span', 'rpa-chat-action-text');
            actionText.append(document.createTextNode(`${block.action.verb} `));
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
            node.append(actionText);
            return node;
        }
        case 'program_change': {
            const node = el('div', 'rpa-chat-block rpa-chat-block--artifact');
            node.append(icon('▣'), el('span', 'rpa-chat-text', [block.change.summary]));
            return node;
        }
        case 'interaction': {
            const resolved = block.interaction.status === 'resolved';
            const node = el('div', 'rpa-chat-block rpa-chat-block--interaction');
            node.append(
                icon(resolved ? '✓' : '❓'),
                el('span', 'rpa-chat-text', [
                    resolved ? uiText(`Resolved: ${block.interaction.headline}`) : block.interaction.headline,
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

/** Persistent Chat document: renders backend blocks directly (§10). */
const renderWorkbenchChat = (root: HTMLElement, ctx: DocumentContext): void => {
    const state = ctx.workbenchChat;
    if (state.status === 'loading') {
        root.append(emptyState('Loading the conversation…'));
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
        const empty = el('div', 'rpa-chat-empty');
        empty.append(emptyState('Ask or tell the agent what to do on this page.'));
        root.append(empty);
        return;
    }
    const list = el('div', 'rpa-chat-transcript');
    list.setAttribute('role', 'log');
    list.setAttribute('aria-live', 'polite');
    list.setAttribute('aria-label', uiText('Agent transcript'));
    for (const block of state.chat.blocks) {
        list.append(renderWorkbenchBlock(block, ctx));
    }
    root.append(list);
    if (ctx.entityNotice) {
        root.append(statusLine('·', ctx.entityNotice, 'muted'));
    }
};
