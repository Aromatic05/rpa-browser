/**
 * Global Quick Open / Command Palette. It is a transient keyboard-first surface
 * over the entire browser viewport, not a Library page and not a stack of
 * authoring buttons.
 */
import type { WorkspaceProductView } from "../contracts/product";
import type { ResourceKind } from './documents.js';
import { isActiveActivity, relativeTimeLabel } from './projection.js';
import { el, productIcon, type ProductIconName, type UiState } from "../ui/common";

export type PaletteActions = {
    openChat(chatId: string): void;
    openAutomation(name: string): void;
    openResource(kind: ResourceKind, name: string): void;
    openRecentRun(taskId: string): void;
    openTeach(): void;
    openAnnotate(): void;
    openSettings(): void;
    newDraft?(): void;
    goToDefinition?(): void;
    findReferences?(): void;
    renameSymbol?(): void;
    expandSelection?(): void;
    close(): void;
};

export type PaletteContext = {
    view: WorkspaceProductView;
    ui: UiState;
    chats: readonly Readonly<{chatId: string; title: string; active: boolean}>[];
    runs: readonly Readonly<{runId: string; title: string; endedAt: number}>[];
    actions: PaletteActions;
    rerender: () => void;
    now: () => number;
};

type PaletteItem = {
    key: string;
    title: string;
    meta: string;
    icon: ProductIconName;
    disabled?: boolean;
    action: () => void;
};

const chatItems = (ctx: PaletteContext): PaletteItem[] =>
    ctx.chats.map((chat) => ({
        key: `chat:${chat.chatId}`,
        title: chat.title,
        meta: chat.active ? 'Chat · Active' : 'Chat',
        icon: 'chat' as const,
        action: () => {ctx.actions.openChat(chat.chatId);},
    }));

const resourceItems = (ctx: PaletteContext): PaletteItem[] => {
    const library = ctx.view.librarySummary;
    const items: PaletteItem[] = [];
    for (const automation of library.automations) {
        items.push({
            key: `automation:${automation.name}`,
            title: automation.name,
            meta: 'Automation',
            icon: 'script',
            action: () => {ctx.actions.openAutomation(automation.name);},
        });
    }
    for (const procedure of library.procedures) {
        items.push({
            key: `procedure:${procedure.name}`,
            title: procedure.label ?? procedure.name,
            meta: 'Procedure',
            icon: 'procedure',
            action: () => {ctx.actions.openResource('procedure', procedure.name);},
        });
    }
    for (const recovery of library.recoveries) {
        items.push({
            key: `recovery:${recovery.name}`,
            title: recovery.label ?? recovery.name,
            meta: 'Recovery',
            icon: 'procedure',
            action: () => {ctx.actions.openResource('recovery', recovery.name);},
        });
    }
    for (const demonstration of library.demonstrations) {
        items.push({
            key: `demonstration:${demonstration.name}`,
            title: demonstration.name,
            meta: 'Demonstration',
            icon: 'run',
            action: () => {ctx.actions.openResource('demonstration', demonstration.name);},
        });
    }
    for (const knowledge of library.pageKnowledge) {
        items.push({
            key: `page_knowledge:${knowledge.profileName}`,
            title: knowledge.label,
            meta: 'Page Knowledge',
            icon: 'page',
            action: () => {ctx.actions.openResource('page_knowledge', knowledge.profileName);},
        });
    }
    return items;
};

const runItems = (ctx: PaletteContext): PaletteItem[] =>
    [...ctx.runs]
        .sort((a, b) => b.endedAt - a.endedAt)
        .map((entry) => ({
            key: `run:${entry.runId}`,
            title: entry.title,
            meta: `Run · ${relativeTimeLabel(entry.endedAt, ctx.now())}`,
            icon: 'run' as const,
            action: () => {ctx.actions.openRecentRun(entry.runId);},
        }));

const commandItems = (ctx: PaletteContext): PaletteItem[] => {
    const busy = isActiveActivity(ctx.view);
    const disconnected = ctx.view.connection !== 'connected';
    const items: PaletteItem[] = [
        {
            key: 'command:settings',
            title: 'Settings',
            meta: 'Command',
            icon: 'settings',
            action: () => {ctx.actions.openSettings();},
        },
    ];
    if (ctx.actions.newDraft) {
        items.push({
            key: 'command:new-automation',
            title: 'New Automation',
            meta: 'Command',
            icon: 'script',
            disabled: busy || disconnected,
            action: () => {ctx.actions.newDraft?.();},
        });
    }
    if (ctx.actions.goToDefinition) {
        items.push(
            {
                key: 'command:go-to-definition',
                title: 'Go to Definition',
                meta: 'F12',
                icon: 'search',
                action: () => {ctx.actions.goToDefinition?.();},
            },
            {
                key: 'command:find-references',
                title: 'Find References',
                meta: 'Shift+F12',
                icon: 'search',
                action: () => {ctx.actions.findReferences?.();},
            },
            {
                key: 'command:rename-symbol',
                title: 'Rename Symbol',
                meta: 'F2',
                icon: 'script',
                action: () => {ctx.actions.renameSymbol?.();},
            },
            {
                key: 'command:expand-selection',
                title: 'Expand Selection',
                meta: 'Alt+Shift+Right',
                icon: 'script',
                action: () => {ctx.actions.expandSelection?.();},
            },
        );
    }
    items.push(
        {
            key: 'command:teach-procedure',
            title: 'Teach Procedure',
            meta: 'Command',
            icon: 'procedure',
            disabled: busy || disconnected,
            action: () => {ctx.actions.openTeach();},
        },
        {
            key: 'command:annotate-page',
            title: 'Annotate Current Page',
            meta: 'Command',
            icon: 'page',
            disabled: busy || disconnected,
            action: () => {ctx.actions.openAnnotate();},
        },
    );
    return items;
};

const fuzzyMatch = (item: PaletteItem, query: string): boolean => {
    if (!query) {return true;}
    const haystack = `${item.title} ${item.meta}`.toLowerCase();
    let index = 0;
    for (const char of query.toLowerCase()) {
        index = haystack.indexOf(char, index);
        if (index < 0) {return false;}
        index += 1;
    }
    return true;
};

export const renderPalette = (root: HTMLElement, ctx: PaletteContext): void => {
    const overlay = el('div', 'rpa-palette');
    overlay.dataset.rpaProductPalette = 'true';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Quick Open');

    const filter = window.document.createElement('input');
    filter.type = 'text';
    filter.className = 'rpa-palette-filter';
    filter.placeholder = ctx.ui.paletteFilter.startsWith('>') ? 'Type a command…' : 'Search chats, files, resources, or runs…';
    filter.dataset.rpaProductField = 'palette-filter';
    filter.value = ctx.ui.paletteFilter;
    filter.setAttribute('aria-label', 'Quick Open');
    overlay.append(filter);

    const list = el('div', 'rpa-palette-list');
    list.setAttribute('role', 'listbox');
    if (ctx.view.libraryUnavailable) {
        const notice = el('div', 'rpa-palette-notice', [
            productIcon('warning'),
            el('span', undefined, ['Resource index unavailable · showing last known items']),
        ]);
        overlay.append(notice);
    }
    overlay.append(list);

    let rows: HTMLButtonElement[] = [];
    let selectedIndex = 0;

    const select = (next: number): void => {
        if (rows.length === 0) {return;}
        selectedIndex = Math.max(0, Math.min(rows.length - 1, next));
        rows.forEach((row, index) => {
            row.classList.toggle('rpa-palette-item--selected', index === selectedIndex);
            row.setAttribute('aria-selected', index === selectedIndex ? 'true' : 'false');
        });
        const selected = rows[selectedIndex];
        if (typeof selected.scrollIntoView === 'function') {
            selected.scrollIntoView({block: 'nearest'});
        }
    };

    const rebuild = (): void => {
        list.innerHTML = '';
        const raw = filter.value;
        ctx.ui.paletteFilter = raw;
        const commandMode = raw.startsWith('>');
        const query = (commandMode ? raw.slice(1) : raw).trim();
        filter.placeholder = commandMode ? 'Type a command…' : 'Search chats, files, resources, or runs…';
        const source = commandMode
            ? commandItems(ctx)
            : [...chatItems(ctx), ...resourceItems(ctx), ...runItems(ctx)];
        const items = source.filter((item) => fuzzyMatch(item, query)).slice(0, 80);
        rows = [];
        for (const item of items) {
            const row = window.document.createElement('button');
            row.type = 'button';
            row.className = 'rpa-palette-item';
            row.dataset.rpaProductPaletteItem = item.key;
            row.disabled = item.disabled === true;
            row.setAttribute('role', 'option');
            row.append(
                productIcon(item.icon),
                el('span', 'rpa-palette-item-title', [item.title]),
                el('span', 'rpa-palette-item-meta', [item.meta]),
            );
            row.addEventListener('mousemove', () => {select(rows.indexOf(row));});
            row.addEventListener('click', () => {
                if (row.disabled) {return;}
                item.action();
            });
            list.append(row);
            rows.push(row);
        }
        if (rows.length === 0) {
            list.append(el('div', 'rpa-palette-empty', [
                commandMode
                    ? 'No matching commands'
                    : ctx.view.libraryUnavailable
                        ? 'Resources unavailable'
                        : 'No matching resources',
            ]));
        }
        selectedIndex = 0;
        select(0);
    };

    filter.addEventListener('input', rebuild);
    filter.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            select(selectedIndex + 1);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            select(selectedIndex - 1);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            rows[selectedIndex]?.click();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            ctx.actions.close();
        }
    });

    rebuild();
    const paletteHint = el('div', 'rpa-palette-hint', [
        filter.value.startsWith('>') ? 'Esc closes Command Palette' : 'Type > to run a command',
    ]);
    filter.addEventListener('input', () => {
        paletteHint.textContent = filter.value.startsWith('>') ? 'Esc closes Command Palette' : 'Type > to run a command';
    });
    overlay.append(paletteHint);
    root.append(overlay);
    queueMicrotask(() => {
        filter.focus({preventScroll: true});
        filter.setSelectionRange(filter.value.length, filter.value.length);
    });
};
