/**
 * Terminal Result and History surfaces (spec §9). Result renders the four
 * terminal outcomes with truthful copy; History lists terminal tasks with the
 * active task pinned, newest first. Raw reports stay in Developer Mode.
 */
import type { AgentTaskView, TaskHistoryEntry, TaskOutcome } from '../model/contracts.js';
import { isActiveActivity, isTerminalStatus, relativeTimeLabel } from '../model/projection.js';
import {uiText} from '../../shared/ui_locale.js';
import {
    button,
    card,
    cardTitle,
    el,
    emptyState,
    hint,
    muted,
    sectionTitle,
    statusLine,
    type SurfaceContext,
} from '../components/common.js';

const OUTCOME_META: Record<TaskOutcome, { glyph: string; label: string; tone: string }> = {
    completed: { glyph: '✓', label: 'Task completed', tone: 'success' },
    failed: { glyph: '✗', label: 'Task failed', tone: 'error' },
    cancelled: { glyph: '⊘', label: 'Task stopped', tone: 'muted' },
    interrupted: { glyph: '⏸', label: 'Task interrupted', tone: 'info' },
};

const failedTaskCopy = (task: AgentTaskView): string => {
    if (task.error?.code === 'ERR_AGENT_MODEL_REQUEST_FAILED') {
        return uiText('The model service could not complete this request. Check Model settings or service availability, then try again.');
    }
    return task.error?.message ?? task.result?.errorMessage ?? uiText('The task failed.');
};

const primaryCopy = (task: AgentTaskView, outcome: TaskOutcome): Node => {
    if (outcome === 'completed') {
        return task.result?.output ? muted(uiText(`Output: ${task.result.output}`)) : muted(uiText('The task finished successfully.'));
    }
    if (outcome === 'failed') {
        const wrapper = el('div', undefined, [muted(failedTaskCopy(task))]);
        wrapper.append(hint(uiText('See Developer mode for the full report.')));
        return wrapper;
    }
    if (outcome === 'cancelled') {
        return muted(uiText('You stopped this task.'));
    }
    return muted(uiText('The agent service restarted. This task is not resumable.'));
};

const retryButton = (
    ctx: SurfaceContext,
    taskId: string,
    tone: 'primary' | 'ghost' = 'primary',
): HTMLButtonElement =>
    button('Retry', () => {ctx.commands.retryTask(taskId);}, tone, {
        disabled: ctx.view.connection !== 'connected' || isActiveActivity(ctx.view),
        dataAction: 'retry-task',
    });

const isValidAutomationName = (value: string): boolean =>
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.trim());

/** Spec §9.1: terminal result view for the current task. */
export const renderResultView = (root: HTMLElement, ctx: SurfaceContext, task: AgentTaskView): void => {
    const outcome = isTerminalStatus(task.status) ? task.status : undefined;
    if (!outcome) {
        return;
    }
    const meta = OUTCOME_META[outcome];
    const header = card([statusLine(meta.glyph, meta.label, meta.tone), cardTitle(task.title)]);
    header.dataset.rpaProductBlock = 'result';
    root.append(header);

    const body = card([primaryCopy(task, outcome)]);
    const result = task.result;
    const reportCopy = result?.reportAvailable ? ' · Report available' : '';
    body.append(muted(uiText(`Effects applied: ${String(result?.effectsCount ?? 0)}${reportCopy}`)));
    const row = el('div', 'rpa-row');
    if (outcome === 'failed' || outcome === 'cancelled' || outcome === 'interrupted') {
        const modelFailure = task.error?.code === 'ERR_AGENT_MODEL_REQUEST_FAILED';
        if (modelFailure) {
            row.append(button('Model settings', () => {ctx.commands.openModelSettings();}, 'primary', {
                dataAction: 'model-settings',
            }));
        }
        row.append(retryButton(ctx, task.taskId, modelFailure ? 'ghost' : 'primary'));
        row.append(button('New Task', () => { ctx.commands.newTask(); }, 'ghost', { dataAction: 'new-task' }));
    } else {
        row.append(button('New Task', () => { ctx.commands.newTask(); }, 'primary', { dataAction: 'new-task' }));
    }
    if (outcome === 'completed' && result?.saveEligible) {
        if (!ctx.ui.automationSaveOpen && ctx.view.automationSave?.status !== 'saved') {
            row.append(
                button('Save Automation', () => {
                    ctx.ui.automationSaveOpen = true;
                    ctx.ui.automationName = task.title;
                    ctx.rerender();
                }, 'ghost', {
                    disabled: ctx.view.connection !== 'connected',
                    dataAction: 'save-automation',
                }),
            );
        }
    }
    body.append(row);

    if (outcome === 'completed' && result?.saveEligible && ctx.ui.automationSaveOpen) {
        const saveCard = el('div', 'rpa-block');
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'rpa-input';
        input.maxLength = 80;
        input.value = ctx.ui.automationName;
        input.placeholder = uiText('Automation name');
        input.dataset.rpaProductField = 'automation-name';
        input.addEventListener('input', () => {ctx.ui.automationName = input.value;});
        const saveState = ctx.view.automationSave;
        if (saveState?.status === 'saved') {
            saveCard.append(statusLine('✓', uiText(`Saved as ${saveState.name}`), 'success'));
            const savedActions = el('div', 'rpa-row');
            savedActions.append(
                button('Open in Library', () => {ctx.commands.navigate('library');}, 'ghost', {
                    dataAction: 'open-saved-automation',
                }),
                button('Run it', () => {
                    ctx.commands.runAutomation(saveState.name);
                    ctx.commands.navigate('library');
                }, 'primary', {
                    disabled: ctx.view.connection !== 'connected' || isActiveActivity(ctx.view),
                    dataAction: 'run-saved-automation',
                }),
            );
            saveCard.append(savedActions);
        } else {
            saveCard.append(input);
            if (saveState?.status === 'conflict' || saveState?.status === 'failed') {
                saveCard.append(muted(saveState.message ?? uiText('Saving failed.')));
            } else if (saveState?.status === 'saving') {
                saveCard.append(muted(uiText('Saving…')));
            }
            const saveRow = el('div', 'rpa-row');
            const validation = muted(uiText('Use letters, numbers, dots, underscores, or hyphens; spaces are not allowed.'));
            validation.hidden = isValidAutomationName(ctx.ui.automationName);
            const saveButton = button('Save', () => {ctx.commands.saveAutomation(ctx.ui.automationName);}, 'primary', {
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
            saveCard.append(validation);
            saveRow.append(
                saveButton,
                button('Cancel', () => {
                    ctx.ui.automationSaveOpen = false;
                    ctx.rerender();
                }, 'ghost', {dataAction: 'cancel-save-automation'}),
            );
            saveCard.append(saveRow);
        }
        body.append(saveCard);
    }
    root.append(body);
};

const renderHistoryEntry = (ctx: SurfaceContext, entry: TaskHistoryEntry): HTMLElement => {
    const meta = OUTCOME_META[entry.outcome];
    const entryCard = card([
        statusLine(meta.glyph, meta.label, meta.tone),
        el('div', 'rpa-library-name', [entry.title]),
        muted(uiText(relativeTimeLabel(entry.endedAt, ctx.now()))),
    ]);
    entryCard.dataset.rpaProductHistoryEntry = 'true';
    entryCard.classList.add('rpa-history-card');
    entryCard.append(
        button('Open', () => {ctx.commands.openHistoryTask(entry.taskId);}, 'ghost', {
            dataAction: 'open-history-task',
        }),
    );
    return entryCard;
};

const renderHistoryDetail = (root: HTMLElement, ctx: SurfaceContext, task: AgentTaskView): void => {
    const outcome = isTerminalStatus(task.status) ? task.status : undefined;
    if (!outcome) {return;}
    const meta = OUTCOME_META[outcome];
    root.append(sectionTitle('History'));
    root.append(
        button('← History', () => {ctx.commands.closeHistoryTask();}, 'ghost', {dataAction: 'close-history-task'}),
    );
    const detail = card([
        statusLine(meta.glyph, meta.label, meta.tone),
        cardTitle(task.title),
        primaryCopy(task, outcome),
        muted(uiText(`Effects applied: ${String(task.result?.effectsCount ?? 0)}${task.reportAvailable ? ' · Report available' : ''}`)),
    ]);
    const row = el('div', 'rpa-row');
    row.append(retryButton(ctx, task.taskId));
    row.append(button('New Task', () => {ctx.commands.newTask();}, 'ghost', {dataAction: 'new-task'}));
    detail.append(row);
    root.append(detail);
};

/** Spec §9.2: active task pinned on top, terminal tasks newest first. */
export const renderHistorySurface = (root: HTMLElement, ctx: SurfaceContext): void => {
    if (ctx.view.historyDetail) {
        renderHistoryDetail(root, ctx, ctx.view.historyDetail);
        return;
    }
    const active = ctx.view.activeTask;
    if (active && !isTerminalStatus(active.status)) {
        const activeLabel = ctx.view.taskControl === 'pausing'
            ? 'Pausing…'
            : ctx.view.taskControl === 'resuming'
                ? 'Resuming…'
                : ctx.view.taskControl === 'stopping'
                    ? 'Stopping…'
                    : active.status === 'paused'
                        ? 'Paused'
                        : active.status === 'waiting_for_user'
                            ? 'Waiting for you'
                            : 'Running';
        const pinned = card([
            muted(uiText('Active (pinned)')),
            el('div', 'rpa-row', [
                el('div', 'rpa-library-name', [active.title]),
                statusLine('●', activeLabel, active.status === 'waiting_for_user' ? 'warning' : 'running', active.status === 'running'),
            ]),
        ]);
        pinned.append(
            button('Open Task', () => {ctx.commands.navigate('task');}, 'ghost', {dataAction: 'open-active-task'}),
        );
        pinned.dataset.rpaProductHistoryPinned = 'true';
        root.append(pinned);
    }

    const terminal = [...ctx.view.history].sort((a, b) => b.endedAt - a.endedAt);
    if (terminal.length === 0) {
        const empty = card([emptyState('No completed tasks yet.')]);
        empty.append(
            button('New Task', () => { ctx.commands.newTask(); }, 'primary', { dataAction: 'new-task' }),
        );
        root.append(empty);
        return;
    }
    for (const entry of terminal) {
        root.append(renderHistoryEntry(ctx, entry));
    }
};