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
 */
import { uiText } from '../../shared/ui_locale.js';
import {
    button,
    card,
    cardTitle,
    el,
    hint,
    muted,
    statusLine,
    stopButton,
    taskControlTransition,
} from '../components/common.js';
import { renderInteractionCard } from '../components/interactions.js';
import type { AgentTaskView, TaskOutcome } from '../model/contracts.js';
import { isActiveActivity, isTerminalStatus, phaseLabel } from '../model/projection.js';
import {
    isWorkbenchRunTerminal,
    type WorkbenchAutomationRun,
    type WorkbenchRunStatus,
    type WorkbenchRunProgramNode,
} from '../model/workbenchDocuments.js';
import type { DocumentContext } from './context.js';

const isValidAutomationName = (value: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.trim());

const OUTCOME_META: Record<TaskOutcome, { glyph: string; label: string; tone: string }> = {
    completed: { glyph: '✓', label: 'Completed', tone: 'success' },
    failed: { glyph: '✗', label: 'Failed', tone: 'error' },
    cancelled: { glyph: '⊘', label: 'Stopped', tone: 'muted' },
    interrupted: { glyph: '⏸', label: 'Interrupted', tone: 'info' },
};

const renderStatus = (ctx: DocumentContext, task: AgentTaskView): HTMLElement => {
    const transition = taskControlTransition(ctx);
    if (transition === 'pausing') {
        return statusLine('Ⅱ', 'Pausing at the next safe point…', 'info', true);
    }
    if (transition === 'resuming') {
        return statusLine('●', 'Resuming…', 'info', true);
    }
    if (transition === 'stopping') {
        return statusLine('⊘', 'Stopping…', 'muted', false);
    }
    if (task.status === 'running') {
        return statusLine('●', 'Running', 'running', true);
    }
    if (task.status === 'waiting_for_user') {
        return statusLine('●', 'Waiting for you', 'waiting', true);
    }
    if (task.status === 'paused') {
        return statusLine('Ⅱ', 'Paused', 'info', false);
    }
    if (isTerminalStatus(task.status)) {
        const meta = OUTCOME_META[task.status];
        return statusLine(meta.glyph, meta.label, meta.tone);
    }
    return statusLine('●', 'Preparing…', 'info', true);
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

const renderTerminal = (ctx: DocumentContext, task: AgentTaskView, outcome: TaskOutcome): HTMLElement => {
    const result = task.result;
    const section = el('div', 'rpa-run-terminal');
    section.dataset.rpaProductBlock = 'run-outcome';
    if (outcome === 'completed') {
        section.append(
            result?.output
                ? muted(uiText(`Output: ${result.output}`))
                : muted(uiText('The run finished successfully.')),
        );
    } else if (outcome === 'failed') {
        const message = task.error?.code === 'ERR_AGENT_MODEL_REQUEST_FAILED'
            ? 'The model service could not complete this request. Check Model settings or service availability, then try again.'
            : task.error?.message ?? result?.errorMessage ?? 'The run failed.';
        section.append(muted(uiText(message)), hint(uiText('See Developer mode for the full report.')));
    } else if (outcome === 'cancelled') {
        section.append(muted(uiText('This run was stopped.')));
    } else {
        section.append(muted(uiText('The agent service restarted. This run is not resumable.')));
    }
    const reportCopy = result?.reportAvailable ? ' · Report available' : '';
    section.append(muted(uiText(`Effects applied: ${String(result?.effectsCount ?? 0)}${reportCopy}`)));
    if (result?.recoverySummary) {
        section.append(muted(uiText(`Recovery: ${result.recoverySummary}`)));
    }
    return section;
};

const renderSaveAutomation = (ctx: DocumentContext, task: AgentTaskView): HTMLElement | null => {
    if (task.status !== 'completed' || task.result?.saveEligible !== true) {
        return null;
    }
    const wrap = el('div', 'rpa-run-save');
    const saveState = ctx.view.automationSave;
    if (saveState?.status === 'saved') {
        wrap.append(statusLine('✓', `Saved as ${saveState.name}`, 'success'));
        const row = el('div', 'rpa-row');
        row.append(
            button('Open in Workbench', () => { ctx.actions.openAutomation(saveState.name); }, 'ghost', {
                dataAction: 'open-saved-automation',
            }),
            button('Run it', () => { ctx.actions.runAutomation(saveState.name); }, 'primary', {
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
    if (saveState?.status === 'conflict' || saveState?.status === 'failed') {
        wrap.append(muted(saveState.message ?? uiText('Saving failed.')));
    } else if (saveState?.status === 'saving') {
        wrap.append(muted(uiText('Saving…')));
    }
    const validation = muted(uiText('Use letters, numbers, dots, underscores, or hyphens; spaces are not allowed.'));
    validation.hidden = isValidAutomationName(ctx.ui.automationName);
    const row = el('div', 'rpa-row');
    const saveButton = button('Save', () => { ctx.commands.saveAutomation(ctx.ui.automationName); }, 'primary', {
        disabled: ctx.view.connection !== 'connected'
            || saveState?.status === 'saving'
            || !isValidAutomationName(ctx.ui.automationName),
        dataAction: 'confirm-save-automation',
    });
    input.disabled = saveState?.status === 'saving';
    input.addEventListener('input', () => {
        const valid = isValidAutomationName(input.value);
        saveButton.disabled = ctx.view.connection !== 'connected' || saveState?.status === 'saving' || !valid;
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
 * Render a run document. `readOnly` history runs keep structure and evidence
 * but expose no live controls; closing a Run tab never stops the runtime
 * (spec §15.5) and is handled by the document model, not here.
 */
export const renderRunDocument = (root: HTMLElement, ctx: DocumentContext, task: AgentTaskView, readOnly: boolean): void => {
    root.dataset.rpaProductDocument = 'run';
    const header = card([cardTitle(task.title), renderStatus(ctx, task)]);
    header.dataset.rpaProductBlock = 'run-header';
    root.append(header);

    if (task.phase && !isTerminalStatus(task.status)) {
        const stage = el('div', 'rpa-run-stage');
        stage.dataset.rpaProductBlock = 'run-stage';
        stage.append(muted(uiText(`Current stage: ${phaseLabel(task.phase)}`)));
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
        root.append(renderTerminal(ctx, task, task.status));
        const save = renderSaveAutomation(ctx, task);
        if (save) {
            root.append(save);
        }
        const row = el('div', 'rpa-row');
        row.append(
            button('Retry', () => { ctx.commands.retryTask(task.taskId); }, 'primary', {
                disabled: ctx.view.connection !== 'connected' || isActiveActivity(ctx.view),
                dataAction: 'retry-task',
            }),
        );
        root.append(row);
        return;
    }

    if (!readOnly) {
        root.append(renderControls(ctx, task));
    }
};

const SERVICE_STATUS_META: Record<WorkbenchRunStatus, { glyph: string; label: string; tone: string; pulse: boolean }> = {
    queued: { glyph: '●', label: 'Queued', tone: 'info', pulse: true },
    running: { glyph: '●', label: 'Running', tone: 'running', pulse: true },
    paused: { glyph: 'Ⅱ', label: 'Paused', tone: 'info', pulse: false },
    waiting_for_user: { glyph: '●', label: 'Waiting for you', tone: 'waiting', pulse: true },
    stopping: { glyph: '⊘', label: 'Stopping…', tone: 'muted', pulse: false },
    completed: { glyph: '✓', label: 'Completed', tone: 'success', pulse: false },
    failed: { glyph: '✗', label: 'Failed', tone: 'error', pulse: false },
    stopped: { glyph: '⊘', label: 'Stopped', tone: 'muted', pulse: false },
};

const renderServiceRunControls = (ctx: DocumentContext, run: WorkbenchAutomationRun): HTMLElement | null => {
    const capabilities = run.controls;
    if (!capabilities || isWorkbenchRunTerminal(run.status)) {
        return null;
    }
    const actions = el('div', 'rpa-row');
    const disconnected = ctx.view.connection !== 'connected';
    if (run.status === 'running' && capabilities.pause.supported) {
        actions.append(button('Pause', () => { ctx.actions.pauseRun(run.runId); }, 'ghost', {
            disabled: disconnected,
            dataAction: 'pause-run',
        }));
    }
    if (run.status === 'paused' && capabilities.resume.supported) {
        actions.append(button('Resume', () => { ctx.actions.resumeRun(run.runId); }, 'primary', {
            disabled: disconnected,
            dataAction: 'resume-run',
        }));
    }
    if (capabilities.stop.supported) {
        actions.append(button('Stop', () => { ctx.actions.stopRun(run.runId); }, 'danger', {
            disabled: disconnected,
            dataAction: 'stop-run',
            ariaLabel: 'Stop this run',
        }));
    }
    return actions.childElementCount > 0 ? actions : null;
};

const RUN_NODE_META: Record<WorkbenchRunProgramNode['lifecycle'], {glyph: string; tone: string}> = {
    pending: {glyph: '○', tone: 'muted'},
    running: {glyph: '●', tone: 'running'},
    completed: {glyph: '✓', tone: 'success'},
    failed: {glyph: '×', tone: 'error'},
    skipped: {glyph: '–', tone: 'muted'},
};

const renderRunProgramTree = (run: WorkbenchAutomationRun): HTMLElement | null => {
    const program = run.program;
    if (!program || program.nodes.length === 0) {return null;}
    const section = el('div', 'rpa-run-program');
    section.dataset.rpaProductBlock = 'run-program';
    section.append(cardTitle('Program'));
    const byId = new Map(program.nodes.map((node) => [node.id, node] as const));
    const currentId = run.currentNode?.id;
    const roots = program.nodes.filter((node) => node.parentId === undefined || !byId.has(node.parentId));

    const renderNode = (node: WorkbenchRunProgramNode, depth: number): HTMLElement => {
        const meta = RUN_NODE_META[node.lifecycle];
        const row = el('div', `rpa-run-program-node rpa-run-program-node--${node.lifecycle}`);
        row.dataset.rpaProductLifecycle = node.lifecycle;
        if (node.id === currentId) {
            row.classList.add('rpa-run-program-node--current');
            row.setAttribute('aria-current', 'step');
        }
        row.style.setProperty('--rpa-run-depth', String(depth));
        row.append(
            el('span', `rpa-run-program-glyph rpa-status-${meta.tone}`, [meta.glyph]),
            el('span', 'rpa-run-program-label', [uiText(node.label)]),
        );
        if (node.source) {
            row.append(el('span', 'rpa-run-program-source', [uiText(`Line ${String(node.source.line)}`)]));
        }
        const wrap = el('div', 'rpa-run-program-branch', [row]);
        for (const childId of node.children) {
            const child = byId.get(childId);
            if (child) {wrap.append(renderNode(child, depth + 1));}
        }
        return wrap;
    };

    for (const rootNode of roots) {section.append(renderNode(rootNode, 0));}
    return section;
};

const renderServiceRunTerminal = (ctx: DocumentContext, run: WorkbenchAutomationRun): HTMLElement => {
    const section = el('div', 'rpa-run-terminal');
    section.dataset.rpaProductBlock = 'run-outcome';
    if (run.status === 'completed') {
        section.append(
            run.output !== undefined && run.output.length > 0
                ? muted(uiText(`Output: ${run.output}`))
                : muted(uiText('The run finished successfully.')),
        );
    } else if (run.status === 'failed') {
        section.append(muted(uiText(run.failure?.message ?? 'The run failed.')));
    } else {
        section.append(muted(uiText('This run was stopped.')));
    }
    if (run.status === 'failed' && run.automation.name !== undefined) {
        // Retry starts a NEW run from the pinned revision — never retryTask.
        const row = el('div', 'rpa-row');
        row.append(
            button('Retry', () => { ctx.actions.retryRun(run.runId); }, 'primary', {
                disabled: ctx.view.connection !== 'connected',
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
/** The real automation identity on a service run; rendered only when defined
 *  and program documents can actually open a Script. */
const renderOpenInScript = (ctx: DocumentContext, run: WorkbenchAutomationRun): HTMLElement | null => {
    const name = run.automation.name;
    if (name === undefined || !ctx.programDocuments.available) {
        return null;
    }
    const row = el('div', 'rpa-row');
    row.append(
        button('Open in Script', () => { ctx.actions.openAutomation(name); }, 'ghost', {
            dataAction: 'open-in-script',
        }),
    );
    return row;
};

export const renderServiceRunDocument = (
    root: HTMLElement,
    ctx: DocumentContext,
    run: WorkbenchAutomationRun,
    title: string,
): void => {
    root.dataset.rpaProductDocument = 'run';
    const meta = SERVICE_STATUS_META[run.status];
    const header = card([cardTitle(title), statusLine(meta.glyph, meta.label, meta.tone, meta.pulse)]);
    header.dataset.rpaProductBlock = 'run-header';
    root.append(header);

    // Real revision identity from the backend contract; never fabricated.
    root.append(muted(uiText(`Revision: ${run.automation.revision}`)));

    const openScript = renderOpenInScript(ctx, run);
    if (openScript) {
        root.append(openScript);
    }

    const programTree = renderRunProgramTree(run);
    if (programTree) {root.append(programTree);}

    if (run.location !== undefined && !isWorkbenchRunTerminal(run.status)) {
        const stage = el('div', 'rpa-run-stage');
        stage.dataset.rpaProductBlock = 'run-stage';
        stage.append(muted(uiText(`Current location: ${run.location}`)));
        root.append(stage);
    }

    if (run.progress) {
        const progress = run.progress.total !== undefined
            ? `Progress: ${String(run.progress.completed)} of ${String(run.progress.total)}`
            : `Steps completed: ${String(run.progress.completed)}`;
        root.append(muted(uiText(progress)));
    }

    if (run.action && !isWorkbenchRunTerminal(run.status)) {
        const text = [run.action.verb, run.action.entity]
            .filter((part): part is string => typeof part === 'string' && part.length > 0)
            .join(' ');
        root.append(muted(uiText(`Action: ${text}`)));
    }

    if (isWorkbenchRunTerminal(run.status)) {
        root.append(renderServiceRunTerminal(ctx, run));
        return;
    }

    const controls = renderServiceRunControls(ctx, run);
    if (controls) {
        root.append(controls);
    }
};
