/**
 * Terminal Result and History surfaces (spec §9). Result renders the four
 * terminal outcomes with truthful copy; History lists terminal tasks with the
 * active task pinned, newest first. Raw reports stay in Developer Mode.
 */
import type { AgentTaskView, TaskHistoryEntry, TaskOutcome } from '../model/contracts.js';
import { isTerminalStatus, relativeTimeLabel } from '../model/projection.js';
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
    completed: { glyph: '✓', label: '任务完成 · Task completed', tone: 'success' },
    failed: { glyph: '✗', label: '任务失败 · Task failed', tone: 'error' },
    cancelled: { glyph: '⊘', label: '任务已停止 · Task stopped', tone: 'muted' },
    interrupted: { glyph: '⏸', label: '任务中断 · Task interrupted', tone: 'info' },
};

const failedTaskCopy = (task: AgentTaskView): string => {
    switch (task.error?.code) {
        case 'ERR_AGENT_MODEL_REQUEST_FAILED': return '模型服务未能完成请求。请在 AI 模型设置中测试连接。';
        case 'ERR_AGENT_WORLD_CONFLICT': return '执行前发现网页内容或目标页面已经变化，系统停止了这一步。请先核对网页上的当前内容，再决定是否重试。';
        case 'ERR_TAB_NOT_FOUND':
        case 'ERR_PAGE_BINDING_TIMEOUT': return '无法连接到任务使用的标签页。请确认网页仍然打开，再运行任务。';
        case 'ERR_TIMEOUT': return '等待网页控件超时。请切回任务网页，确认目标控件已加载、可见且可操作。';
        default: return task.error?.message ?? '任务结束时没有返回可显示的失败原因。';
    }
};

const actionLabels: Record<string, string> = {
    'browser.fill': '填写字段', 'browser.select_option': '选择选项', 'browser.click': '点击页面控件',
    'browser.type': '输入文字', 'browser.press_key': '按键', 'browser.goto': '打开页面',
};

const primaryCopy = (task: AgentTaskView, outcome: TaskOutcome): Node => {
    if (outcome === 'completed') {
        if (!task.result?.effectsCount) {
            return muted(task.result?.output ? `模型回复：${task.result.output}` : '本次没有可显示的网页操作结果。');
        }
        return task.result?.output ? muted(`结果：${task.result.output}`) : muted('任务已完成。请检查网页中的变化，并核对下方结果。');
    }
    if (outcome === 'failed') {
        const wrapper = el('div', undefined, [muted(failedTaskCopy(task))]);
        if (task.error?.step) {
            const {name, index} = task.error.step;
            wrapper.append(muted(`停在第 ${String(index)} 个网页操作 · ${actionLabels[name] ?? name}`));
        }
        if (task.error?.code) {wrapper.append(hint(`错误代码 ${task.error.code}`));}
        if (task.reportAvailable) {wrapper.append(hint('开发者模式中可查看完整执行报告。'));}
        return wrapper;
    }
    if (outcome === 'cancelled') {
        return muted('You stopped this task.');
    }
    return muted('The agent service restarted. This task is not resumable.');
};

/** Spec §9.1: terminal result view for the current task. */
export const renderResultView = (root: HTMLElement, ctx: SurfaceContext, task: AgentTaskView): void => {
    const outcome = isTerminalStatus(task.status) ? task.status : undefined;
    if (!outcome) {
        return;
    }
    const meta = outcome === 'completed' && !task.result?.effectsCount
        ? {glyph: '●', label: task.result?.effectsCount === 0 ? '任务结束 · 未执行网页操作' : '任务结束 · 无网页操作记录', tone: 'info'}
        : OUTCOME_META[outcome];
    const header = card([statusLine(meta.glyph, meta.label, meta.tone), cardTitle(task.title)]);
    header.dataset.rpaProductBlock = 'result';
    root.append(header);

    const body = card([primaryCopy(task, outcome)]);
    const result = task.result;
    if (outcome === 'completed' && result?.effectsCount) {body.append(muted(`已执行 ${String(result.effectsCount)} 次网页操作`));}
    const row = el('div', 'rpa-row');
    row.append(button('开始新任务', () => { ctx.commands.newTask(); }, 'primary', { dataAction: 'new-task' }));
    if (outcome === 'completed' && result?.saveEligible) {
        if (!ctx.ui.automationSaveOpen && ctx.view.automationSave?.status !== 'saved') {
            row.append(
                button('保存为进阶自动化', () => {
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
        input.placeholder = 'Automation name';
        input.dataset.rpaProductField = 'automation-name';
        input.addEventListener('input', () => {ctx.ui.automationName = input.value;});
        const saveState = ctx.view.automationSave;
        if (saveState?.status === 'saved') {
            saveCard.append(statusLine('✓', `Saved as ${saveState.name}`, 'success'));
        } else {
            saveCard.append(input);
            if (saveState?.status === 'conflict' || saveState?.status === 'failed') {
                saveCard.append(muted(saveState.message ?? 'Saving failed.'));
            } else if (saveState?.status === 'saving') {
                saveCard.append(muted('Saving…'));
            }
            const saveRow = el('div', 'rpa-row');
            saveRow.append(
                button('Save', () => {ctx.commands.saveAutomation(ctx.ui.automationName);}, 'primary', {
                    disabled: ctx.view.connection !== 'connected' || saveState?.status === 'saving',
                    dataAction: 'confirm-save-automation',
                }),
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
        muted(relativeTimeLabel(entry.endedAt, ctx.now())),
    ]);
    entryCard.dataset.rpaProductHistoryEntry = 'true';
    entryCard.classList.add('rpa-history-card');
    return entryCard;
};

/** Spec §9.2: active task pinned on top, terminal tasks newest first. */
export const renderHistorySurface = (root: HTMLElement, ctx: SurfaceContext): void => {
    root.append(sectionTitle('History'));

    const active = ctx.view.activeTask;
    if (active && !isTerminalStatus(active.status)) {
        const pinned = card([
            muted('Active (pinned)'),
            el('div', 'rpa-row', [
                el('div', 'rpa-library-name', [active.title]),
                statusLine('●', 'Running', 'running', true),
            ]),
        ]);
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
