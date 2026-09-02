/**
 * Workbench document tabs. This is persistent IDE chrome, so it stays compact:
 * symbol + short identity for documents, symbols only for high-frequency
 * chrome actions. Low-frequency detail belongs in Quick Open / Settings.
 */
import { uiText } from '../../shared/ui_locale.js';
import type { WorkbenchDocument, WorkbenchDocumentsState } from '../model/documents.js';
import { el, productIcon, type ProductIconName } from './common.js';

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
    runAttention: (id: string) => boolean;
    menuOpen: boolean;
    developerEnabled: boolean;
    actions: TabBarActions;
};

const tabLabel = (document: WorkbenchDocument): string => {
    switch (document.kind) {
        case 'script': return uiText('Script');
        case 'chat': return uiText('Chat');
        case 'run': return document.title.replace(/^Run:\s*/u, '');
        case 'resource': return document.title;
    }
};

const tabIcon = (document: WorkbenchDocument): ProductIconName => {
    switch (document.kind) {
        case 'script': return 'script';
        case 'chat': return 'chat';
        case 'run': return 'run';
        case 'resource': return document.resourceKind === 'page_knowledge' ? 'page' : 'procedure';
    }
};

const renderTab = (ctx: TabBarContext, document: WorkbenchDocument): HTMLElement => {
    const active = ctx.documents.activeId === document.id;
    const tab = el('div', `rpa-tab${active ? ' rpa-tab--active' : ''}`);
    tab.dataset.rpaProductTab = document.id;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
    tab.setAttribute('tabindex', active ? '0' : '-1');
    tab.setAttribute('aria-label', tabLabel(document));
    tab.append(productIcon(tabIcon(document)), el('span', 'rpa-tab-label', [tabLabel(document)]));

    const hasDirty = (document.kind === 'script' && document.dirty)
        || (document.kind === 'resource' && document.dirty === true);
    if (document.kind === 'run' && ctx.runAttention(document.id)) {
        const dot = el('span', 'rpa-tab-run-dot');
        dot.setAttribute('aria-label', uiText('Running'));
        tab.append(dot);
    }

    if (document.kind === 'run' || document.kind === 'resource') {
        const pin = window.document.createElement('button');
        pin.type = 'button';
        pin.className = `rpa-tab-pin${document.pinned ? ' rpa-tab-pin--active' : ''}`;
        pin.append(productIcon('pin'));
        pin.dataset.rpaProductTabPin = document.id;
        pin.setAttribute('aria-label', uiText(document.pinned ? 'Unpin tab' : 'Pin tab'));
        pin.setAttribute('aria-pressed', document.pinned ? 'true' : 'false');
        pin.addEventListener('click', (event) => {
            event.stopPropagation();
            ctx.actions.togglePin(document.id);
        });
        tab.append(pin);
    }

    if (hasDirty || !document.pinned) {
        const end = el('span', 'rpa-tab-end');
        if (hasDirty) {
            const dirty = el('span', 'rpa-tab-dirty');
            dirty.setAttribute('aria-label', uiText('Unsaved changes'));
            end.append(dirty);
        }
        if (!document.pinned) {
            const close = window.document.createElement('button');
            close.type = 'button';
            close.className = 'rpa-tab-close';
            close.append(productIcon('close'));
            close.dataset.rpaProductTabClose = document.id;
            close.setAttribute('aria-label', uiText(`Close ${tabLabel(document)}`));
            close.addEventListener('click', (event) => {
                event.stopPropagation();
                ctx.actions.close(document.id);
            });
            end.append(close);
        }
        tab.append(end);
    }

    tab.addEventListener('click', () => { ctx.actions.activate(document.id); });
    tab.addEventListener('auxclick', (event: MouseEvent) => {
        if (event.button === 1 && !document.pinned) {
            event.preventDefault();
            ctx.actions.close(document.id);
        }
    });
    tab.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            ctx.actions.activate(document.id);
        }
    });
    return tab;
};

const chromeButton = (
    iconName: ProductIconName,
    ariaLabel: string,
    dataAction: string,
    onClick: () => void,
): HTMLButtonElement => {
    const node = window.document.createElement('button');
    node.type = 'button';
    node.className = 'rpa-symbol-button rpa-chrome-action';
    node.append(productIcon(iconName));
    node.dataset.rpaProductAction = dataAction;
    node.setAttribute('aria-label', uiText(ariaLabel));
    node.setAttribute('title', uiText(ariaLabel));
    node.addEventListener('click', onClick);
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
        chromeButton('search', 'Quick Open', 'open-palette', () => { ctx.actions.openPalette(); }),
        chromeButton('settings', 'Workbench settings', 'workbench-menu', () => { ctx.actions.toggleMenu(); }),
        chromeButton('collapse', 'Collapse sidebar', 'collapse-panel', () => { ctx.actions.collapse(); }),
    );
    bar.append(chrome);
    root.append(bar);
};
