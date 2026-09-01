/**
 * Open Resource palette (AgentProductUI §3.2, §19.2): the `+` overlay that
 * replaces the Library page. It lists the workspace resources projected by the
 * backend (automations, procedures, recoveries, demonstrations, page
 * knowledge) plus recent runs, and opens each as a document tab. It also hosts
 * the resource-authoring entry points (Teach / Annotate, spec §9.4) — they are
 * operations that produce resources, not top-level modes.
 */
import { uiText } from '../../shared/ui_locale.js';
import type { WorkspaceProductView } from '../model/contracts.js';
import type { ResourceKind } from '../model/documents.js';
import { isActiveActivity, relativeTimeLabel } from '../model/projection.js';
import { button, el, emptyState, muted, type UiState } from './common.js';

export type PaletteActions = {
    openAutomation(name: string): void;
    openResource(kind: ResourceKind, name: string): void;
    openRecentRun(taskId: string): void;
    openTeach(): void;
    openAnnotate(): void;
    /** Create an unsaved Script draft (only when program documents are wired). */
    newDraft?(): void;
    close(): void;
};

export type PaletteContext = {
    view: WorkspaceProductView;
    ui: UiState;
    actions: PaletteActions;
    rerender: () => void;
    now: () => number;
};

type PaletteItem = {
    key: string;
    title: string;
    meta: string;
    action: () => void;
};

const collectItems = (ctx: PaletteContext): PaletteItem[] => {
    const library = ctx.view.librarySummary;
    const items: PaletteItem[] = [];
    for (const automation of library.automations) {
        items.push({
            key: `automation:${automation.name}`,
            title: automation.name,
            meta: uiText('Automation'),
            action: () => { ctx.actions.openAutomation(automation.name); },
        });
    }
    for (const procedure of library.procedures) {
        items.push({
            key: `procedure:${procedure.name}`,
            title: procedure.name,
            meta: uiText('Procedure'),
            action: () => { ctx.actions.openResource('procedure', procedure.name); },
        });
    }
    for (const recovery of library.recoveries) {
        items.push({
            key: `recovery:${recovery.name}`,
            title: recovery.name,
            meta: uiText('Recovery'),
            action: () => { ctx.actions.openResource('recovery', recovery.name); },
        });
    }
    for (const demonstration of library.demonstrations) {
        items.push({
            key: `demonstration:${demonstration.name}`,
            title: demonstration.name,
            meta: uiText('Demonstration'),
            action: () => { ctx.actions.openResource('demonstration', demonstration.name); },
        });
    }
    for (const knowledge of library.pageKnowledge) {
        items.push({
            key: `page_knowledge:${knowledge.profileName}`,
            title: knowledge.label,
            meta: uiText('Page Knowledge'),
            action: () => { ctx.actions.openResource('page_knowledge', knowledge.profileName); },
        });
    }
    return items;
};

const matches = (item: PaletteItem, filter: string): boolean =>
    filter.length === 0 || item.title.toLowerCase().includes(filter) || item.meta.toLowerCase().includes(filter);

export const renderPalette = (root: HTMLElement, ctx: PaletteContext): void => {
    const overlay = el('div', 'rpa-palette');
    overlay.dataset.rpaProductPalette = 'true';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', uiText('Open a resource or recent run'));

    const filter = window.document.createElement('input');
    filter.type = 'text';
    filter.className = 'rpa-input rpa-palette-filter';
    filter.placeholder = uiText('Type to filter…');
    filter.dataset.rpaProductField = 'palette-filter';
    filter.value = ctx.ui.paletteFilter;
    filter.addEventListener('input', () => {
        ctx.ui.paletteFilter = filter.value;
        ctx.rerender();
    });
    overlay.append(filter);

    const filterValue = ctx.ui.paletteFilter.trim().toLowerCase();
    const items = collectItems(ctx).filter((item) => matches(item, filterValue));
    const list = el('div', 'rpa-palette-list');
    if (ctx.view.libraryUnavailable) {
        list.append(muted(uiText('This workspace service does not expose a Library projection yet; the list below may be incomplete.')));
    }
    if (items.length === 0) {
        list.append(emptyState(ctx.view.libraryUnavailable ? 'No resource projection available.' : 'No resources yet.'));
    }
    for (const item of items) {
        const row = window.document.createElement('button');
        row.type = 'button';
        row.className = 'rpa-palette-item';
        row.dataset.rpaProductPaletteItem = item.key;
        row.append(el('span', 'rpa-palette-item-title', [item.title]), el('span', 'rpa-palette-item-meta', [item.meta]));
        row.addEventListener('click', () => { item.action(); });
        list.append(row);
    }
    const recent = [...ctx.view.history].sort((a, b) => b.endedAt - a.endedAt);
    if (recent.length > 0) {
        list.append(el('div', 'rpa-palette-heading', [uiText('Recent runs')]));
        for (const entry of recent) {
            const row = window.document.createElement('button');
            row.type = 'button';
            row.className = 'rpa-palette-item';
            row.dataset.rpaProductPaletteItem = `run:${entry.taskId}`;
            row.append(
                el('span', 'rpa-palette-item-title', [entry.title]),
                el('span', 'rpa-palette-item-meta', [uiText(`Run · ${relativeTimeLabel(entry.endedAt, ctx.now())}`)]),
            );
            row.addEventListener('click', () => { ctx.actions.openRecentRun(entry.taskId); });
            list.append(row);
        }
    }
    overlay.append(list);

    const busy = isActiveActivity(ctx.view);
    const authoring = el('div', 'rpa-palette-authoring');
    authoring.append(el('div', 'rpa-palette-heading', [uiText('Author resources')]));
    if (ctx.actions.newDraft) {
        authoring.append(
            button('New automation draft', () => { ctx.actions.newDraft?.(); }, 'ghost', {
                disabled: busy || ctx.view.connection !== 'connected',
                dataAction: 'new-draft',
                ariaLabel: 'New automation draft',
            }),
        );
    }
    const teachButton = button('Teach a procedure', () => { ctx.actions.openTeach(); }, 'ghost', {
        disabled: busy || ctx.view.connection !== 'connected',
        dataAction: 'teach',
        ariaLabel: 'Teach a procedure',
    });
    const annotateButton = button('Annotate this page', () => { ctx.actions.openAnnotate(); }, 'ghost', {
        disabled: busy || ctx.view.connection !== 'connected',
        dataAction: 'annotate',
        ariaLabel: 'Annotate this page',
    });
    authoring.append(teachButton, annotateButton);
    if (busy) {
        authoring.append(muted(uiText('The workspace is in use. Authoring is paused.')));
    }
    overlay.append(authoring);
    root.append(overlay);
};
