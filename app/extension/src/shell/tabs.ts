/**
 * Workbench document tabs. This is persistent IDE chrome, so it stays compact:
 * symbol + short identity for documents, symbols only for high-frequency
 * chrome actions. Low-frequency detail belongs in Quick Open / Settings.
 */
import { uiText } from "@rpa/workbench-ui/ui_locale";
import type { WorkbenchDocument, WorkbenchDocumentsState } from './documents.js';
import { el, productIcon, type ProductIconName } from "@rpa/workbench-ui/common";
import {showContextMenu} from "@rpa/workbench-ui/contextMenu";
import {copyText} from "@rpa/workbench-ui/clipboard";

export type TabBarActions = {
    activate(id: string): void;
    close(id: string): void;
    closeOthers(id: string): void;
    togglePin(id: string): void;
    reorder(id: string, targetId: string, placement: 'before' | 'after'): void;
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
        case 'script': return `${uiText('Script')} · ${document.automationName ?? 'Untitled'}`;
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

type TabDragState = {sourceId: string | null};

const renderTab = (ctx: TabBarContext, document: WorkbenchDocument, drag: TabDragState): HTMLElement => {
    const active = ctx.documents.activeId === document.id;
    const tab = el('div', `rpa-tab${active ? ' rpa-tab--active' : ''}`);
    tab.dataset.rpaProductTab = document.id;
    tab.draggable = true;
    tab.addEventListener('dragstart', (event: DragEvent) => {
        drag.sourceId = document.id;
        event.dataTransfer?.setData('text/plain', document.id);
        if (event.dataTransfer) {event.dataTransfer.effectAllowed = 'move';}
        tab.classList.add('rpa-tab--dragging');
    });
    tab.addEventListener('dragover', (event: DragEvent) => {
        if (!drag.sourceId || drag.sourceId === document.id) {return;}
        event.preventDefault();
        const bounds = tab.getBoundingClientRect();
        const placement = bounds.width > 0 && event.clientX > bounds.left + bounds.width / 2 ? 'after' : 'before';
        tab.classList.toggle('rpa-tab--drop-before', placement === 'before');
        tab.classList.toggle('rpa-tab--drop-after', placement === 'after');
    });
    tab.addEventListener('dragleave', () => {
        tab.classList.remove('rpa-tab--drop-before', 'rpa-tab--drop-after');
    });
    tab.addEventListener('drop', (event: DragEvent) => {
        const sourceId = drag.sourceId;
        tab.classList.remove('rpa-tab--drop-before', 'rpa-tab--drop-after');
        if (!sourceId || sourceId === document.id) {return;}
        event.preventDefault();
        const bounds = tab.getBoundingClientRect();
        const placement = bounds.width > 0 && event.clientX > bounds.left + bounds.width / 2 ? 'after' : 'before';
        ctx.actions.reorder(sourceId, document.id, placement);
    });
    tab.addEventListener('dragend', () => {
        drag.sourceId = null;
        tab.classList.remove('rpa-tab--dragging');
    });
    tab.addEventListener('contextmenu', (event: MouseEvent) => {
        const otherClosable = ctx.documents.documents.some((entry) => entry.id !== document.id && !entry.pinned);
        const items = [
            {label: 'Open', action: () => {ctx.actions.activate(document.id);}},
            {label: 'Copy Name', action: () => {void copyText(tabLabel(document));}},
            ...((document.kind === 'run' || document.kind === 'resource')
                ? [{label: document.pinned ? 'Unpin' : 'Pin', action: () => {ctx.actions.togglePin(document.id);}}]
                : []),
            ...(!document.pinned ? [{label: 'Close', action: () => {ctx.actions.close(document.id);}}] : []),
            {label: 'Close Others', action: () => {ctx.actions.closeOthers(document.id);}, disabled: !otherClosable},
        ];
        showContextMenu(tab, event, items);
    });
    const activate = window.document.createElement('button');
    activate.type = 'button';
    activate.className = 'rpa-tab-activate';
    activate.setAttribute('aria-label', uiText(`Open ${tabLabel(document)}`));
    if (active) {activate.setAttribute('aria-current', 'page');}
    activate.append(productIcon(tabIcon(document)), el('span', 'rpa-tab-label', [tabLabel(document)]));

    const hasDirty = (document.kind === 'script' && document.dirty)
        || (document.kind === 'resource' && document.dirty === true);
    if (document.kind === 'run' && ctx.runAttention(document.id)) {
        const dot = el('span', 'rpa-tab-run-dot');
        dot.setAttribute('aria-label', uiText('Running'));
        activate.append(dot);
    }
    if (hasDirty) {
        const dirty = el('span', 'rpa-tab-dirty');
        dirty.setAttribute('aria-label', uiText('Unsaved changes'));
        activate.append(dirty);
    }
    activate.addEventListener('click', () => { ctx.actions.activate(document.id); });
    activate.addEventListener('auxclick', (event: MouseEvent) => {
        if (event.button === 1 && !document.pinned) {
            event.preventDefault();
            ctx.actions.close(document.id);
        }
    });
    tab.append(activate);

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

    if (!document.pinned) {
        const end = el('span', 'rpa-tab-end');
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
        tab.append(end);
    }

    tab.addEventListener('click', (event) => {
        if (event.target === tab) {ctx.actions.activate(document.id);}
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
    const scroller = el('div', 'rpa-tabs-scroll');
    scroller.setAttribute('role', 'group');
    scroller.setAttribute('aria-label', uiText('Workbench documents'));
    const drag: TabDragState = {sourceId: null};
    for (const document of ctx.documents.documents) {
        scroller.append(renderTab(ctx, document, drag));
    }
    scroller.addEventListener('wheel', (event: WheelEvent) => {
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || event.deltaY === 0) {return;}
        event.preventDefault();
        scroller.scrollLeft += event.deltaY;
    }, {passive: false});
    bar.append(scroller);

    const chrome = el('div', 'rpa-tabs-chrome');
    chrome.append(
        chromeButton('search', 'Quick Open', 'open-palette', () => { ctx.actions.openPalette(); }),
        chromeButton('settings', 'Workbench settings', 'workbench-menu', () => { ctx.actions.toggleMenu(); }),
        chromeButton('collapse', 'Collapse sidebar', 'collapse-panel', () => { ctx.actions.collapse(); }),
    );
    bar.append(chrome);
    root.append(bar);
    const active = scroller.querySelector<HTMLElement>('.rpa-tab--active');
    if (active && typeof active.scrollIntoView === 'function') {
        active.scrollIntoView({block: 'nearest', inline: 'nearest'});
    }
};
