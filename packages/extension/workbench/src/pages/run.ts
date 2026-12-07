/**
 * Run document (AgentProductUI §14-§15): a structured run-status view, not a
 * chat. It renders the run lifecycle, the current stage, an anchored HITL
 * interaction, run controls, and — in terminal state — the outcome, outputs
 * and failure/recovery summary in place (I17; no Result page).
 *
 * Truthfulness rules (spec §15.2, W13): no fabricated progress bars, no
 * elapsed-time guesses, no tool counts. While the backend does not yet
 * project Program nodes / iteration denominators, the document shows only the
 * real status and current stage.
 *
 * Each bound Run owns a persistent view root; streaming events re-render the
 * content in place so scroll position and expanded branches are preserved.
 */
import { t, translatePhrase as uiText, type MessageKey } from "../i18n/index.js";
import {
    button,
    card,
    cardTitle,
    el,
    isValidAutomationName,
    muted,
    productIcon,
    type ProductIconName,
    statusLine,
    stopButton,
    taskControlTransition,
} from "../ui/common";
import { renderInteractionCard } from './interactions.js';
import {showContextMenu} from "../ui/contextMenu";
import {renderRunProgramOverview, type RunOverviewViewState} from './runOverview.js';
import {formatKeybinding} from "../shell/keybindings";
import type { AgentTaskView, TaskOutcome } from "../contracts/product";
import { isActiveActivity, isTerminalStatus, phaseLabel } from "../shell/projection";
import {
    isWorkbenchRunTerminal,
    type WorkbenchAutomationRun,
    type WorkbenchRunStatus,
    type WorkbenchRunProgramNode,
} from "../shell/workbenchDocuments";
import type { DocumentContext, DocumentView } from "../shell/context";
import {runExecutionDiscriminator, runExecutionTitle} from '../shell/runIdentity.js';

const legacyStatusMeta = (task: AgentTaskView): Readonly<{icon: ProductIconName; labelKey: MessageKey; tone: string}> => {
    if (task.status === 'completed') {return {icon: 'check', labelKey: 'run.status.completed', tone: 'success'};}
    if (task.status === 'failed') {return {icon: 'error', labelKey: 'run.status.failed', tone: 'error'};}
    if (task.status === 'cancelled') {return {icon: 'stop', labelKey: 'run.status.stopped', tone: 'muted'};}
    if (task.status === 'interrupted') {return {icon: 'pause', labelKey: 'run.status.interrupted', tone: 'info'};}
    if (task.status === 'paused') {return {icon: 'pause', labelKey: 'run.status.paused', tone: 'info'};}
    if (task.status === 'waiting_for_user') {return {icon: 'pause', labelKey: 'run.status.waiting', tone: 'waiting'};}
    return {
        icon: 'run',
        labelKey: task.status === 'running' ? 'run.status.running' : 'run.status.preparing',
        tone: task.status === 'running' ? 'running' : 'info',
    };
};

const renderLegacyRunState = (task: AgentTaskView): HTMLElement => {
    const meta = legacyStatusMeta(task);
    const state = el('span', `rpa-run-state rpa-run-state--${meta.tone}`);
    state.append(productIcon(meta.icon), el('span', undefined, [t(meta.labelKey)]));
    return state;
};

const renderLegacyTerminalView = (ctx: DocumentContext, task: AgentTaskView): HTMLElement => {
    const result = task.result;
    const outcome = task.status as TaskOutcome;
    const message = outcome === 'completed'
        ? (result?.output ?? t('run.completed'))
        : outcome === 'failed'
            ? (task.error?.code === 'ERR_AGENT_MODEL_REQUEST_FAILED'
                ? t('run.failedModel')
                : task.error?.message ?? result?.errorMessage ?? t('run.failed'))
            : outcome === 'cancelled'
                ? t('run.stopped')
                : t('run.interruptedRestart');
    const section = el('section', 'rpa-run-terminal-view');
    const lead = el('div', `rpa-run-terminal-message rpa-run-terminal-message--${outcome}`);
    lead.append(productIcon(outcome === 'completed' ? 'check' : outcome === 'failed' ? 'error' : 'stop'), el('span', undefined, [uiText(message)]));
    section.append(lead);
    const facts = el('div', 'rpa-run-facts');
    facts.append(el('span', 'rpa-run-fact', [el('span', 'rpa-run-fact-key', ['effects']), String(result?.effectsCount ?? 0)]));
    if (result?.reportAvailable) {facts.append(el('span', 'rpa-run-fact', [el('span', 'rpa-run-fact-key', ['report']), 'available']));}
    if (result?.recoverySummary) {facts.append(el('span', 'rpa-run-fact', [el('span', 'rpa-run-fact-key', ['recovery']), result.recoverySummary]));}
    section.append(facts);
    if (outcome === 'failed') {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'rpa-run-inline-action';
        retry.append(productIcon('restart'), document.createTextNode(` ${t('common.retry')}`));
        retry.disabled = ctx.view.connection !== 'connected' || isActiveActivity(ctx.view);
        retry.dataset.rpaProductAction = 'retry-task';
        retry.addEventListener('click', () => {ctx.commands.retryTask(task.taskId);});
        section.append(retry);
    }
    return section;
};

const renderControls = (ctx: DocumentContext, task: AgentTaskView): HTMLElement => {
    const transition = taskControlTransition(ctx);
    const actions = el('div', 'rpa-row');
    if (transition === 'pausing') {
        actions.append(button('Pausing…', () => undefined, 'ghost', { disabled: true, dataAction: 'pausing-task' }));
    } else if (transition === 'resuming') {
        actions.append(button('Resuming…', () => undefined, 'primary', { disabled: true, dataAction: 'resuming-task' }));
    } else if (task.status === 'running') {
        actions.append(button('Pause', () => { ctx.commands.pauseTask(); }, 'ghost', { dataAction: 'pause-task' }));
    } else if (task.status === 'paused') {
        actions.append(button('Resume', () => { ctx.commands.resumeTask(); }, 'primary', { dataAction: 'resume-task' }));
    }
    actions.append(stopButton(ctx));
    return actions;
};

const renderSaveAutomation = (ctx: DocumentContext, task: AgentTaskView): HTMLElement | null => {
    if (task.status !== 'completed' || task.result?.saveEligible !== true) {
        return null;
    }
    const wrap = el('div', 'rpa-run-save');
    const saveState = ctx.view.automationSave;
    const saveOperation = saveState?.operation;
    if (saveState && saveOperation?.status === 'succeeded') {
        const savedName = saveState.name;
        wrap.append(statusLine('✓', `Saved as ${savedName}`, 'success'));
        const row = el('div', 'rpa-row');
        row.append(
            button('Open in Workbench', () => { ctx.actions.openAutomation(savedName); }, 'ghost', {
                dataAction: 'open-saved-automation',
            }),
            button('Run it', () => { ctx.actions.runAutomation(savedName); }, 'primary', {
                disabled: ctx.view.connection !== 'connected' || isActiveActivity(ctx.view),
                dataAction: 'run-saved-automation',
            }),
        );
        wrap.append(row);
        return wrap;
    }
    if (!ctx.ui.automationSaveOpen) {
        wrap.append(
            button('Save as Automation', () => {
                ctx.ui.automationSaveOpen = true;
                ctx.ui.automationName = task.title;
                ctx.rerender();
            }, 'ghost', {
                disabled: ctx.view.connection !== 'connected',
                dataAction: 'save-automation',
            }),
        );
        return wrap;
    }
    const input = window.document.createElement('input');
    input.type = 'text';
    input.className = 'rpa-input';
    input.maxLength = 80;
    input.value = ctx.ui.automationName;
    input.placeholder = uiText('Automation name');
    input.dataset.rpaProductField = 'automation-name';
    input.addEventListener('input', () => { ctx.ui.automationName = input.value; });
    wrap.append(input);
    if (saveOperation?.status === 'rejected' || saveOperation?.status === 'failed') {
        wrap.append(muted(saveOperation.fault.message));
    } else if (saveOperation?.status === 'pending') {
        wrap.append(muted(uiText('Saving…')));
    }
    const validation = muted(uiText('Use letters, numbers, dots, underscores, or hyphens; spaces are not allowed.'));
    validation.hidden = isValidAutomationName(ctx.ui.automationName);
    const row = el('div', 'rpa-row');
    const saveButton = button('Save', () => { ctx.commands.saveAutomation(ctx.ui.automationName); }, 'primary', {
        disabled: ctx.view.connection !== 'connected'
            || saveOperation?.status === 'pending'
            || !isValidAutomationName(ctx.ui.automationName),
        dataAction: 'confirm-save-automation',
    });
    input.disabled = saveOperation?.status === 'pending';
    input.addEventListener('input', () => {
        const valid = isValidAutomationName(input.value);
        saveButton.disabled = ctx.view.connection !== 'connected' || saveOperation?.status === 'pending' || !valid;
        validation.hidden = valid;
    });
    row.append(
        saveButton,
        button('Cancel', () => {
            ctx.ui.automationSaveOpen = false;
            ctx.rerender();
        }, 'ghost', { dataAction: 'cancel-save-automation' }),
    );
    wrap.append(validation, row);
    return wrap;
};

/**
 * Legacy live/history Run content. `readOnly` history runs keep structure and
 * evidence but expose no live controls; closing a Run tab never stops the
 * runtime (spec §15.5) and is handled by the document model, not here.
 */
const renderRunContent = (root: HTMLElement, ctx: DocumentContext, task: AgentTaskView, readOnly: boolean): void => {
    const header = el('div', 'rpa-run-header');
    header.append(el('div', 'rpa-run-title', [task.title]), renderLegacyRunState(task));
    header.dataset.rpaProductBlock = 'run-header';
    root.append(header);

    if (task.phase && !isTerminalStatus(task.status)) {
        const stage = el('div', 'rpa-run-stage');
        stage.dataset.rpaProductBlock = 'run-stage';
        stage.append(muted(t('run.currentStage', {stage: uiText(phaseLabel(task.phase))})));
        root.append(stage);
    }

    if (task.status === 'waiting_for_user' && task.interaction && !readOnly) {
        const interactionHost = el('div', 'rpa-run-interaction');
        interactionHost.dataset.rpaProductBlock = 'run-interaction';
        renderInteractionCard(interactionHost, ctx, task.interaction);
        root.append(interactionHost);
        return;
    }

    if (isTerminalStatus(task.status)) {
        root.append(renderLegacyTerminalView(ctx, task));
        const save = renderSaveAutomation(ctx, task);
        if (save) {
            root.append(save);
        }
        return;
    }

    if (!readOnly) {
        root.append(renderControls(ctx, task));
    }
};

export const createRunDocumentView = (): DocumentView => {
    const root = el('div', 'rpa-document-view');
    const update = (ctx: DocumentContext, task: AgentTaskView | undefined, readOnly: boolean): void => {
        const focusTarget = captureRunFocus(root);
        root.dataset.rpaProductDocument = 'run';
        root.classList.remove('rpa-run-document');
        root.replaceChildren();
        if (!task) {
            const stale = el('div', 'rpa-card');
            stale.append(
                muted(t('run.staleProjection')),
            );
            root.append(stale);
            return;
        }
        root.classList.add('rpa-run-document');
        renderRunContent(root, ctx, task, readOnly);
        restoreRunFocus(root, focusTarget);
    };
    return {kind: 'run', root, update};
};

const SERVICE_STATUS_META: Record<WorkbenchRunStatus, { glyph: string; labelKey: MessageKey; tone: string; pulse: boolean }> = {
    queued: { glyph: '●', labelKey: 'run.status.queued', tone: 'info', pulse: true },
    running: { glyph: '●', labelKey: 'run.status.running', tone: 'running', pulse: true },
    paused: { glyph: 'Ⅱ', labelKey: 'run.status.paused', tone: 'info', pulse: false },
    waiting_for_user: { glyph: '●', labelKey: 'run.status.waiting', tone: 'waiting', pulse: true },
    stopping: { glyph: '⊘', labelKey: 'run.status.stopping', tone: 'muted', pulse: false },
    completed: { glyph: '✓', labelKey: 'run.status.completed', tone: 'success', pulse: false },
    failed: { glyph: '✗', labelKey: 'run.status.failed', tone: 'error', pulse: false },
    stopped: { glyph: '⊘', labelKey: 'run.status.stopped', tone: 'muted', pulse: false },
};

const currentSafePointBoundary = (run: WorkbenchAutomationRun): string | undefined => {
    if (run.currentNode?.lifecycle === 'running') {return run.currentNode.label;}
    if (run.action?.state !== 'started') {return undefined;}
    return run.action.entity ? `${run.action.verb} · ${run.action.entity}` : run.action.verb;
};

const safePointControlPendingLabel = (
    operation: 'pause' | 'stop',
    run: WorkbenchAutomationRun,
): string => {
    const boundary = currentSafePointBoundary(run);
    if (operation === 'pause') {
        return boundary
            ? t('run.safePoint.pauseWithBoundary', {boundary})
            : t('run.safePoint.pause');
    }
    return boundary
        ? t('run.safePoint.stopWithBoundary', {boundary})
        : t('run.safePoint.stop');
};

const renderServiceRunInteraction = (ctx: DocumentContext, run: WorkbenchAutomationRun): HTMLElement | null => {
    const interaction = run.interaction;
    if (run.status !== 'waiting_for_user' || !interaction) {return null;}
    const pending = ctx.runMutations.get(run.runId)?.pending === true;
    const disabled = ctx.view.connection !== 'connected' || pending;

    if (ctx.trustedInteractionSurface !== true) {
        return card([
            statusLine('⚠', 'Confirmation required', 'waiting'),
            muted(uiText('Review the pending action and make the final decision in the extension.')),
            button(
                'Open Confirmation',
                () => {ctx.commands.openInteractionConfirmation();},
                'primary',
                {disabled, dataAction: 'open-run-interaction-confirmation'},
            ),
        ]);
    }

    if (interaction.kind !== 'approval') {
        return card([
            statusLine('⚠', 'Interaction required', 'waiting'),
            muted(uiText('This Run interaction cannot be resolved from the current product surface.')),
        ]);
    }

    const decisions = el('div', 'rpa-row');
    decisions.append(
        button(
            'Approve',
            () => {ctx.actions.approveRun(run.runId, interaction.interactionId);},
            'primary',
            {disabled, dataAction: 'approve-run-interaction'},
        ),
        button(
            'Deny',
            () => {ctx.actions.denyRun(run.runId, interaction.interactionId);},
            'ghost',
            {disabled, dataAction: 'deny-run-interaction'},
        ),
    );
    return card([
        statusLine('⚠', 'Approval needed', 'waiting'),
        cardTitle(uiText(interaction.summary)),
        muted(uiText(interaction.risk ?? 'unknown')),
        decisions,
    ]);
};

const renderServiceRunControls = (ctx: DocumentContext, run: WorkbenchAutomationRun): HTMLElement | null => {
    const capabilities = run.controls;
    if (!capabilities) {return null;}
    const actions = el('div', 'rpa-debug-toolbar');
    const disconnected = ctx.view.connection !== 'connected';
    const mutationPending = ctx.runMutations.get(run.runId)?.pending === true;
    if (run.status === 'running' && capabilities.pause.supported) {
        const pause = document.createElement('button');
        pause.type = 'button';
        pause.className = 'rpa-symbol-button';
        pause.append(productIcon('pause'));
        pause.disabled = disconnected || mutationPending || run.controlRequest?.kind === 'pause';
        pause.dataset.rpaProductAction = 'pause-run';
        pause.setAttribute('aria-label', t('run.control.pause'));
        pause.setAttribute('title', t('run.control.pause'));
        pause.addEventListener('click', () => {ctx.actions.pauseRun(run.runId);});
        actions.append(pause);
    }
    if (run.status === 'paused' && capabilities.resume.supported) {
        const resume = document.createElement('button');
        resume.type = 'button';
        resume.className = 'rpa-symbol-button';
        resume.append(productIcon('continue'));
        resume.disabled = disconnected || mutationPending;
        resume.dataset.rpaProductAction = 'resume-run';
        resume.setAttribute('aria-label', t('run.control.continue'));
        resume.setAttribute('title', `${t('run.control.continue')} (${formatKeybinding(ctx.keybindings['debug.runContinue'])})`);
        resume.addEventListener('click', () => {ctx.actions.resumeRun(run.runId);});
        actions.append(resume);
    }
    if (run.status === 'paused' && capabilities.stepOver.supported) {
        const stepOver = document.createElement('button');
        stepOver.type = 'button';
        stepOver.className = 'rpa-symbol-button';
        stepOver.append(productIcon('step-over'));
        stepOver.disabled = disconnected || mutationPending;
        stepOver.dataset.rpaProductAction = 'step-over-run';
        stepOver.setAttribute('aria-label', t('run.control.stepOver'));
        stepOver.setAttribute('title', `${t('run.control.stepOver')} (${formatKeybinding(ctx.keybindings['debug.stepOver'])})`);
        stepOver.addEventListener('click', () => {ctx.actions.stepOverRun(run.runId);});
        actions.append(stepOver);
    }
    if (run.status === 'paused' && capabilities.stepInto.supported) {
        const stepInto = document.createElement('button');
        stepInto.type = 'button';
        stepInto.className = 'rpa-symbol-button';
        stepInto.append(productIcon('step-into'));
        stepInto.disabled = disconnected || mutationPending;
        stepInto.dataset.rpaProductAction = 'step-into-run';
        stepInto.setAttribute('aria-label', t('run.control.stepInto'));
        stepInto.setAttribute('title', `${t('run.control.stepInto')} (${formatKeybinding(ctx.keybindings['debug.stepInto'])})`);
        stepInto.addEventListener('click', () => {ctx.actions.stepIntoRun(run.runId);});
        actions.append(stepInto);
    }
    if (run.status === 'paused' && capabilities.stepOut.supported) {
        const stepOut = document.createElement('button');
        stepOut.type = 'button';
        stepOut.className = 'rpa-symbol-button';
        stepOut.append(productIcon('step-out'));
        stepOut.disabled = disconnected || mutationPending;
        stepOut.dataset.rpaProductAction = 'step-out-run';
        stepOut.setAttribute('aria-label', t('run.control.stepOut'));
        stepOut.setAttribute('title', `${t('run.control.stepOut')} (${formatKeybinding(ctx.keybindings['debug.stepOut'])})`);
        stepOut.addEventListener('click', () => {ctx.actions.stepOutRun(run.runId);});
        actions.append(stepOut);
    }
    if (capabilities.restart.supported) {
        const restart = document.createElement('button');
        restart.type = 'button';
        restart.className = 'rpa-symbol-button';
        restart.append(productIcon('restart'));
        restart.disabled = disconnected || mutationPending;
        restart.dataset.rpaProductAction = 'restart-run';
        restart.setAttribute('aria-label', t('run.control.restart'));
        restart.setAttribute('title', t('run.control.restartTitle'));
        restart.addEventListener('click', () => {ctx.actions.restartRun(run.runId);});
        actions.append(restart);
    }
    if (!isWorkbenchRunTerminal(run.status) && capabilities.stop.supported) {
        const stop = document.createElement('button');
        stop.type = 'button';
        stop.className = 'rpa-symbol-button rpa-debug-stop';
        stop.append(productIcon('stop'));
        stop.disabled = disconnected || mutationPending;
        stop.dataset.rpaProductAction = 'stop-run';
        stop.setAttribute('aria-label', t('run.control.stop'));
        stop.setAttribute('title', t('run.control.stop'));
        stop.addEventListener('click', () => {ctx.actions.stopRun(run.runId);});
        actions.append(stop);
    }
    return actions.childElementCount > 0 ? actions : null;
};

const runNodeMarker = (lifecycle: WorkbenchRunProgramNode['lifecycle']): HTMLElement => {
    const marker = el('span', `rpa-run-program-glyph rpa-run-program-glyph--${lifecycle}`);
    if (lifecycle === 'completed') {marker.append(productIcon('check'));}
    else if (lifecycle === 'failed') {marker.append(productIcon('error'));}
    else if (lifecycle === 'running') {marker.append(productIcon('run'));}
    return marker;
};

type RunProgramViewState = {
    expandedNodeIds: Set<string>;
    selectedNodeId?: string;
};

type RunFocusTarget =
    | Readonly<{kind: 'action'; action: string}>
    | Readonly<{kind: 'program'; nodeId: string; part: 'row' | 'toggle' | 'source'}>
    | Readonly<{kind: 'overview-summary'}>
    | Readonly<{kind: 'overview-node'; nodeId: string}>
    | Readonly<{kind: 'entity'; label: string}>;

const captureRunFocus = (root: HTMLElement): RunFocusTarget | null => {
    const active = (root.getRootNode() as Document | ShadowRoot).activeElement;
    if (!active || !root.contains(active)) {return null;}

    const programRow = active.closest('.rpa-run-program-node');
    const programNodeId = programRow?.getAttribute('data-rpa-product-program-node');
    if (programRow && programNodeId) {
        const part = active === programRow
            ? 'row'
            : active.classList.contains('rpa-run-program-toggle')
                ? 'toggle'
                : active.classList.contains('rpa-run-program-source') ? 'source' : null;
        if (part) {return {kind: 'program', nodeId: programNodeId, part};}
    }

    if (active.classList.contains('rpa-run-overview-summary')) {return {kind: 'overview-summary'};}
    const graphNode = active.getAttribute('data-rpa-product-graph-node');
    if (graphNode) {return {kind: 'overview-node', nodeId: graphNode};}
    const action = active.getAttribute('data-rpa-product-action');
    if (action) {return {kind: 'action', action};}
    if (active.classList.contains('rpa-run-entity-chip')) {
        return {kind: 'entity', label: active.textContent};
    }
    return null;
};

const restoreRunFocus = (
    root: HTMLElement,
    target: RunFocusTarget | null,
): boolean => {
    if (!target) {return false;}
    let node: HTMLElement | SVGElement | null;
    if (target.kind === 'program') {
        const row = Array.from(root.querySelectorAll<HTMLElement>('[data-rpa-product-program-node]'))
            .find((candidate) => candidate.dataset.rpaProductProgramNode === target.nodeId) ?? null;
        node = target.part === 'row'
            ? row
            : row?.querySelector<HTMLElement>(target.part === 'toggle' ? '.rpa-run-program-toggle' : '.rpa-run-program-source') ?? null;
    } else if (target.kind === 'overview-summary') {
        node = root.querySelector<HTMLElement>('.rpa-run-overview-summary');
    } else if (target.kind === 'overview-node') {
        node = Array.from(root.querySelectorAll<SVGElement>('[data-rpa-product-graph-node]'))
            .find((candidate) => candidate.getAttribute('data-rpa-product-graph-node') === target.nodeId) ?? null;
    } else if (target.kind === 'action') {
        node = Array.from(root.querySelectorAll<HTMLElement>('[data-rpa-product-action]'))
            .find((candidate) => candidate.dataset.rpaProductAction === target.action) ?? null;
    } else {
        node = Array.from(root.querySelectorAll<HTMLElement>('.rpa-run-entity-chip'))
            .find((candidate) => candidate.textContent === target.label) ?? null;
    }
    if (!node) {return false;}
    node.focus({preventScroll: true});
    return true;
};

const canRetainRunFocus = (target: RunFocusTarget): boolean =>
    target.kind === 'program' || target.kind === 'overview-summary' || target.kind === 'overview-node';

const renderRunProgramTree = (
    ctx: DocumentContext,
    run: WorkbenchAutomationRun,
    viewState: RunProgramViewState,
    onViewStateChanged: () => void,
): HTMLElement | null => {
    const program = run.program;
    if (!program || program.nodes.length === 0) {return null;}
    const section = el('div', 'rpa-run-program');
    section.dataset.rpaProductBlock = 'run-program';
    section.append(cardTitle(t('run.program.title')));
    const byId = new Map(program.nodes.map((node) => [node.id, node] as const));
    const currentId = run.currentNode?.id;
    const roots = program.nodes.filter((node) => node.parentId === undefined || !byId.has(node.parentId));

    const renderNode = (node: WorkbenchRunProgramNode, depth: number): HTMLElement => {
        const row = el('div', `rpa-run-program-node rpa-run-program-node--${node.lifecycle}`);
        row.dataset.rpaProductProgramNode = node.id;
        row.dataset.rpaProductLifecycle = node.lifecycle;
        row.setAttribute('role', 'treeitem');
        row.tabIndex = 0;
        const selected = node.id === viewState.selectedNodeId;
        row.setAttribute('aria-selected', selected ? 'true' : 'false');
        if (selected) {row.classList.add('rpa-run-program-node--selected');}
        if (node.id === currentId) {
            row.classList.add('rpa-run-program-node--current');
            row.setAttribute('aria-current', 'step');
        }
        const childNodes = node.children.flatMap((childId) => {
            const child = byId.get(childId);
            return child ? [child] : [];
        });
        const expandable = childNodes.length > 0;
        const expanded = expandable && viewState.expandedNodeIds.has(node.id);
        if (expandable) {row.setAttribute('aria-expanded', expanded ? 'true' : 'false');}
        row.style.setProperty('--rpa-run-depth', String(depth));
        const disclosure = document.createElement('button');
        disclosure.type = 'button';
        disclosure.className = `rpa-run-program-toggle${expanded ? ' rpa-run-program-toggle--expanded' : ''}`;
        disclosure.disabled = !expandable;
        disclosure.setAttribute('aria-label', expandable
            ? uiText(`${expanded ? 'Collapse' : 'Expand'} ${node.label}`)
            : uiText(`${node.label} has no child nodes`));
        disclosure.append(productIcon('chevron-right'));
        disclosure.addEventListener('click', (event) => {
            event.stopPropagation();
            if (!expandable) {return;}
            if (expanded) {viewState.expandedNodeIds.delete(node.id);}
            else {viewState.expandedNodeIds.add(node.id);}
            onViewStateChanged();
        });
        row.append(
            disclosure,
            runNodeMarker(node.lifecycle),
            el('span', 'rpa-run-program-label', [uiText(node.label)]),
        );
        if (node.source) {
            const source = document.createElement('button');
            source.type = 'button';
            source.className = 'rpa-run-program-source';
            source.dataset.rpaProductAction = `run-source:${node.id}`;
            source.textContent = t('run.program.line', {line: node.source.line});
            source.setAttribute('aria-label', uiText(`Open ${node.label} in Script at line ${String(node.source.line)}`));
            source.addEventListener('click', (event) => {
                event.stopPropagation();
                ctx.actions.revealScriptLocation(node.source ?? {line: 1, column: 1, endLine: 1, endColumn: 1}, run.automation.name);
            });
            row.append(source);
        }
        const selectNode = (): void => {
            if (viewState.selectedNodeId === node.id) {return;}
            viewState.selectedNodeId = node.id;
            onViewStateChanged();
        };
        row.addEventListener('click', selectNode);
        row.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.key !== 'Enter' && event.key !== ' ') {return;}
            event.preventDefault();
            selectNode();
        });
        const wrap = el('div', 'rpa-run-program-branch', [row]);
        if (expanded) {
            for (const child of childNodes) {wrap.append(renderNode(child, depth + 1));}
        }
        return wrap;
    };

    section.setAttribute('role', 'tree');
    for (const rootNode of roots) {section.append(renderNode(rootNode, 0));}
    return section;
};

const shortRevision = (revision: string): string => {
    const digest = revision.includes(':') ? revision.slice(revision.indexOf(':') + 1) : revision;
    return digest.length > 9 ? digest.slice(0, 9) : digest;
};

const runCompareLabel = (run: WorkbenchAutomationRun): string =>
    `${runExecutionTitle(run)} · ${t(SERVICE_STATUS_META[run.status].labelKey)} · rev ${shortRevision(run.automation.revision)}`;

const runFailureTarget = (run: WorkbenchAutomationRun): string | undefined => {
    const failedNode = run.currentNode?.lifecycle === 'failed'
        ? run.currentNode
        : run.program?.nodes.find((node) => node.lifecycle === 'failed');
    if (failedNode) {return failedNode.label;}
    if (run.action) {
        return run.action.entity
            ? `${run.action.verb} · ${run.action.entity}`
            : run.action.verb;
    }
    return undefined;
};

/** Ordinary product surfaces expose semantic failure context only. The exact
 * backend code/message remain available in Developer mode for the selected
 * Formal Run and must not leak through Run or Compare documents. */
const runFailureText = (run: WorkbenchAutomationRun): string => {
    if (!run.failure) {return t('run.failure.none');}
    const target = runFailureTarget(run);
    return target
        ? t('run.failure.withTarget', {target})
        : t('run.failure.generic');
};

const runProgramSummary = (run: WorkbenchAutomationRun): string => {
    const nodes = run.program?.nodes ?? [];
    if (nodes.length === 0) {return t('run.compare.notReported');}
    const completed = nodes.filter((node) => node.lifecycle === 'completed').length;
    const failed = nodes.filter((node) => node.lifecycle === 'failed').length;
    const skipped = nodes.filter((node) => node.lifecycle === 'skipped').length;
    return t('run.program.summary', {total: nodes.length, completed, failed, skipped});
};

type RunCompareField = Readonly<{
    label: string;
    left: string;
    right: string;
    leftTitle?: string;
    rightTitle?: string;
    code?: boolean;
}>;

const renderRunCompareField = (field: RunCompareField): HTMLElement => {
    const changed = field.left !== field.right;
    const row = el('div', `rpa-run-compare-row${changed ? ' rpa-run-compare-row--changed' : ''}`);
    row.append(el('span', 'rpa-run-compare-key', [field.label]));
    const left = el(field.code ? 'pre' : 'span', `rpa-run-compare-value${field.code ? ' rpa-run-compare-value--code' : ''}`, [field.left]);
    const right = el(field.code ? 'pre' : 'span', `rpa-run-compare-value${field.code ? ' rpa-run-compare-value--code' : ''}`, [field.right]);
    if (field.leftTitle) {left.title = field.leftTitle;}
    if (field.rightTitle) {right.title = field.rightTitle;}
    row.append(left, right);
    return row;
};

const renderRunProgramComparison = (left: WorkbenchAutomationRun, right: WorkbenchAutomationRun): HTMLElement | null => {
    const leftNodes = new Map((left.program?.nodes ?? []).map((node) => [node.path, node] as const));
    const rightNodes = new Map((right.program?.nodes ?? []).map((node) => [node.path, node] as const));
    const paths = [...new Set([...leftNodes.keys(), ...rightNodes.keys()])].sort();
    const changed = paths.flatMap((path) => {
        const leftNode = leftNodes.get(path);
        const rightNode = rightNodes.get(path);
        if (leftNode && leftNode.kind === rightNode?.kind
            && leftNode.label === rightNode.label
            && leftNode.lifecycle === rightNode.lifecycle) {
            return [];
        }
        return [{path, leftNode, rightNode}];
    });
    if (changed.length === 0) {return null;}

    const section = el('div', 'rpa-run-compare-program');
    section.append(el('div', 'rpa-run-compare-subtitle', [t('run.compare.programDiff')]));
    const header = el('div', 'rpa-run-compare-program-row rpa-run-compare-program-row--header');
    header.append(
        el('span', undefined, [t('run.compare.path')]),
        el('span', undefined, [t('run.compare.current')]),
        el('span', undefined, [t('run.compare.compared')]),
    );
    section.append(header);
    for (const entry of changed) {
        const row = el('div', 'rpa-run-compare-program-row');
        const describe = (node: WorkbenchRunProgramNode | undefined): string => node
            ? `${node.label} · ${node.lifecycle}`
            : t('run.compare.onlyCompared');
        row.append(
            el('code', 'rpa-run-compare-path', [entry.path]),
            el('span', undefined, [entry.leftNode ? describe(entry.leftNode) : t('run.compare.onlyCompared')]),
            el('span', undefined, [entry.rightNode ? describe(entry.rightNode) : t('run.compare.onlyCurrent')]),
        );
        section.append(row);
    }
    return section;
};

const renderRunComparison = (left: WorkbenchAutomationRun, right: WorkbenchAutomationRun): HTMLElement => {
    const section = el('section', 'rpa-run-compare');
    section.dataset.rpaProductRunCompare = 'true';
    const heading = el('div', 'rpa-run-compare-heading');
    heading.append(
        productIcon('branch'),
        el('span', 'rpa-run-compare-title', [t('run.compare.title')]),
    );
    section.append(heading);
    const columns = el('div', 'rpa-run-compare-column-head');
    columns.append(
        el('span', undefined, ['']),
        el('span', undefined, [t('run.compare.current')]),
        el('span', undefined, [t('run.compare.compared')]),
    );
    section.append(columns);
    const fields: RunCompareField[] = [
        {
            label: t('run.compare.execution'),
            left: runExecutionDiscriminator(left),
            right: runExecutionDiscriminator(right),
        },
        {
            label: t('run.compare.revision'),
            left: `rev ${shortRevision(left.automation.revision)}`,
            right: `rev ${shortRevision(right.automation.revision)}`,
            leftTitle: left.automation.revision,
            rightTitle: right.automation.revision,
        },
        {
            label: t('run.compare.status'),
            left: t(SERVICE_STATUS_META[left.status].labelKey),
            right: t(SERVICE_STATUS_META[right.status].labelKey),
        },
        {
            label: t('run.compare.output'),
            left: left.output ?? t('run.compare.notReported'),
            right: right.output ?? t('run.compare.notReported'),
            code: true,
        },
        {label: t('run.compare.failure'), left: runFailureText(left), right: runFailureText(right)},
        {label: t('run.compare.program'), left: runProgramSummary(left), right: runProgramSummary(right)},
    ];
    for (const field of fields) {section.append(renderRunCompareField(field));}
    const program = renderRunProgramComparison(left, right);
    if (program) {section.append(program);}
    return section;
};

const renderServiceRunAction = (ctx: DocumentContext, run: WorkbenchAutomationRun): HTMLElement | null => {
    const action = run.action;
    if (!action) {return null;}
    const row = el('div', `rpa-run-current-action rpa-run-current-action--${action.state}`);
    row.append(
        productIcon(action.state === 'failed' ? 'error' : 'run'),
        el('span', 'rpa-run-action-verb', [action.verb]),
    );
    const ref = action.entityRef;
    if (ref?.revealTarget && ref.resolvable) {
        const entity = document.createElement('button');
        entity.type = 'button';
        entity.className = 'rpa-entity-chip rpa-run-entity-chip';
        entity.dataset.rpaProductEntity = 'true';
        entity.textContent = ref.label;
        entity.setAttribute('aria-label', uiText(`Reveal ${ref.label} on page`));
        entity.addEventListener('mouseenter', () => {ctx.actions.revealEntity(ref.revealTarget ?? '', 'hover');});
        entity.addEventListener('click', () => {ctx.actions.revealEntity(ref.revealTarget ?? '', 'reveal');});
        row.append(entity);
    } else if (action.entity) {
        row.append(el('span', 'rpa-entity-label', [action.entity]));
    }
    return row;
};

const renderServiceRunTerminal = (ctx: DocumentContext, run: WorkbenchAutomationRun): HTMLElement => {
    const section = el('div', 'rpa-run-terminal');
    section.dataset.rpaProductBlock = 'run-outcome';
    if (run.status === 'completed') {
        section.append(
            run.output !== undefined && run.output.length > 0
                ? muted(t('run.output', {output: run.output}))
                : muted(t('run.completed')),
        );
    } else if (run.status === 'failed') {
        section.append(muted(runFailureText(run)));
    } else {
        section.append(muted(t('run.stopped')));
    }
    if (run.status === 'failed' && run.automation.name !== undefined && run.controls?.restart.supported !== true) {
        // Retry starts a NEW run from the pinned revision — never retryTask.
        const mutationPending = ctx.runMutations.get(run.runId)?.pending === true;
        const row = el('div', 'rpa-row');
        row.append(
            button('Retry', () => { ctx.actions.retryRun(run.runId); }, 'primary', {
                disabled: ctx.view.connection !== 'connected' || mutationPending,
                dataAction: 'retry-run',
            }),
        );
        section.append(row);
    }
    return section;
};

/**
 * Real Run document (WorkbenchInfrastructure §5): bound to a backend
 * AutomationRun by runId, independent of the legacy active-task projection.
 * Renders only what the backend reports — status, current location, real
 * progress counters, the semantic current action, and terminal output/failure.
 * Controls appear only for capabilities the backend declares supported, and
 * closing the tab never touches the runtime (spec §15.5).
 */
const renderServiceRunContent = (
    root: HTMLElement,
    ctx: DocumentContext,
    run: WorkbenchAutomationRun,
    title: string,
    programViewState: RunProgramViewState,
    overviewViewState: RunOverviewViewState,
    onProgramViewStateChanged: () => void,
): void => {
    const meta = SERVICE_STATUS_META[run.status];
    const header = el('div', 'rpa-run-header');
    const titleNode = el('div', 'rpa-run-title', [title.replace(/^Run:\s*/u, '')]);
    const state = el('div', `rpa-run-state rpa-run-state--${meta.tone}`, [t(meta.labelKey)]);
    const revision = el('span', 'rpa-run-revision', [`rev ${shortRevision(run.automation.revision)}`]);
    revision.title = run.automation.revision;
    const headerMeta = el('div', 'rpa-run-header-meta', [revision, state]);
    header.append(titleNode, headerMeta);
    header.dataset.rpaProductBlock = 'run-header';
    root.append(header);

    const mutation = ctx.runMutations.get(run.runId);
    if (mutation?.pending) {
        const label = mutation.operation === 'pause' ? safePointControlPendingLabel('pause', run)
            : mutation.operation === 'resume' ? t('run.mutation.continuing')
            : mutation.operation === 'stepInto' ? t('run.mutation.steppingInto')
            : mutation.operation === 'stepOver' ? t('run.mutation.steppingOver')
            : mutation.operation === 'stepOut' ? t('run.mutation.steppingOut')
            : mutation.operation === 'approve' ? t('run.mutation.approving')
            : mutation.operation === 'deny' ? t('run.mutation.denying')
            : mutation.operation === 'restart' ? t('run.mutation.restarting')
            : mutation.operation === 'stop' ? safePointControlPendingLabel('stop', run)
            : t('run.mutation.retrying');
        root.append(el('div', 'rpa-run-mutation-state', [label]));
    } else if (run.controlRequest) {
        root.append(el('div', 'rpa-run-mutation-state', [
            safePointControlPendingLabel(run.controlRequest.kind, run),
        ]));
    } else if (mutation?.error) {
        root.append(el('div', 'rpa-run-mutation-error', [uiText(mutation.error)]));
    }

    const interaction = renderServiceRunInteraction(ctx, run);
    if (interaction) {root.append(interaction);}

    const controls = renderServiceRunControls(ctx, run);
    const compareCandidates = ctx.serviceRuns.filter((candidate) => candidate.runId !== run.runId);
    const comparedRunId = ctx.runCompareTargets.get(run.runId);
    const comparedRun = comparedRunId === undefined
        ? undefined
        : ctx.serviceRuns.find((candidate) => candidate.runId === comparedRunId);
    const compareControl = compareCandidates.length === 0 ? null : (() => {
        const compare = document.createElement('button');
        compare.type = 'button';
        compare.className = `rpa-symbol-button${comparedRun ? ' rpa-symbol-button--active' : ''}`;
        compare.dataset.rpaProductAction = 'compare-run';
        const compareLabel = comparedRun ? t('run.compare.change') : t('run.compare.action');
        compare.setAttribute('aria-label', compareLabel);
        compare.setAttribute('title', compareLabel);
        compare.append(productIcon('branch'));
        compare.addEventListener('click', (event: MouseEvent) => {
            showContextMenu(compare, event, [
                ...(comparedRun ? [{
                    label: t('run.compare.stop'),
                    action: () => {ctx.actions.setRunCompareTarget(run.runId, null);},
                }] : []),
                ...compareCandidates.map((candidate) => ({
                    label: runCompareLabel(candidate),
                    action: () => {ctx.actions.setRunCompareTarget(run.runId, candidate.runId);},
                    disabled: candidate.runId === comparedRun?.runId,
                })),
            ]);
        });
        return compare;
    })();
    if (controls) {
        if (compareControl) {controls.append(compareControl);}
        header.append(controls);
    } else if (compareControl) {
        header.append(el('div', 'rpa-debug-toolbar', [compareControl]));
    }

    if (comparedRun) {root.append(renderRunComparison(run, comparedRun));}

    const overview = renderRunProgramOverview({
        run,
        selectedNodeId: programViewState.selectedNodeId,
        state: overviewViewState,
        onSelect: (nodeId, ancestorIds) => {
            programViewState.selectedNodeId = nodeId;
            for (const ancestorId of ancestorIds) {programViewState.expandedNodeIds.add(ancestorId);}
            onProgramViewStateChanged();
        },
    });
    if (overview) {root.append(overview);}

    const programTree = renderRunProgramTree(ctx, run, programViewState, onProgramViewStateChanged);
    if (programTree) {root.append(programTree);}

    if (run.location !== undefined && !isWorkbenchRunTerminal(run.status)) {
        const stage = el('div', 'rpa-run-stage');
        stage.dataset.rpaProductBlock = 'run-stage';
        stage.append(muted(t('run.currentLocation', {location: run.location})));
        root.append(stage);
    }

    if (run.progress) {
        const progress = run.progress.total !== undefined
            ? t('run.progressOf', {completed: run.progress.completed, total: run.progress.total})
            : t('run.stepsCompleted', {completed: run.progress.completed});
        root.append(muted(progress));
    }

    const action = renderServiceRunAction(ctx, run);
    if (action) {root.append(action);}

    if (isWorkbenchRunTerminal(run.status)) {
        root.append(renderServiceRunTerminal(ctx, run));
        return;
    }
};

export const createServiceRunDocumentView = (): DocumentView => {
    const root = el('div', 'rpa-document-view');
    root.tabIndex = -1;
    const programViewState: RunProgramViewState = {expandedNodeIds: new Set()};
    const overviewViewState: RunOverviewViewState = {open: true};
    let boundRunId: string | null = null;
    let initializedProgramState = false;
    let retainedFocusTarget: RunFocusTarget | null = null;
    const update = (ctx: DocumentContext, run: WorkbenchAutomationRun | undefined, title: string): void => {
        const active = (root.getRootNode() as Document | ShadowRoot).activeElement;
        const capturedFocusTarget = captureRunFocus(root);
        const focusTarget = capturedFocusTarget ?? (active === root ? retainedFocusTarget : null);
        if (capturedFocusTarget) {retainedFocusTarget = capturedFocusTarget;}
        else if (active !== root) {retainedFocusTarget = null;}
        root.dataset.rpaProductDocument = 'run';
        root.replaceChildren();
        if (!run) {
            const stale = el('div', 'rpa-card');
            stale.append(
                muted(t('run.staleAvailable')),
            );
            root.append(stale);
            if (focusTarget && canRetainRunFocus(focusTarget)) {
                retainedFocusTarget = focusTarget;
                root.focus({preventScroll: true});
            } else {
                retainedFocusTarget = null;
            }
            return;
        }
        if (boundRunId !== run.runId) {
            boundRunId = run.runId;
            initializedProgramState = false;
            retainedFocusTarget = null;
            overviewViewState.open = true;
            programViewState.expandedNodeIds.clear();
            programViewState.selectedNodeId = undefined;
        }
        const nodes = run.program?.nodes ?? [];
        const nodeIds = new Set(nodes.map((node) => node.id));
        for (const id of [...programViewState.expandedNodeIds]) {
            if (!nodeIds.has(id)) {programViewState.expandedNodeIds.delete(id);}
        }
        if (!initializedProgramState && nodes.length > 0) {
            for (const node of nodes) {
                if (node.children.length > 0) {programViewState.expandedNodeIds.add(node.id);}
            }
            programViewState.selectedNodeId = run.currentNode?.id;
            initializedProgramState = true;
        } else if (programViewState.selectedNodeId && !nodeIds.has(programViewState.selectedNodeId)) {
            programViewState.selectedNodeId = run.currentNode?.id;
        }
        renderServiceRunContent(root, ctx, run, title, programViewState, overviewViewState, () => {update(ctx, run, title);});
        if (restoreRunFocus(root, focusTarget)) {
            retainedFocusTarget = null;
        } else if (focusTarget && canRetainRunFocus(focusTarget)) {
            retainedFocusTarget = focusTarget;
            root.focus({preventScroll: true});
        } else {
            retainedFocusTarget = null;
        }
    };
    return {kind: 'service-run', root, update};
};
