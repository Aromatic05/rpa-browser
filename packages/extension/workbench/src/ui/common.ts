/**
 * Shared DOM helpers and per-surface UI state for the product surfaces.
 * Thin, projection-only view utilities; mutating behavior always goes through
 * the typed CommandPort.
 */
import type {
    CommandPort,
    ProductSurface,
    TaskControlTransition,
    TeachKind,
    WorkspaceProductView,
} from "../contracts/product";
import {translatePhrase as uiText} from '../i18n/index.js';

export type UiState = {
    composer: string;
    teachKind: TeachKind;
    businessArea: string;
    denyOpen: boolean;
    denyError: boolean;
    denyReason: string;
    requestedAlternative: string;
    selectedRecovery: string | null;
    clarificationToken: string;
    clarificationValue: string;
    clarificationError: string | null;
    stopArmed: boolean;
    stopArmTimer: ReturnType<typeof setTimeout> | null;
    devEnabled: boolean;
    devConfirm: boolean;
    selectedHistoryId: string | null;
    automationSaveOpen: boolean;
    automationName: string;
    demonstrationName: string;
    selectedLibraryAsset: string | null;
    paletteFilter: string;
};

export const createUiState = (): UiState => ({
    composer: '',
    teachKind: 'procedure',
    businessArea: '',
    denyOpen: false,
    denyError: false,
    denyReason: '',
    requestedAlternative: '',
    selectedRecovery: null,
    clarificationToken: '',
    clarificationValue: '',
    clarificationError: null,
    stopArmed: false,
    stopArmTimer: null,
    devEnabled: false,
    devConfirm: false,
    selectedHistoryId: null,
    automationSaveOpen: false,
    automationName: '',
    demonstrationName: '',
    selectedLibraryAsset: null,
    paletteFilter: '',
});

export type SurfaceContext = {
    view: WorkspaceProductView;
    commands: CommandPort;
    ui: UiState;
    rerender: () => void;
    now: () => number;
    /** True only for extension-owned UI. Ordinary content mounts stay false. */
    trustedInteractionSurface?: boolean;
};

export const el = (tag: string, className?: string, children?: Array<Node | string>): HTMLElement => {
    const node = document.createElement(tag);
    if (className) {
        node.className = className;
    }
    if (children) {
        node.append(...children);
    }
    return node;
};

export const elAttrs = (
    tag: string,
    className: string | undefined,
    attrs: Record<string, string>,
    children?: Array<Node | string>,
): HTMLElement => {
    const node = el(tag, className, children);
    for (const [key, value] of Object.entries(attrs)) {
        node.setAttribute(key, value);
    }
    return node;
};

export type ButtonVariant = 'primary' | 'ghost' | 'danger';

export type ButtonOptions = {
    disabled?: boolean;
    className?: string;
    ariaLabel?: string;
    dataAction?: string;
};

export const button = (
    label: string,
    onClick: () => unknown,
    variant: ButtonVariant = 'ghost',
    opts: ButtonOptions = {},
): HTMLButtonElement => {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = uiText(label);
    node.className = `rpa-btn rpa-btn--${variant}${opts.className ? ` ${opts.className}` : ''}`;
    if (opts.disabled) {
        node.disabled = true;
    }
    if (opts.ariaLabel) {
        node.setAttribute('aria-label', uiText(opts.ariaLabel));
    }
    if (opts.dataAction) {
        node.dataset.rpaProductAction = opts.dataAction;
    }
    node.addEventListener('click', () => {
        void onClick();
    });
    return node;
};

export const icon = (glyph: string): HTMLElement => {
    const node = el('span', 'rpa-icon');
    node.setAttribute('aria-hidden', 'true');
    node.textContent = glyph;
    return node;
};

export type ProductIconName =
    | 'script'
    | 'chat'
    | 'run'
    | 'save'
    | 'search'
    | 'settings'
    | 'collapse'
    | 'close'
    | 'pin'
    | 'procedure'
    | 'page'
    | 'pause'
    | 'continue'
    | 'step-over'
    | 'step-into'
    | 'step-out'
    | 'restart'
    | 'stop'
    | 'send'
    | 'attachment'
    | 'copy'
    | 'edit'
    | 'branch'
    | 'chevron-right'
    | 'check'
    | 'warning'
    | 'error'
    | 'eye'
    | 'eye-off';

const ICON_PATHS: Readonly<Record<ProductIconName, string>> = Object.freeze({
    script: 'M4 3.5h6l2 2V12.5H4z M9.5 3.5v2.5H12 M6.2 8l-1.2 1 1.2 1 M9.8 8L11 9l-1.2 1',
    chat: 'M2.5 3.5h11v7H8l-3 2v-2H2.5z',
    run: 'M5 3.2l7 4.8-7 4.8z',
    save: 'M3 2.5h9.5v11H3z M5 2.5v4h5v-4 M5.2 10.2h5.6v3.3H5.2z',
    search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z M10.4 10.4l3.1 3.1',
    settings: 'M8 5.1A2.9 2.9 0 1 0 8 10.9 2.9 2.9 0 0 0 8 5.1z M8 1.8v1.4 M8 12.8v1.4 M1.8 8h1.4 M12.8 8h1.4 M3.6 3.6l1 1 M11.4 11.4l1 1 M12.4 3.6l-1 1 M4.6 11.4l-1 1',
    collapse: 'M10.5 3.5L6 8l4.5 4.5 M3.5 3v10',
    close: 'M4 4l8 8 M12 4l-8 8',
    pin: 'M5 2.5h6l-1 4 2 2H8.8L8 13.5l-.8-5H4l2-2z',
    procedure: 'M3 3.5h4v4H3z M9 8.5h4v4H9z M7 5.5h2.5v5H9',
    page: 'M4 2.5h5l3 3v8H4z M9 2.5v3h3',
    pause: 'M5 3h2v10H5z M9 3h2v10H9z',
    continue: 'M4 3l7 5-7 5z M12 3v10',
    'step-over': 'M3 8a5 5 0 0 1 8.5-3.5L13 6 M11.5 4.5V7H9 M8 9v4',
    'step-into': 'M8 2.5v8 M5 7.5L8 10.5l3-3 M5 13h6',
    'step-out': 'M8 13.5v-8 M5 8.5L8 5.5l3 3 M5 3h6',
    restart: 'M12.5 6A5 5 0 1 0 13 9 M12.5 3v3.5H9',
    stop: 'M4 4h8v8H4z',
    send: 'M2.5 8h9 M8 4.5L11.5 8 8 11.5',
    attachment: 'M6 5.5v5a2 2 0 0 0 4 0V4.8a3 3 0 0 0-6 0v6.4a4 4 0 0 0 8 0V6',
    copy: 'M5.5 5.5h7v7h-7z M3.5 10.5h-1v-7h7v1',
    edit: 'M3.5 11.8l.6-2.6 6.9-6.9 2 2-6.9 6.9z M9.9 3.4l2 2',
    branch: 'M5 3.2v6.3a2.5 2.5 0 0 0 2.5 2.5H11 M5 6.2h3a3 3 0 0 0 3-3 M3.2 3.2h3.6 M9.2 3.2h3.6 M9.2 12h3.6',
    'chevron-right': 'M6 3.5L10.5 8 6 12.5',
    check: 'M3.5 8.2l2.7 2.7 6.3-6.3',
    warning: 'M8 2.4L14 13H2z M8 5.5v3.8 M8 11.4v.2',
    error: 'M4 4l8 8 M12 4l-8 8',
    eye: 'M1.8 8C3.2 5.4 5.4 4 8 4s4.8 1.4 6.2 4c-1.4 2.6-3.6 4-6.2 4S3.2 10.6 1.8 8z M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    'eye-off': 'M2.5 2.5l11 11 M6.5 4.2A6.5 6.5 0 0 1 8 4c2.6 0 4.8 1.4 6.2 4a9 9 0 0 1-2.1 2.6 M9.9 11.7A6.5 6.5 0 0 1 8 12c-2.6 0-4.8-1.4-6.2-4a9.2 9.2 0 0 1 2.4-2.8',
});

export const isValidAutomationName = (value: string): boolean =>
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.trim());

/** Small inline SVG icon with stable metrics inside the shadow-root UI. */
export const productIcon = (name: ProductIconName): HTMLElement => {
    const wrap = el('span', 'rpa-symbol');
    wrap.setAttribute('aria-hidden', 'true');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.35');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICON_PATHS[name]);
    svg.append(path);
    wrap.append(svg);
    return wrap;
};

export const statusLine = (glyph: string, text: string, tone: string, pulse = false): HTMLElement => {
    const node = el('span', `rpa-status rpa-status--${tone}`);
    if (pulse) {
        node.classList.add('rpa-pulse');
    }
    node.append(icon(glyph), el('span', 'rpa-status-text', [uiText(text)]));
    return node;
};

export const card = (children: Array<Node | string>): HTMLElement => {
    const node = el('div', 'rpa-card');
    node.append(...children);
    return node;
};

export const cardTitle = (text: string): HTMLElement => {
    const node = el('h3', 'rpa-card-title');
    node.textContent = text;
    return node;
};

export const sectionTitle = (text: string): HTMLElement => {
    const node = el('h2', 'rpa-section-title');
    node.textContent = uiText(text);
    return node;
};

export const muted = (text: string): HTMLElement => {
    const node = el('div', 'rpa-muted');
    node.textContent = text;
    return node;
};

export const hint = (text: string): HTMLElement => {
    const node = el('div', 'rpa-hint');
    node.textContent = text;
    return node;
};

export const emptyState = (text: string): HTMLElement => {
    const node = el('div', 'rpa-empty');
    node.textContent = uiText(text);
    return node;
};

export const fieldLabel = (text: string): HTMLElement => {
    const node = el('label', 'rpa-field-label');
    node.textContent = text;
    return node;
};

export const detailsBlock = (summary: string, lines: string[]): HTMLElement => {
    const details = el('details', 'rpa-details');
    const summaryNode = el('summary', undefined, [uiText(summary)]);
    details.append(summaryNode);
    if (lines.length > 0) {
        const list = el('ul', 'rpa-details-list');
        for (const line of lines) {
            list.append(el('li', undefined, [line]));
        }
        details.append(list);
    }
    return details;
};

export const isMutationDisabled = (ctx: SurfaceContext): boolean => ctx.view.connection !== 'connected';

export const taskControlTransition = (ctx: SurfaceContext): TaskControlTransition | undefined =>
    ctx.view.taskControl;

export const clearStopTimer = (ctx: SurfaceContext): void => {
    if (ctx.ui.stopArmTimer !== null) {
        clearTimeout(ctx.ui.stopArmTimer);
        ctx.ui.stopArmTimer = null;
    }
};

/** Two-step destructive Stop (spec §6/§7): armed for 3s before confirmation. */
export const stopButton = (ctx: SurfaceContext): HTMLButtonElement => {
    const disabled = isMutationDisabled(ctx);
    if (ctx.view.taskControl === 'stopping') {
        return button(
            'Stopping…',
            () => undefined,
            'danger',
            { disabled: true, dataAction: 'stopping-task', ariaLabel: 'Stopping task' },
        );
    }
    if (ctx.ui.stopArmed) {
        return button(
            'Confirm stop',
            () => {
                ctx.ui.stopArmed = false;
                clearStopTimer(ctx);
                ctx.commands.stopTask();
            },
            'danger',
            { disabled, dataAction: 'confirm-stop', ariaLabel: 'Confirm stop this task' },
        );
    }
    return button(
        'Stop',
        () => {
            if (disabled) {
                return;
            }
            ctx.ui.stopArmed = true;
            ctx.ui.stopArmTimer = setTimeout(() => {
                ctx.ui.stopArmed = false;
                ctx.ui.stopArmTimer = null;
                ctx.rerender();
            }, 3000);
            ctx.rerender();
        },
        'danger',
        { disabled, dataAction: 'stop', ariaLabel: 'Stop this task' },
    );
};

export const surfaceDataAttr = (surface: ProductSurface): Record<string, string> => ({
    'data-rpa-product-surface': surface,
});