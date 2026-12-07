/**
 * Global Quick Open / Command Palette. It is a transient keyboard-first surface
 * over the entire browser viewport, not a Library page and not a stack of
 * authoring buttons.
 */
import {t} from '../i18n/index.js';
import type { WorkspaceProductView } from "../contracts/product";
import type { ResourceKind } from './documents.js';
import { compactActivityTimeLabel, isActiveActivity, relativeTimeLabel } from './projection.js';
import {runExecutionDiscriminatorFromId} from './runIdentity.js';
import type {WorkbenchRunStatus} from './workbenchDocuments.js';
import { el, productIcon, type ProductIconName, type UiState } from "../ui/common";

export type PaletteActions = {
    openChat(chatId: string): void;
    openAutomation(name: string): void;
    openResource(kind: ResourceKind, name: string): void;
    openRecentRun(taskId: string): void;
    loadMoreRuns?(): void;
    openTeach(): void;
    openAnnotate(): void;
    openSettings(): void;
    openExcelBatch?(): void;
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
    chats: readonly Readonly<{chatId: string; title: string; updatedAt: number; active: boolean}>[];
    runs: readonly Readonly<{runId: string; title: string; endedAt: number; status?: WorkbenchRunStatus}>[];
    runHistory?: Readonly<{hasMore: boolean; loading: boolean; error: string | null}>;
    actions: PaletteActions;
    rerender: () => void;
    now: () => number;
};

export type PaletteView = Readonly<{
    root: HTMLElement;
    update(ctx: PaletteContext): void;
    focus(): void;
    destroy(): void;
}>;

type PaletteItem = {
    key: string;
    title: string;
    meta: string;
    searchText?: string;
    icon: ProductIconName;
    disabled?: boolean;
    action: () => void;
};

const chatItems = (ctx: PaletteContext): PaletteItem[] =>
    [...ctx.chats]
        .sort((a, b) => Number(b.active) - Number(a.active) || b.updatedAt - a.updatedAt)
        .map((chat) => ({
            key: `chat:${chat.chatId}`,
            title: chat.title,
            meta: chat.active
                ? t('palette.meta.chatActive')
                : t('palette.meta.chatTime', {time: compactActivityTimeLabel(chat.updatedAt)}),
            searchText: 'chat conversation 对话',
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
            meta: t('palette.meta.automation'),
            searchText: 'resource automation workflow script 资源 自动化 脚本',
            icon: 'script',
            action: () => {ctx.actions.openAutomation(automation.name);},
        });
    }
    for (const procedure of library.procedures) {
        items.push({
            key: `procedure:${procedure.name}`,
            title: procedure.label ?? procedure.name,
            meta: t('palette.meta.procedure'),
            searchText: 'resource procedure 资源 流程',
            icon: 'procedure',
            action: () => {ctx.actions.openResource('procedure', procedure.name);},
        });
    }
    for (const recovery of library.recoveries) {
        items.push({
            key: `recovery:${recovery.name}`,
            title: recovery.label ?? recovery.name,
            meta: t('palette.meta.recovery'),
            searchText: 'resource recovery 资源 恢复',
            icon: 'procedure',
            action: () => {ctx.actions.openResource('recovery', recovery.name);},
        });
    }
    for (const demonstration of library.demonstrations) {
        items.push({
            key: `demonstration:${demonstration.name}`,
            title: demonstration.name,
            meta: t('palette.meta.demonstration'),
            searchText: 'resource demonstration recording replay 资源 演示 录制 回放',
            icon: 'run',
            action: () => {ctx.actions.openResource('demonstration', demonstration.name);},
        });
    }
    for (const knowledge of library.pageKnowledge) {
        items.push({
            key: `page_knowledge:${knowledge.profileName}`,
            title: knowledge.label,
            meta: t('palette.meta.pageKnowledge'),
            searchText: 'resource page knowledge annotation 资源 页面知识 标注',
            icon: 'page',
            action: () => {ctx.actions.openResource('page_knowledge', knowledge.profileName);},
        });
    }
    return items;
};

const runStatusLabel = (status: WorkbenchRunStatus): string => {
    switch (status) {
        case 'queued': return t('palette.runStatus.queued');
        case 'running': return t('palette.runStatus.running');
        case 'paused': return t('palette.runStatus.paused');
        case 'waiting_for_user': return t('palette.runStatus.waiting');
        case 'stopping': return t('palette.runStatus.stopping');
        case 'completed': return t('palette.runStatus.completed');
        case 'failed': return t('palette.runStatus.failed');
        case 'stopped': return t('palette.runStatus.stopped');
    }
};

const runItems = (ctx: PaletteContext): PaletteItem[] =>
    [...ctx.runs]
        .sort((a, b) => b.endedAt - a.endedAt)
        .map((entry) => {
            const discriminator = entry.status ? runExecutionDiscriminatorFromId(entry.runId) : null;
            return {
                key: `run:${entry.runId}`,
                title: entry.title,
                meta: [
                    t('palette.meta.run'),
                    entry.status ? runStatusLabel(entry.status) : null,
                    discriminator,
                    relativeTimeLabel(entry.endedAt, ctx.now()),
                ].filter((part): part is string => part !== null).join(' · '),
                searchText: `run history execution 运行 历史 ${entry.status ?? ''} ${discriminator ?? ''}`,
                icon: 'run' as const,
                action: () => {ctx.actions.openRecentRun(entry.runId);},
            };
        });

const quickActionCommandItems = (ctx: PaletteContext): PaletteItem[] => {
    const busy = isActiveActivity(ctx.view);
    const disconnected = ctx.view.connection !== 'connected';
    const commandMeta = t('palette.meta.command');
    const items: PaletteItem[] = [
        {
            key: 'command:annotate-page',
            title: t('palette.command.annotatePage'),
            meta: commandMeta,
            searchText: 'annotate current page knowledge 标注 当前 页面',
            icon: 'page',
            disabled: busy || disconnected,
            action: () => {ctx.actions.openAnnotate();},
        },
        {
            key: 'command:teach-procedure',
            title: t('palette.command.teachProcedure'),
            meta: commandMeta,
            searchText: 'teach procedure record 教学 流程 录制',
            icon: 'procedure',
            disabled: busy || disconnected,
            action: () => {ctx.actions.openTeach();},
        },
    ];
    if (ctx.actions.newDraft) {
        items.push({
            key: 'command:new-automation',
            title: t('palette.command.newAutomation'),
            meta: commandMeta,
            searchText: 'new automation script draft 新建 自动化 脚本',
            icon: 'script',
            disabled: busy || disconnected,
            action: () => {ctx.actions.newDraft?.();},
        });
    }
    if (ctx.actions.openExcelBatch) {
        items.push({
            key: 'command:excel-batch',
            title: t('palette.command.excelBatch'),
            meta: commandMeta,
            searchText: 'excel batch form fill 批量 填表 表格',
            icon: 'script',
            disabled: disconnected,
            action: () => {ctx.actions.openExcelBatch?.();},
        });
    }
    items.push({
        key: 'command:settings',
        title: t('palette.command.settings'),
        meta: commandMeta,
        searchText: 'settings preferences model keybindings language 设置 模型 快捷键 语言',
        icon: 'settings',
        action: () => {ctx.actions.openSettings();},
    });
    return items;
};

const commandItems = (ctx: PaletteContext): PaletteItem[] => {
    const busy = isActiveActivity(ctx.view);
    const disconnected = ctx.view.connection !== 'connected';
    const commandMeta = t('palette.meta.command');
    const items: PaletteItem[] = [
        {
            key: 'command:settings',
            title: t('palette.command.settings'),
            meta: commandMeta,
            searchText: 'settings preferences model keybindings language 设置 模型 快捷键 语言',
            icon: 'settings',
            action: () => {ctx.actions.openSettings();},
        },
    ];
    if (ctx.actions.newDraft) {
        items.push({
            key: 'command:new-automation',
            title: t('palette.command.newAutomation'),
            meta: commandMeta,
            searchText: 'new automation script draft 新建 自动化 脚本',
            icon: 'script',
            disabled: busy || disconnected,
            action: () => {ctx.actions.newDraft?.();},
        });
    }
    if (ctx.actions.openExcelBatch) {
        items.push({
            key: 'command:excel-batch',
            title: t('palette.command.excelBatch'),
            meta: commandMeta,
            searchText: 'excel batch form fill 批量 填表 表格',
            icon: 'script',
            disabled: disconnected,
            action: () => {ctx.actions.openExcelBatch?.();},
        });
    }
    if (ctx.actions.goToDefinition) {
        items.push(
            {
                key: 'command:go-to-definition',
                title: t('palette.command.goToDefinition'),
                meta: 'F12',
                searchText: 'go to definition 跳转 定义',
                icon: 'search',
                action: () => {ctx.actions.goToDefinition?.();},
            },
            {
                key: 'command:find-references',
                title: t('palette.command.findReferences'),
                meta: 'Shift+F12',
                searchText: 'find references 查找 引用',
                icon: 'search',
                action: () => {ctx.actions.findReferences?.();},
            },
            {
                key: 'command:rename-symbol',
                title: t('palette.command.renameSymbol'),
                meta: 'F2',
                searchText: 'rename symbol 重命名 符号',
                icon: 'script',
                action: () => {ctx.actions.renameSymbol?.();},
            },
            {
                key: 'command:expand-selection',
                title: t('palette.command.expandSelection'),
                meta: 'Alt+Shift+Right',
                searchText: 'expand selection 扩大 选区',
                icon: 'script',
                action: () => {ctx.actions.expandSelection?.();},
            },
        );
    }
    items.push(
        {
            key: 'command:teach-procedure',
            title: t('palette.command.teachProcedure'),
            meta: commandMeta,
            searchText: 'teach procedure record 教学 流程 录制',
            icon: 'procedure',
            disabled: busy || disconnected,
            action: () => {ctx.actions.openTeach();},
        },
        {
            key: 'command:annotate-page',
            title: t('palette.command.annotatePage'),
            meta: commandMeta,
            searchText: 'annotate current page knowledge 标注 当前 页面',
            icon: 'page',
            disabled: busy || disconnected,
            action: () => {ctx.actions.openAnnotate();},
        },
    );
    return items;
};

const fuzzyMatch = (item: PaletteItem, query: string): boolean => {
    if (!query) {return true;}
    const haystack = `${item.title} ${item.meta} ${item.searchText ?? ''}`.toLowerCase();
    let index = 0;
    for (const char of query.toLowerCase()) {
        index = haystack.indexOf(char, index);
        if (index < 0) {return false;}
        index += 1;
    }
    return true;
};

const MAX_PALETTE_ITEMS = 80;

/** Empty Quick Open is a cross-domain recent surface. Round-robin categories
 * so a large Chat history cannot make every Resource and Run unreachable until
 * the user already knows what to type. A typed query still searches the full
 * union and may naturally return one category only. */
const interleavePaletteGroups = (groups: readonly PaletteItem[][], limit = MAX_PALETTE_ITEMS): PaletteItem[] => {
    const items: PaletteItem[] = [];
    for (let index = 0; items.length < limit; index += 1) {
        let found = false;
        for (const group of groups) {
            if (index >= group.length) {continue;}
            const item = group[index];
            found = true;
            items.push(item);
            if (items.length >= limit) {break;}
        }
        if (!found) {break;}
    }
    return items;
};

export const createPaletteView = (initialCtx: PaletteContext): PaletteView => {
    let ctx = initialCtx;
    const overlay = el('div', 'rpa-palette');
    overlay.dataset.rpaProductPalette = 'true';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', t('palette.aria'));

    const filter = window.document.createElement('input');
    filter.type = 'text';
    filter.className = 'rpa-palette-filter';
    filter.placeholder = ctx.ui.paletteFilter.startsWith('>') ? t('palette.commandPlaceholder') : t('palette.placeholder');
    filter.dataset.rpaProductField = 'palette-filter';
    filter.value = ctx.ui.paletteFilter;
    filter.setAttribute('aria-label', t('palette.aria'));
    overlay.append(filter);

    const list = el('div', 'rpa-palette-list');
    list.setAttribute('role', 'listbox');
    const noticeText = el('span', undefined, [t('palette.resourceUnavailable')]);
    const notice = el('div', 'rpa-palette-notice', [
        productIcon('warning'),
        noticeText,
    ]);
    notice.hidden = !ctx.view.libraryUnavailable;
    overlay.append(notice);
    overlay.append(list);

    const quickCommandsHeading = el('div', 'rpa-palette-heading', [t('palette.group.commands')]);
    quickCommandsHeading.dataset.rpaPaletteHeading = 'commands';

    type RowHandle = Readonly<{key: string; node: HTMLButtonElement; title: HTMLElement; meta: HTMLElement}>;
    const rowHandles = new Map<string, RowHandle>();
    let rows: RowHandle[] = [];
    let itemsByKey = new Map<string, PaletteItem>();
    let selectedKey: string | null = null;

    const select = (next: number): void => {
        if (rows.length === 0) {return;}
        const index = Math.max(0, Math.min(rows.length - 1, next));
        selectedKey = rows[index]?.key ?? null;
        rows.forEach((row) => {
            const selected = row.key === selectedKey;
            row.node.classList.toggle('rpa-palette-item--selected', selected);
            row.node.setAttribute('aria-selected', selected ? 'true' : 'false');
        });
        const selected = rows[index].node;
        if (typeof selected.scrollIntoView === 'function') {
            selected.scrollIntoView({block: 'nearest'});
        }
    };

    const selectedIndex = (): number => {
        const index = rows.findIndex((row) => row.key === selectedKey);
        return index >= 0 ? index : 0;
    };

    const createRow = (item: PaletteItem): RowHandle => {
        const row = window.document.createElement('button');
        row.type = 'button';
        row.className = 'rpa-palette-item';
        row.dataset.rpaProductPaletteItem = item.key;
        row.setAttribute('role', 'option');
        const icon = el('span', 'rpa-palette-item-icon');
        const title = el('span', 'rpa-palette-item-title');
        const meta = el('span', 'rpa-palette-item-meta');
        row.append(icon, title, meta);
        row.addEventListener('mousemove', () => {
            const index = rows.findIndex((candidate) => candidate.key === item.key);
            if (index >= 0) {select(index);}
        });
        row.addEventListener('click', () => {
            const current = itemsByKey.get(item.key);
            if (!current || row.disabled) {return;}
            current.action();
        });
        return Object.freeze({key: item.key, node: row, title, meta});
    };

    const rebuild = (resetSelection: boolean): void => {
        const raw = filter.value;
        ctx.ui.paletteFilter = raw;
        const commandMode = raw.startsWith('>');
        const query = (commandMode ? raw.slice(1) : raw).trim();
        filter.placeholder = commandMode ? t('palette.commandPlaceholder') : t('palette.placeholder');
        const chats = chatItems(ctx);
        const resources = resourceItems(ctx);
        const runs = runItems(ctx);
        const showDefaultQuickCommands = !commandMode && query.length === 0;
        const quickCommands = showDefaultQuickCommands ? quickActionCommandItems(ctx) : [];
        const history = !commandMode && ctx.actions.loadMoreRuns && ctx.runHistory
            && (ctx.runHistory.hasMore || ctx.runHistory.loading || ctx.runHistory.error !== null)
            ? {
                key: 'run-history:more',
                title: ctx.runHistory.loading
                    ? t('palette.runs.loadingOlder')
                    : ctx.runHistory.error !== null
                        ? t('palette.runs.retryOlder')
                        : query.length > 0 ? t('palette.runs.searchOlder') : t('palette.runs.loadOlder'),
                meta: ctx.runHistory.error ?? t('palette.runs.moreAvailable'),
                searchText: 'older run history load more search 更早 运行 历史',
                icon: 'run' as const,
                disabled: ctx.runHistory.loading,
                action: () => {
                    ctx.actions.loadMoreRuns?.();
                    queueMicrotask(() => {
                        if (!overlay.isConnected) {return;}
                        filter.focus({preventScroll: true});
                    });
                },
            } satisfies PaletteItem
            : null;
        let primaryItems: PaletteItem[];
        if (commandMode) {
            primaryItems = commandItems(ctx).filter((item) => fuzzyMatch(item, query)).slice(0, MAX_PALETTE_ITEMS);
        } else if (query.length > 0) {
            const budget = history ? MAX_PALETTE_ITEMS - 1 : MAX_PALETTE_ITEMS;
            primaryItems = [...chats, ...resources, ...runs].filter((item) => fuzzyMatch(item, query)).slice(0, budget);
        } else {
            const reserved = quickCommands.length + (history ? 1 : 0);
            primaryItems = interleavePaletteGroups([chats, resources, runs], Math.max(0, MAX_PALETTE_ITEMS - reserved));
        }
        if (history) {
            primaryItems = [...primaryItems, history];
        }
        const items = showDefaultQuickCommands ? [...primaryItems, ...quickCommands] : primaryItems;
        itemsByKey = new Map(items.map((item) => [item.key, item]));
        const liveKeys = new Set(items.map((item) => item.key));
        for (const [key, handle] of rowHandles) {
            if (!liveKeys.has(key)) {
                handle.node.remove();
                rowHandles.delete(key);
            }
        }
        const renderHandle = (item: PaletteItem): RowHandle => {
            let handle = rowHandles.get(item.key);
            if (!handle) {
                handle = createRow(item);
                rowHandles.set(item.key, handle);
            }
            handle.node.disabled = item.disabled === true;
            handle.title.textContent = item.title;
            handle.meta.textContent = item.meta;
            const iconHost = handle.node.querySelector('.rpa-palette-item-icon');
            if (iconHost) {iconHost.replaceChildren(productIcon(item.icon));}
            return handle;
        };
        const orderedNodes: HTMLElement[] = [];
        rows = [];
        for (const item of primaryItems) {
            const handle = renderHandle(item);
            rows.push(handle);
            orderedNodes.push(handle.node);
        }
        if (showDefaultQuickCommands && quickCommands.length > 0) {
            quickCommandsHeading.textContent = t('palette.group.commands');
            orderedNodes.push(quickCommandsHeading);
            for (const item of quickCommands) {
                const handle = renderHandle(item);
                rows.push(handle);
                orderedNodes.push(handle.node);
            }
        } else {
            quickCommandsHeading.remove();
        }
        orderedNodes.forEach((node, index) => {
            const at = list.children.item(index);
            if (at !== node) {list.insertBefore(node, at);}
        });
        let empty = list.querySelector<HTMLElement>('.rpa-palette-empty');
        if (rows.length === 0) {
            empty ??= el('div', 'rpa-palette-empty');
            empty.textContent = commandMode
                ? t('palette.empty.commands')
                : ctx.view.libraryUnavailable
                    ? t('palette.empty.resourcesUnavailable')
                    : t('palette.empty');
            if (!empty.isConnected) {list.append(empty);}
        } else {
            empty?.remove();
        }
        if (resetSelection || !selectedKey || !itemsByKey.has(selectedKey)) {selectedKey = rows[0]?.key ?? null;}
        select(selectedIndex());
    };

    filter.addEventListener('input', () => {rebuild(true);});
    filter.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            select(selectedIndex() + 1);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            select(selectedIndex() - 1);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            rows[selectedIndex()]?.node.click();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            ctx.actions.close();
        }
    });

    const paletteHint = el('div', 'rpa-palette-hint', [
        filter.value.startsWith('>') ? t('palette.hint.command') : t('palette.hint.default'),
    ]);
    filter.addEventListener('input', () => {
        paletteHint.textContent = filter.value.startsWith('>') ? t('palette.hint.command') : t('palette.hint.default');
    });
    overlay.append(paletteHint);

    const filterIsActive = (): boolean => {
        return (filter.getRootNode() as Document | ShadowRoot).activeElement === filter;
    };

    const update = (next: PaletteContext): void => {
        ctx = next;
        overlay.setAttribute('aria-label', t('palette.aria'));
        filter.setAttribute('aria-label', t('palette.aria'));
        noticeText.textContent = t('palette.resourceUnavailable');
        notice.hidden = !ctx.view.libraryUnavailable;
        if (!filterIsActive() && filter.value !== ctx.ui.paletteFilter) {
            filter.value = ctx.ui.paletteFilter;
        }
        filter.placeholder = filter.value.startsWith('>') ? t('palette.commandPlaceholder') : t('palette.placeholder');
        paletteHint.textContent = filter.value.startsWith('>') ? t('palette.hint.command') : t('palette.hint.default');
        rebuild(false);
    };
    const focus = (): void => {
        queueMicrotask(() => {
            if (!overlay.isConnected) {return;}
            filter.focus({preventScroll: true});
            filter.setSelectionRange(filter.value.length, filter.value.length);
        });
    };
    update(initialCtx);
    return Object.freeze({
        root: overlay,
        update,
        focus,
        destroy: () => {
            rowHandles.clear();
            overlay.remove();
        },
    });
};

export const renderPalette = (root: HTMLElement, ctx: PaletteContext): void => {
    const view = createPaletteView(ctx);
    root.append(view.root);
    view.focus();
};
