/**
 * Workbench document tabs. The bar is a mount-lifetime persistent view: tab
 * nodes are keyed by document id, drag state survives background refreshes,
 * and the active tab is revealed only when the active identity changes.
 */
import {t} from '../i18n/index.js';
import type {WorkbenchDocument, WorkbenchDocumentsState} from './documents.js';
import {el, productIcon, type ProductIconName} from '../ui/common.js';
import {showContextMenu} from '../ui/contextMenu.js';
import {copyText} from '../ui/clipboard.js';
import {runExecutionDiscriminatorFromId} from './runIdentity.js';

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

export type TabBarView = Readonly<{
    root: HTMLElement;
    update(ctx: TabBarContext): void;
    destroy(): void;
}>;

const tabLabel = (document: WorkbenchDocument): string => {
    switch (document.kind) {
        case 'script': return `${t('workbench.tab.script')} · ${document.automationName ?? t('workbench.tab.untitled')}`;
        case 'chat': return t('workbench.tab.chat');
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

type TabNodeView = Readonly<{
    root: HTMLElement;
    update(document: WorkbenchDocument): void;
}>;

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
    node.setAttribute('aria-label', ariaLabel);
    node.setAttribute('title', ariaLabel);
    node.addEventListener('click', onClick);
    return node;
};

export const createTabBarView = (initialCtx: TabBarContext): TabBarView => {
    let ctx = initialCtx;
    const drag: TabDragState = {sourceId: null};
    const handles = new Map<string, TabNodeView>();
    let lastActiveId: string | null = null;

    const bar = el('div', 'rpa-tabs');
    const scroller = el('div', 'rpa-tabs-scroll');
    scroller.setAttribute('role', 'group');
    scroller.setAttribute('aria-label', t('workbench.documentsAria'));
    scroller.addEventListener('wheel', (event: WheelEvent) => {
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || event.deltaY === 0) {return;}
        event.preventDefault();
        scroller.scrollLeft += event.deltaY;
    }, {passive: false});
    bar.append(scroller);

    const chrome = el('div', 'rpa-tabs-chrome');
    const paletteBtn = chromeButton('search', t('workbench.quickOpen'), 'open-palette', () => {ctx.actions.openPalette();});
    const settingsBtn = chromeButton('settings', t('workbench.settings'), 'workbench-menu', () => {ctx.actions.toggleMenu();});
    const collapseBtn = chromeButton('collapse', t('workbench.collapse'), 'collapse-panel', () => {ctx.actions.collapse();});
    chrome.append(paletteBtn, settingsBtn, collapseBtn);
    bar.append(chrome);

    const documentFor = (id: string): WorkbenchDocument | undefined =>
        ctx.documents.documents.find((document) => document.id === id);

    const createTab = (document: WorkbenchDocument): TabNodeView => {
        const id = document.id;
        const root = el('div', 'rpa-tab');
        root.dataset.rpaProductTab = id;
        root.draggable = true;

        const activate = window.document.createElement('button');
        activate.type = 'button';
        activate.className = 'rpa-tab-activate';
        const iconHost = el('span', 'rpa-tab-icon');
        const label = el('span', 'rpa-tab-label');
        const discriminator = el('span', 'rpa-tab-discriminator');
        activate.append(iconHost, label, discriminator);
        root.append(activate);

        let dirty: HTMLElement | null = null;
        let runDot: HTMLElement | null = null;
        let pin: HTMLButtonElement | null = null;
        let closeEnd: HTMLElement | null = null;

        if (document.kind === 'run' || document.kind === 'resource') {
            pin = window.document.createElement('button');
            pin.type = 'button';
            pin.className = 'rpa-tab-pin';
            pin.append(productIcon('pin'));
            pin.dataset.rpaProductTabPin = id;
            pin.addEventListener('click', (event) => {
                event.stopPropagation();
                ctx.actions.togglePin(id);
            });
            root.append(pin);
        }

        const ensureClose = (): void => {
            if (closeEnd) {return;}
            closeEnd = el('span', 'rpa-tab-end');
            const close = window.document.createElement('button');
            close.type = 'button';
            close.className = 'rpa-tab-close';
            close.append(productIcon('close'));
            close.dataset.rpaProductTabClose = id;
            close.addEventListener('click', (event) => {
                event.stopPropagation();
                ctx.actions.close(id);
            });
            closeEnd.append(close);
            root.append(closeEnd);
        };
        const removeClose = (): void => {
            closeEnd?.remove();
            closeEnd = null;
        };

        activate.addEventListener('click', () => {ctx.actions.activate(id);});
        activate.addEventListener('auxclick', (event: MouseEvent) => {
            const current = documentFor(id);
            if (event.button === 1 && current && !current.pinned) {
                event.preventDefault();
                ctx.actions.close(id);
            }
        });
        root.addEventListener('click', (event) => {
            if (event.target === root) {ctx.actions.activate(id);}
        });
        root.addEventListener('dragstart', (event: DragEvent) => {
            drag.sourceId = id;
            event.dataTransfer?.setData('text/plain', id);
            if (event.dataTransfer) {event.dataTransfer.effectAllowed = 'move';}
            root.classList.add('rpa-tab--dragging');
        });
        root.addEventListener('dragover', (event: DragEvent) => {
            if (!drag.sourceId || drag.sourceId === id) {return;}
            event.preventDefault();
            const bounds = root.getBoundingClientRect();
            const placement = bounds.width > 0 && event.clientX > bounds.left + bounds.width / 2 ? 'after' : 'before';
            root.classList.toggle('rpa-tab--drop-before', placement === 'before');
            root.classList.toggle('rpa-tab--drop-after', placement === 'after');
        });
        root.addEventListener('dragleave', () => {
            root.classList.remove('rpa-tab--drop-before', 'rpa-tab--drop-after');
        });
        root.addEventListener('drop', (event: DragEvent) => {
            const sourceId = drag.sourceId ?? event.dataTransfer?.getData('text/plain') ?? '';
            root.classList.remove('rpa-tab--drop-before', 'rpa-tab--drop-after');
            if (!sourceId || sourceId === id) {return;}
            event.preventDefault();
            const bounds = root.getBoundingClientRect();
            const placement = bounds.width > 0 && event.clientX > bounds.left + bounds.width / 2 ? 'after' : 'before';
            ctx.actions.reorder(sourceId, id, placement);
        });
        root.addEventListener('dragend', () => {
            drag.sourceId = null;
            root.classList.remove('rpa-tab--dragging');
        });
        root.addEventListener('contextmenu', (event: MouseEvent) => {
            const current = documentFor(id);
            if (!current) {return;}
            const otherClosable = ctx.documents.documents.some((entry) => entry.id !== id && !entry.pinned);
            showContextMenu(root, event, [
                {label: t('common.open'), action: () => {ctx.actions.activate(id);}},
                {label: t('workbench.tab.copyName'), action: () => {void copyText(tabLabel(current));}},
                ...((current.kind === 'run' || current.kind === 'resource')
                    ? [{label: current.pinned ? t('workbench.tab.unpin') : t('workbench.tab.pin'), action: () => {ctx.actions.togglePin(id);}}]
                    : []),
                ...(!current.pinned ? [{label: t('workbench.tab.close'), action: () => {ctx.actions.close(id);}}] : []),
                {label: t('workbench.tab.closeOthers'), action: () => {ctx.actions.closeOthers(id);}, disabled: !otherClosable},
            ]);
        });

        let lastIcon: ProductIconName | null = null;
        const update = (current: WorkbenchDocument): void => {
            const active = ctx.documents.activeId === id;
            root.classList.toggle('rpa-tab--active', active);
            const visibleLabel = tabLabel(current);
            activate.setAttribute('aria-label', t('workbench.tab.openLabel', {label: visibleLabel}));
            activate.setAttribute('title', visibleLabel);
            if (active) {activate.setAttribute('aria-current', 'page');}
            else {activate.removeAttribute('aria-current');}
            const runDiscriminator = current.kind === 'run' && current.runId
                ? runExecutionDiscriminatorFromId(current.runId)
                : null;
            const runSuffix = runDiscriminator === null ? '' : ` · ${runDiscriminator}`;
            label.textContent = runSuffix && visibleLabel.endsWith(runSuffix)
                ? visibleLabel.slice(0, -runSuffix.length)
                : visibleLabel;
            discriminator.textContent = runSuffix;
            discriminator.hidden = runDiscriminator === null;

            const icon = tabIcon(current);
            if (icon !== lastIcon) {
                iconHost.replaceChildren(productIcon(icon));
                lastIcon = icon;
            }

            const hasDirty = (current.kind === 'script' && current.dirty)
                || (current.kind === 'resource' && current.dirty === true);
            if (hasDirty) {
                if (!dirty) {
                    dirty = el('span', 'rpa-tab-dirty');
                    activate.append(dirty);
                }
                dirty.setAttribute('aria-label', t('common.unsavedChanges'));
            } else if (dirty) {
                dirty.remove();
                dirty = null;
            }

            const attention = current.kind === 'run' && ctx.runAttention(id);
            if (attention) {
                if (!runDot) {
                    runDot = el('span', 'rpa-tab-run-dot');
                    activate.append(runDot);
                }
                runDot.setAttribute('aria-label', t('common.running'));
            } else if (runDot) {
                runDot.remove();
                runDot = null;
            }

            if (pin) {
                pin.classList.toggle('rpa-tab-pin--active', current.pinned);
                pin.setAttribute('aria-label', current.pinned ? t('workbench.tab.unpinAria', {label: visibleLabel}) : t('workbench.tab.pinAria', {label: visibleLabel}));
                pin.setAttribute('aria-pressed', current.pinned ? 'true' : 'false');
            }
            if (current.pinned) {removeClose();}
            else {
                ensureClose();
                const close = closeEnd?.querySelector<HTMLButtonElement>('.rpa-tab-close');
                close?.setAttribute('aria-label', t('workbench.tab.closeAria', {label: visibleLabel}));
            }
        };

        update(document);
        return Object.freeze({root, update});
    };

    const update = (next: TabBarContext): void => {
        ctx = next;
        scroller.setAttribute('aria-label', t('workbench.documentsAria'));
        paletteBtn.setAttribute('aria-label', t('workbench.quickOpen'));
        paletteBtn.setAttribute('title', t('workbench.quickOpen'));
        settingsBtn.setAttribute('aria-label', t('workbench.settings'));
        settingsBtn.setAttribute('title', t('workbench.settings'));
        collapseBtn.setAttribute('aria-label', t('workbench.collapse'));
        collapseBtn.setAttribute('title', t('workbench.collapse'));
        const liveIds = new Set(next.documents.documents.map((document) => document.id));
        for (const [id, handle] of handles) {
            if (!liveIds.has(id)) {
                handle.root.remove();
                handles.delete(id);
            }
        }
        next.documents.documents.forEach((document, index) => {
            let handle = handles.get(document.id);
            if (!handle) {
                handle = createTab(document);
                handles.set(document.id, handle);
            }
            handle.update(document);
            const at = scroller.children.item(index);
            if (at !== handle.root) {scroller.insertBefore(handle.root, at);}
        });

        if (lastActiveId !== next.documents.activeId) {
            lastActiveId = next.documents.activeId;
            const active = handles.get(next.documents.activeId)?.root;
            if (active && typeof active.scrollIntoView === 'function') {
                active.scrollIntoView({block: 'nearest', inline: 'nearest'});
            }
        }
    };

    update(initialCtx);
    return Object.freeze({
        root: bar,
        update,
        destroy: () => {
            drag.sourceId = null;
            handles.clear();
            bar.remove();
        },
    });
};

/** Compatibility helper for isolated callers. Mount code should own a
 * createTabBarView() handle and call update() instead. */
export const renderTabBar = (root: HTMLElement, ctx: TabBarContext): void => {
    const view = createTabBarView(ctx);
    root.append(view.root);
};
