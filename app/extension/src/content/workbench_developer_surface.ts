import {button, el, muted, sectionTitle} from '@rpa/ex-workbench/ui';
import type {WorkbenchAutomationRun, WorkbenchDeveloperSelection} from '@rpa/ex-workbench/shell';
import type {BackendTaskDiagnostics} from '../shared/product_transport.js';
import type {ProductControllerHandle} from './product_controller.js';

const formatDiagnosticBytes = (bytes: number): string => {
    if (bytes < 1024) {return `${String(bytes)} B`;}
    if (bytes < 1024 * 1024) {return `${(bytes / 1024).toFixed(1)} KiB`;}
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
};

const diagnosticValue = (label: string, value: string): HTMLElement => {
    const item = el('div', 'rpa-dev-metric');
    item.append(el('span', 'rpa-dev-metric-label', [label]), el('span', 'rpa-dev-metric-value', [value]));
    return item;
};

const diagnosticSection = (title: string, values: readonly HTMLElement[]): HTMLElement => {
    const section = el('section', 'rpa-dev-section');
    section.append(el('h3', 'rpa-dev-section-title', [title]), el('div', 'rpa-dev-grid', [...values]));
    return section;
};

const renderTaskDiagnostics = (diagnostics: BackendTaskDiagnostics): HTMLElement => {
    const root = el('div', 'rpa-dev-diagnostics-content');
    root.append(diagnosticSection('Session', [
        diagnosticValue('Session', diagnostics.sessionId),
        diagnosticValue('State', diagnostics.state),
        diagnosticValue('Resumable', diagnostics.resumable ? 'yes' : 'no'),
        diagnosticValue('Report', diagnostics.reportAvailable ? 'ready' : 'pending'),
        diagnosticValue('Provider', diagnostics.run.provider),
        diagnosticValue('Model', diagnostics.run.model),
        diagnosticValue('Mode', diagnostics.run.executionMode),
    ]));
    if (diagnostics.context) {
        root.append(diagnosticSection('Context', [
            diagnosticValue('Last', `${formatDiagnosticBytes(diagnostics.context.lastBytes)} · ${String(diagnostics.context.lastChars)} chars`),
            diagnosticValue('Peak', `${formatDiagnosticBytes(diagnostics.context.peakBytes)} · ${String(diagnostics.context.peakChars)} chars`),
            diagnosticValue('Turns', String(diagnostics.context.turns.length)),
            diagnosticValue('Over budget', String(diagnostics.context.exceededBudgetTurns)),
        ]));
        const turnList = el('div', 'rpa-dev-turns');
        for (const turn of diagnostics.context.turns) {
            turnList.append(el('div', `rpa-dev-turn${turn.exceededBudget ? ' rpa-dev-turn--warning' : ''}`, [
                el('span', 'rpa-dev-turn-index', [`#${String(turn.turn)}`]),
                el('span', 'rpa-dev-turn-size', [`${formatDiagnosticBytes(turn.bytes)} · ${String(turn.chars)} chars`]),
                ...(turn.exceededBudget ? [el('span', 'rpa-dev-turn-warning', ['budget exceeded'])] : []),
            ]));
        }
        root.append(turnList);
    }
    if (diagnostics.modelUsage) {
        const usage = diagnostics.modelUsage;
        root.append(diagnosticSection('Model / cache', [
            diagnosticValue('Requests', String(usage.requests)),
            diagnosticValue('Input', `${String(usage.inputTokens)} tok`),
            diagnosticValue('Output', `${String(usage.outputTokens)} tok`),
            diagnosticValue('Cache read', `${String(usage.cacheReadTokens)} tok`),
            diagnosticValue('Cache write', `${String(usage.cacheWriteTokens)} tok`),
            diagnosticValue('Cache read ratio', `${(usage.promptCacheReadRatio * 100).toFixed(1)}%`),
            diagnosticValue('Total', `${String(usage.totalTokens)} tok`),
            diagnosticValue('Cost', `$${usage.costUsd.toFixed(6)}`),
        ]));
    }
    if (diagnostics.toolMetrics) {
        const metrics = diagnostics.toolMetrics;
        root.append(diagnosticSection('Agent activity', [
            diagnosticValue('Turns', String(metrics.turns)),
            diagnosticValue('Tools', String(metrics.toolCalls)),
            diagnosticValue('Read', String(metrics.readCalls)),
            diagnosticValue('Control', String(metrics.controlCalls)),
            diagnosticValue('Effect', String(metrics.effectCalls)),
            diagnosticValue('Failed tools', String(metrics.failedToolCalls)),
            diagnosticValue('Post-error effects', String(metrics.postErrorEffectCalls)),
            diagnosticValue('Rewind', String(metrics.repair.rewindCalls)),
            diagnosticValue('Rollback', String(metrics.repair.rollbackCalls)),
            diagnosticValue('Patch', String(metrics.repair.patchCalls)),
            diagnosticValue('Recompute', String(metrics.repair.recomputeCalls)),
            diagnosticValue('Refresh', String(metrics.repair.refreshCalls)),
        ]));
    }
    if (!diagnostics.context && !diagnostics.modelUsage && !diagnostics.toolMetrics) {
        root.append(muted('Detailed accounting becomes available when the Agent run report is ready.'));
    }
    return root;
};

const renderFormalRunDiagnostics = (run: WorkbenchAutomationRun): HTMLElement => {
    const root = el('div', 'rpa-dev-diagnostics-content');
    root.append(diagnosticSection('Formal Run', [
        diagnosticValue('Run', run.runId),
        diagnosticValue('Automation', run.automation.name ?? run.automation.id),
        diagnosticValue('Revision', run.automation.revision),
        diagnosticValue('State', run.status),
        diagnosticValue('Started', new Date(run.startedAt).toISOString()),
        ...(run.endedAt === undefined ? [] : [diagnosticValue('Ended', new Date(run.endedAt).toISOString())]),
        ...(run.location === undefined ? [] : [diagnosticValue('Location', run.location)]),
        ...(run.progress === undefined ? [] : [diagnosticValue(
            'Progress',
            run.progress.total === undefined
                ? String(run.progress.completed)
                : `${String(run.progress.completed)} / ${String(run.progress.total)}`,
        )]),
    ]));
    if (run.failure) {
        root.append(diagnosticSection('Failure', [
            diagnosticValue('Code', run.failure.code),
            diagnosticValue('Message', run.failure.message),
        ]));
    }
    root.append(muted('Session, context and cache accounting are not available for Formal Runs on this surface.'));
    return root;
};

export const renderWorkbenchDeveloperSurface = (
    root: HTMLElement,
    controller: ProductControllerHandle,
    selection: WorkbenchDeveloperSelection,
): void => {
    root.dataset.rpaProductDevSurface = 'true';
    root.append(sectionTitle('Developer mode'));
    root.append(muted('Session, model, context and cache diagnostics live here. Raw prompts, attachments, tool args and Program source stay out of this surface.'));
    const view = controller.getView();
    const task = selection.kind === 'service_run' ? undefined : view.activeTask ?? view.historyDetail;
    const override = task?.devOverride;
    if (override?.model || override?.executionMode) {
        const parts: string[] = [];
        if (override.model) {parts.push(`model=${override.model}`);}
        if (override.executionMode) {parts.push(`mode=${override.executionMode}`);}
        root.append(muted(`Dev override active: ${parts.join(' · ')}`));
    }
    const diagnosticsHost = el('div', 'rpa-dev-diagnostics');
    root.append(diagnosticsHost);
    if (selection.kind === 'service_run') {
        diagnosticsHost.append(renderFormalRunDiagnostics(selection.run));
    } else if (!task) {
        diagnosticsHost.append(muted('No active or selected task. Open a Run or History entry to inspect its session diagnostics.'));
    } else if (!controller.taskDiagnostics) {
        diagnosticsHost.append(muted('Session diagnostics are unavailable on this backend.'));
    } else {
        diagnosticsHost.append(muted('Loading session diagnostics…'));
        void controller.taskDiagnostics(task.taskId).then((diagnostics) => {
            if (!diagnosticsHost.isConnected) {return;}
            diagnosticsHost.replaceChildren(renderTaskDiagnostics(diagnostics));
        }).catch(() => {
            if (!diagnosticsHost.isConnected) {return;}
            diagnosticsHost.replaceChildren(muted('Session diagnostics could not be loaded.'));
        });
    }
    const row = document.createElement('div');
    row.className = 'rpa-row';
    row.append(button(
        'Enable legacy debug panel',
        () => {
            void (async () => {
                await chrome.storage.local.set({rpaProductDevMode: true});
                location.reload();
            })();
        },
        'ghost',
        {dataAction: 'enable-legacy-debug'},
    ));
    root.append(row);
};
