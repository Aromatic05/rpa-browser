export type ContextMenuItem = Readonly<{
    label: string;
    action: () => void;
    disabled?: boolean;
}>;

export const showContextMenu = (
    host: HTMLElement,
    event: MouseEvent,
    items: readonly ContextMenuItem[],
): void => {
    event.preventDefault();
    const root = host.getRootNode();
    const mount = root.nodeType === 11 ? root as ShadowRoot : host.ownerDocument.body;
    mount.querySelector('.rpa-context-menu')?.remove();

    const menu = host.ownerDocument.createElement('div');
    menu.className = 'rpa-context-menu';
    menu.setAttribute('role', 'menu');
    menu.style.left = `${String(Math.max(4, event.clientX))}px`;
    menu.style.top = `${String(Math.max(4, event.clientY))}px`;

    const close = (): void => {
        menu.remove();
        host.ownerDocument.removeEventListener('pointerdown', closeOnOutside, true);
        host.ownerDocument.removeEventListener('keydown', closeOnEscape, true);
    };
    const closeOnOutside = (pointer: Event): void => {
        if (menu.contains(pointer.target as Node | null)) {return;}
        close();
    };
    const closeOnEscape = (key: KeyboardEvent): void => {
        if (key.key !== 'Escape') {return;}
        key.preventDefault();
        close();
    };

    for (const item of items) {
        const button = host.ownerDocument.createElement('button');
        button.type = 'button';
        button.className = 'rpa-context-menu-item';
        button.setAttribute('role', 'menuitem');
        button.textContent = item.label;
        button.disabled = item.disabled === true;
        button.addEventListener('click', () => {
            if (button.disabled) {return;}
            close();
            item.action();
        });
        menu.append(button);
    }
    mount.append(menu);
    host.ownerDocument.addEventListener('pointerdown', closeOnOutside, true);
    host.ownerDocument.addEventListener('keydown', closeOnEscape, true);
};
