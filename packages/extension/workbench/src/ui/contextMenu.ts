export type ContextMenuItem = Readonly<{
    label: string;
    action: () => void;
    disabled?: boolean;
}>;

type ActiveContextMenu = Readonly<{
    menu: HTMLElement;
    buttons: readonly HTMLButtonElement[];
    returnFocus: HTMLElement | null;
    close(restoreFocus: boolean): void;
}>;

const ACTIVE_MENUS = new WeakMap<Document, ActiveContextMenu>();
const VIEWPORT_MARGIN = 4;

const activeElementFor = (host: HTMLElement): HTMLElement | null => {
    const root = host.getRootNode() as Document | ShadowRoot;
    const active = root.activeElement;
    const HTMLElementConstructor = host.ownerDocument.defaultView?.HTMLElement;
    return HTMLElementConstructor && active instanceof HTMLElementConstructor ? active : null;
};

const enabledButtons = (menu: ActiveContextMenu): HTMLButtonElement[] =>
    menu.buttons.filter((button) => !button.disabled);

const focusButton = (buttons: readonly HTMLButtonElement[], index: number): void => {
    if (buttons.length === 0) {return;}
    const bounded = (index + buttons.length) % buttons.length;
    buttons[bounded]?.focus({preventScroll: true});
};

export const closeActiveContextMenu = (document: Document, restoreFocus = true): boolean => {
    const active = ACTIVE_MENUS.get(document);
    if (!active) {return false;}
    active.close(restoreFocus);
    return true;
};

export const handleActiveContextMenuKeyDown = (document: Document, event: KeyboardEvent): boolean => {
    const active = ACTIVE_MENUS.get(document);
    if (!active) {return false;}
    const buttons = enabledButtons(active);
    const focused = activeElementFor(active.menu);
    const index = buttons.findIndex((button) => button === focused);
    switch (event.key) {
        case 'Escape':
            event.preventDefault();
            event.stopPropagation();
            active.close(true);
            return true;
        case 'ArrowDown':
            event.preventDefault();
            event.stopPropagation();
            focusButton(buttons, index < 0 ? 0 : index + 1);
            return true;
        case 'ArrowUp':
            event.preventDefault();
            event.stopPropagation();
            focusButton(buttons, index < 0 ? buttons.length - 1 : index - 1);
            return true;
        case 'Home':
            event.preventDefault();
            event.stopPropagation();
            focusButton(buttons, 0);
            return true;
        case 'End':
            event.preventDefault();
            event.stopPropagation();
            focusButton(buttons, buttons.length - 1);
            return true;
        case 'Enter':
        case ' ':
            if (index < 0) {return false;}
            event.preventDefault();
            event.stopPropagation();
            buttons[index]?.click();
            return true;
        default:
            return false;
    }
};

export const showContextMenu = (
    host: HTMLElement,
    event: MouseEvent,
    items: readonly ContextMenuItem[],
): void => {
    event.preventDefault();
    const document = host.ownerDocument;
    const root = host.getRootNode();
    const shadowRoot = root.nodeType === 11 ? root as ShadowRoot : null;
    const mount = shadowRoot ?? document.body;
    closeActiveContextMenu(document, false);

    const returnFocus = activeElementFor(host) ?? host;
    const menu = document.createElement('div');
    menu.className = 'rpa-context-menu';
    menu.setAttribute('role', 'menu');

    const buttons: HTMLButtonElement[] = [];
    const closeOnShadowPointer = (pointer: Event): void => {
        if (menu.contains(pointer.target as Node | null)) {return;}
        active.close(true);
    };
    const closeOnDocumentPointer = (pointer: Event): void => {
        if (shadowRoot) {
            // Closed ShadowRoots intentionally hide their internal path from a
            // listener on Document. At that boundary all internal pointer
            // events are retargeted to the host, so defer them to the listener
            // installed inside the ShadowRoot where the real target is visible.
            if (pointer.target === shadowRoot.host || pointer.composedPath().includes(shadowRoot.host)) {return;}
        } else if (menu.contains(pointer.target as Node | null)) {return;}
        active.close(true);
    };
    const close = (restoreFocus: boolean): void => {
        if (ACTIVE_MENUS.get(document)?.menu !== menu) {return;}
        ACTIVE_MENUS.delete(document);
        shadowRoot?.removeEventListener('pointerdown', closeOnShadowPointer, true);
        document.removeEventListener('pointerdown', closeOnDocumentPointer, true);
        menu.remove();
        if (restoreFocus && returnFocus.isConnected) {returnFocus.focus({preventScroll: true});}
    };
    const active: ActiveContextMenu = Object.freeze({menu, buttons, returnFocus, close});
    ACTIVE_MENUS.set(document, active);

    for (const item of items) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'rpa-context-menu-item';
        button.setAttribute('role', 'menuitem');
        button.textContent = item.label;
        button.disabled = item.disabled === true;
        button.addEventListener('click', () => {
            if (button.disabled) {return;}
            close(false);
            item.action();
        });
        buttons.push(button);
        menu.append(button);
    }
    menu.addEventListener('keydown', (key) => {handleActiveContextMenuKeyDown(document, key);});
    mount.append(menu);

    const bounds = menu.getBoundingClientRect();
    const view = document.defaultView;
    const viewportWidth = view?.innerWidth ?? Number.POSITIVE_INFINITY;
    const viewportHeight = view?.innerHeight ?? Number.POSITIVE_INFINITY;
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - bounds.width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - bounds.height - VIEWPORT_MARGIN);
    menu.style.left = `${String(Math.max(VIEWPORT_MARGIN, Math.min(event.clientX, maxLeft)))}px`;
    menu.style.top = `${String(Math.max(VIEWPORT_MARGIN, Math.min(event.clientY, maxTop)))}px`;

    shadowRoot?.addEventListener('pointerdown', closeOnShadowPointer, true);
    document.addEventListener('pointerdown', closeOnDocumentPointer, true);
    queueMicrotask(() => {
        if (ACTIVE_MENUS.get(document)?.menu !== menu) {return;}
        enabledButtons(active)[0]?.focus({preventScroll: true});
    });
};
