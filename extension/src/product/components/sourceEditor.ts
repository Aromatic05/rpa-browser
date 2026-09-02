import {el, productIcon} from './common.js';

export type SourceEditorDiagnostic = Readonly<{
    severity: 'error' | 'warning';
    message: string;
    line?: number;
    column?: number;
}>;

export type SourceEditorOptions = Readonly<{
    source: string;
    diagnostics?: readonly SourceEditorDiagnostic[];
    field: string;
    ariaLabel: string;
    actions?: readonly HTMLElement[];
    validate?: (source: string) => Promise<readonly SourceEditorDiagnostic[]>;
    onInput: (source: string) => void;
    onSave?: (source: string) => void | Promise<void>;
}>;

export type SourceEditorHandle = Readonly<{
    root: HTMLElement;
    input: HTMLTextAreaElement;
    setDiagnostics: (diagnostics: readonly SourceEditorDiagnostic[]) => void;
    setNotice: (message: string | null, tone?: 'error' | 'warning' | 'info') => void;
}>;

const KEYWORDS = new Set([
    'let', 'query', 'page', 'info', 'title', 'url', 'tab', 'tabs', 'output',
    'for', 'in', 'if', 'else', 'use', 'recover', 'with', 'input', 'true', 'false',
    'fill', 'click', 'select', 'check', 'uncheck', 'assert', 'wait', 'call', 'return',
]);

const diagnosticsAt = (diagnostics: readonly SourceEditorDiagnostic[], line: number): readonly SourceEditorDiagnostic[] =>
    diagnostics.filter((diagnostic) => diagnostic.line === line);

const diagnosticTone = (diagnostics: readonly SourceEditorDiagnostic[]): 'error' | 'warning' | null =>
    diagnostics.some((diagnostic) => diagnostic.severity === 'error')
        ? 'error'
        : diagnostics.some((diagnostic) => diagnostic.severity === 'warning')
            ? 'warning'
            : null;

const renderHighlightedLine = (
    line: string,
    lineNumber: number,
    diagnostics: readonly SourceEditorDiagnostic[],
): HTMLElement => {
    const lineDiagnostics = diagnosticsAt(diagnostics, lineNumber);
    const tone = diagnosticTone(lineDiagnostics);
    const row = el('span', `rpa-editor-code-line${tone ? ` rpa-editor-code-line--${tone}` : ''}`);
    if (lineDiagnostics.length > 0) {
        row.title = lineDiagnostics.map((diagnostic) => diagnostic.message).join('\n');
        row.dataset.rpaEditorDiagnostic = tone ?? 'warning';
    }
    const commentIndex = line.indexOf('//');
    const code = commentIndex >= 0 ? line.slice(0, commentIndex) : line;
    const comment = commentIndex >= 0 ? line.slice(commentIndex) : '';
    const tokenRe = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b[A-Za-z_][A-Za-z0-9_.-]*\b|\d+(?:\.\d+)?|\s+|.)/gu;
    for (const match of code.matchAll(tokenRe)) {
        const token = match[0] ?? '';
        let className = 'rpa-token';
        if (/^\s+$/u.test(token)) {className += ' rpa-token--space';}
        else if (/^["']/u.test(token)) {className += ' rpa-token--string';}
        else if (/^\d/u.test(token)) {className += ' rpa-token--number';}
        else if (KEYWORDS.has(token)) {className += ' rpa-token--keyword';}
        else if (/^[A-Za-z_]/u.test(token)) {className += ' rpa-token--identifier';}
        else {className += ' rpa-token--operator';}
        row.append(el('span', className, [token]));
    }
    if (comment) {row.append(el('span', 'rpa-token rpa-token--comment', [comment]));}
    if (line.length === 0) {row.append('\u200b');}
    return row;
};

const fillProjection = (
    projection: HTMLElement,
    source: string,
    diagnostics: readonly SourceEditorDiagnostic[],
): void => {
    projection.innerHTML = '';
    source.split('\n').forEach((line, index) => {
        projection.append(renderHighlightedLine(line, index + 1, diagnostics));
    });
};

const fillGutter = (
    gutter: HTMLElement,
    source: string,
    diagnostics: readonly SourceEditorDiagnostic[],
): void => {
    gutter.innerHTML = '';
    const count = Math.max(1, source.split('\n').length);
    for (let line = 1; line <= count; line += 1) {
        const lineDiagnostics = diagnosticsAt(diagnostics, line);
        const tone = diagnosticTone(lineDiagnostics);
        const row = el('div', `rpa-editor-gutter-line${tone ? ` rpa-editor-gutter-line--${tone}` : ''}`);
        row.dataset.rpaEditorLine = String(line);
        if (lineDiagnostics.length > 0) {
            row.title = lineDiagnostics.map((diagnostic) => diagnostic.message).join('\n');
        }
        const marker = el('span', 'rpa-editor-breakpoint-slot');
        if (tone) {
            marker.classList.add(`rpa-editor-diagnostic-glyph--${tone}`);
            marker.dataset.rpaEditorDiagnostic = tone;
        }
        row.append(marker, el('span', 'rpa-editor-line-number', [String(line)]));
        gutter.append(row);
    }
};

export const createSourceEditor = (options: SourceEditorOptions): SourceEditorHandle => {
    const shell = el('div', 'rpa-editor-shell');
    const codeLens = el('div', 'rpa-editor-codelens');
    for (const action of options.actions ?? []) {codeLens.append(action);}
    shell.append(codeLens);

    const plane = el('div', 'rpa-editor-plane');
    const gutter = el('div', 'rpa-editor-gutter');
    const viewport = el('div', 'rpa-editor-viewport');
    const projection = el('pre', 'rpa-editor-projection');
    const notice = el('div', 'rpa-editor-global-diagnostics');
    notice.hidden = true;
    const input = document.createElement('textarea');
    input.className = 'rpa-editor-input';
    input.dataset.rpaProductField = options.field;
    input.setAttribute('aria-label', options.ariaLabel);
    input.spellcheck = false;
    input.wrap = 'off';
    input.value = options.source;
    let currentDiagnostics: readonly SourceEditorDiagnostic[] = options.diagnostics ?? [];
    let explicitNotice: Readonly<{message: string; tone: 'error' | 'warning' | 'info'}> | null = null;
    let validationTimer: ReturnType<typeof setTimeout> | null = null;

    const syncNotice = (): void => {
        const unanchored = currentDiagnostics.filter((diagnostic) => diagnostic.line === undefined);
        notice.innerHTML = '';
        const first = explicitNotice ?? (unanchored[0]
            ? {message: unanchored[0].message, tone: unanchored[0].severity}
            : null);
        notice.hidden = first === null;
        if (!first) {return;}
        notice.className = `rpa-editor-global-diagnostics rpa-editor-global-diagnostics--${first.tone}`;
        notice.append(
            productIcon(first.tone === 'error' ? 'error' : 'check'),
            el('span', 'rpa-editor-global-diagnostic-message', [first.message]),
        );
        if (!explicitNotice && unanchored.length > 1) {
            notice.append(el('span', 'rpa-editor-global-diagnostic-count', [`+${String(unanchored.length - 1)}`]));
        }
        notice.title = explicitNotice ? explicitNotice.message : unanchored.map((diagnostic) => diagnostic.message).join('\n');
    };
    const sync = (): void => {
        fillGutter(gutter, input.value, currentDiagnostics);
        fillProjection(projection, input.value, currentDiagnostics);
        syncNotice();
        projection.scrollTop = input.scrollTop;
        projection.scrollLeft = input.scrollLeft;
        gutter.scrollTop = input.scrollTop;
    };
    const setDiagnostics = (diagnostics: readonly SourceEditorDiagnostic[]): void => {
        currentDiagnostics = diagnostics;
        explicitNotice = null;
        sync();
    };
    const setNotice = (message: string | null, tone: 'error' | 'warning' | 'info' = 'info'): void => {
        explicitNotice = message ? {message, tone} : null;
        syncNotice();
    };

    sync();
    viewport.append(projection, input, notice);
    plane.append(gutter, viewport);
    shell.append(plane);

    input.addEventListener('scroll', sync);
    input.addEventListener('input', () => {
        currentDiagnostics = [];
        explicitNotice = null;
        sync();
        options.onInput(input.value);
        if (!options.validate) {return;}
        if (validationTimer !== null) {clearTimeout(validationTimer);}
        const source = input.value;
        validationTimer = setTimeout(() => {
            void options.validate?.(source).then((diagnostics) => {
                if (input.value !== source) {return;}
                setDiagnostics(diagnostics);
            }).catch(() => undefined);
        }, 320);
    });
    input.addEventListener('keydown', (event: KeyboardEvent) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && options.onSave) {
            event.preventDefault();
            void options.onSave(input.value);
        }
    });

    return {root: shell, input, setDiagnostics, setNotice};
};
