/**
 * Document tab bar (AgentProductUI §3): the only Workbench chrome row. Tabs
 * represent open work objects — Script and Chat pinned on the left, on-demand
 * Run and Resource documents after them — not page navigation. The row also
 * carries `+` (open resource / command palette), the low-frequency `⋯` menu
 * and the collapse control; nothing else may live here (spec §2.3).
 */
import { uiText } from '../../shared/ui_locale.js';
import type { WorkbenchDocument, WorkbenchDocumentsState } from '../model/documents.js';
import { el } from './common.js';

export type TabBarActions = {
    activate(id: string): void;
    close(id: string): void;
    togglePin(id: string): void;
    openPalette(): void;
    toggleMenu(): void;
    collapse(): void;
};

export type TabBarContext = {
    documents: WorkbenchDocumentsState;
    /** Low-noise status dot for a live running Run tab (spec §3.1). */
    runAttention: (id: string) => boolean;
    menuOpen: boolean;
    developerEnabled: boolean;
    actions: TabBarActions;
};

const tabLabel = (document: WorkbenchDocument): string => {
    switch (document.kind) {
        case 'script':
            return document.automationName ? `Script: ${document.automationName}` : uiText('Script');
        case 'chat':
            return uiText('Chat');
        case 'run':
            return document.title;
        case 'resource':
            return document.title;
    }
};

const renderTab = (ctx: TabBarContext, document: WorkbenchDocument): HTMLElement => {
    const active = ctx.documents.activeId === document.id;
    const tab = el('div', `rpa-tab${active ? ' rpa-tab--active' : ''}`);
    tab.dataset.rpaProductTab = document.id;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
    tab.setAttribute('tabindex', '0');
    tab.setAttribute('aria-label', tabLabel(document));

    const label = el('span', 'rpa-tab-label', [tabLabel(document)]);
    tab.append(label);

    if (document.kind === 'script' && document.dirty) {
        const dirty = el('span', 'rpa-tab-dirty');
        dirty.setAttribute('aria-label', uiText('Unsaved changes'));
        tab.append(dirty);
    }
    if (document.kind === 'run' && ctx.runAttention(document.id)) {
        const dot = el('span', 'rpa-tab-run-dot');
        dot.setAttribute('aria-label', uiText('Running'));
        tab.append(dot);
    }
    if ((document.kind === 'run' || document.kind === 'resource')) {
        const pin = window.document.createElement('button');
        pin.type = 'button';
        pin.className = `rpa-tab-pin${document.pinned ? ' rpa-tab-pin--active' : ''}`;
        pin.textContent = '⚲';
        pin.dataset.rpaProductTabPin = document.id;
        pin.setAttribute('aria-label', uiText(document.pinned ? 'Unpin tab' : 'Pin tab'));
        pin.setAttribute('aria-pressed', document.pinned ? 'true' : 'false');
        pin.addEventListener('click', (event) => {
            event.stopPropagation();
            ctx.actions.togglePin(document.id);
        });
        tab.append(pin);
    }

    tab.addEventListener('click', () => { ctx.actions.activate(document.id); });
    tab.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            ctx.actions.activate(document.id);
        }
    });

    if (!document.pinned) {
        const close = window.document.createElement('button');
        close.type = 'button';
        close.className = 'rpa-tab-close';
        close.textContent = '×';
        close.dataset.rpaProductTabClose = document.id;
        close.setAttribute('aria-label', uiText(`Close ${tabLabel(document)}`));
        close.addEventListener('click', (event) => {
            event.stopPropagation();
            ctx.actions.close(document.id);
        });
        tab.append(close);
    }
    return tab;
};

const chromeButton = (label: string, ariaLabel: string, dataAction: string, onClick: () => void): HTMLButtonElement => {
    const node = window.document.createElement('button');
    node.type = 'button';
    node.className = 'rpa-btn rpa-btn--ghost rpa-chrome-action';
    node.textContent = uiText(label);
    node.dataset.rpaProductAction = dataAction;
    node.setAttribute('aria-label', uiText(ariaLabel));
    node.setAttribute('title', uiText(ariaLabel));
    node.addEventListener('click', () => { onClick(); });
    return node;
};

export const renderTabBar = (root: HTMLElement, ctx: TabBarContext): void => {
    const bar = el('div', 'rpa-tabs');
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', uiText('Workbench documents'));
    const scroller = el('div', 'rpa-tabs-scroll');
    for (const document of ctx.documents.documents) {
        scroller.append(renderTab(ctx, document));
    }
    bar.append(scroller);
    const chrome = el('div', 'rpa-tabs-chrome');
    chrome.append(
        chromeButton('+', 'Open a resource or recent run', 'open-palette', () => { ctx.actions.openPalette(); }),
        chromeButton('⋯', 'Workbench options', 'workbench-menu', () => { ctx.actions.toggleMenu(); }),
        chromeButton('Collapse', 'Collapse sidebar', 'collapse-panel', () => { ctx.actions.collapse(); }),
    );
    bar.append(chrome);
    root.append(bar);
};
