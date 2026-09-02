import {el, productIcon} from './common.js';
import type {LanguageDiagnostic, LanguageSnapshot, RpaLanguageService} from '../language/contracts.js';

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
    languageService?: Promise<RpaLanguageService>;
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
    'let', 'query', 'page', 'info', 'title', 'url', 'tab_id', 'tabs', 'output',
    'for', 'in', 'if', 'else', 'use', 'entity_rules', 'resolves', 'as', 'checkpoint',
    'compute', 'ensure', 'with', 'input', 'true', 'false', 'null',
    'fill', 'type', 'select', 'click', 'wait', 'snapshot', 'form', 'table', 'field', 'action', 'filter',
]);

const diagnosticsAt = (diagnostics: readonly SourceEditorDiagnostic[], line: number): readonly SourceEditorDiagnostic[] =>
    diagnostics.filter((diagnostic) => diagnostic.line === line);

const diagnosticTone = (diagnostics: readonly SourceEditorDiagnostic[]): 'error' | 'warning' | null =>
    diagnostics.some((diagnostic) => diagnostic.severity === 'error')
        ? 'error'
        : diagnostics.some((diagnostic) => diagnostic.severity === 'warning')
            ? 'warning'
            : null;

const languageDiagnostic = (diagnostic: LanguageDiagnostic): SourceEditorDiagnostic => ({
    severity: diagnostic.severity,
    message: diagnostic.message,
    ...(diagnostic.range === undefined ? {} : {
        line: diagnostic.range.start.row + 1,
        column: diagnostic.range.start.column + 1,
    }),
});

const mergeDiagnostics = (
    syntax: readonly SourceEditorDiagnostic[],
    authoritative: readonly SourceEditorDiagnostic[],
): readonly SourceEditorDiagnostic[] => {
    const seen = new Set<string>();
    return [...syntax, ...authoritative].filter((diagnostic) => {
        const key = `${diagnostic.severity}:${diagnostic.line ?? 0}:${diagnostic.column ?? 0}:${diagnostic.message}`;
        if (seen.has(key)) {return false;}
        seen.add(key);
        return true;
    });
};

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
    const tokenRe = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b[A-Za-z_][A-Za-z0-9_.-]*\b|\d+(?:\.\d+)?|\s+|.)/gu;
    for (const match of line.matchAll(tokenRe)) {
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
    let authoritativeDiagnostics: readonly SourceEditorDiagnostic[] = options.diagnostics ?? [];
    let syntaxDiagnostics: readonly SourceEditorDiagnostic[] = [];
    let currentDiagnostics: readonly SourceEditorDiagnostic[] = authoritativeDiagnostics;
    let languageSnapshot: LanguageSnapshot | null = null;
    let languageRevision = 0;
    let explicitNotice: Readonly<{message: string; tone: 'error' | 'warning' | 'info'}> | null = null;
    let validationTimer: ReturnType<typeof setTimeout> | null = null;
    let languageTimer: ReturnType<typeof setTimeout> | null = null;

    const renameBox = el('div', 'rpa-editor-rename');
    renameBox.hidden = true;
    const renameLabel = el('span', 'rpa-editor-rename-label', ['Rename']);
    const renameInput = document.createElement('input');
    renameInput.type = 'text';
    renameInput.className = 'rpa-editor-rename-input';
    renameInput.dataset.rpaProductField = 'language-rename';
    renameInput.setAttribute('aria-label', 'Rename symbol');
    renameBox.append(renameLabel, renameInput);
    let renameOffset: number | null = null;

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
    const syncDiagnostics = (): void => {
        currentDiagnostics = mergeDiagnostics(syntaxDiagnostics, authoritativeDiagnostics);
        sync();
    };
    const setDiagnostics = (diagnostics: readonly SourceEditorDiagnostic[]): void => {
        authoritativeDiagnostics = diagnostics;
        explicitNotice = null;
        syncDiagnostics();
    };
    const setNotice = (message: string | null, tone: 'error' | 'warning' | 'info' = 'info'): void => {
        explicitNotice = message ? {message, tone} : null;
        syncNotice();
    };

    sync();
    viewport.append(projection, input, notice);
    plane.append(gutter, viewport);
    shell.append(plane, renameBox);

    const analyzeLanguage = (source: string): void => {
        const service = options.languageService;
        if (!service) {return;}
        const revision = ++languageRevision;
        void service.then((language) => language.analyze(source)).then((snapshot) => {
            if (revision !== languageRevision || input.value !== source) {return;}
            languageSnapshot = snapshot;
            syntaxDiagnostics = snapshot.diagnostics.map(languageDiagnostic);
            syncDiagnostics();
        }).catch(() => undefined);
    };

    const scheduleLanguage = (source: string, delay = 90): void => {
        if (!options.languageService) {return;}
        if (languageTimer !== null) {clearTimeout(languageTimer);}
        languageTimer = setTimeout(() => {analyzeLanguage(source);}, delay);
    };

    const scheduleValidation = (source: string): void => {
        if (!options.validate) {return;}
        if (validationTimer !== null) {clearTimeout(validationTimer);}
        validationTimer = setTimeout(() => {
            void options.validate?.(source).then((diagnostics) => {
                if (input.value !== source) {return;}
                setDiagnostics(diagnostics);
            }).catch(() => undefined);
        }, 320);
    };

    const selectRange = (range: Readonly<{startOffset: number; endOffset: number}>): void => {
        input.focus({preventScroll: true});
        input.setSelectionRange(range.startOffset, range.endOffset);
    };

    const startRename = (): void => {
        const snapshot = languageSnapshot;
        if (!snapshot) {return;}
        const offset = input.selectionStart;
        const definition = snapshot.definitionAt(offset);
        if (!definition) {return;}
        renameOffset = offset;
        renameInput.value = input.value.slice(definition.startOffset, definition.endOffset);
        renameBox.hidden = false;
        renameInput.focus({preventScroll: true});
        renameInput.select();
    };

    const finishRename = (): void => {
        if (renameOffset === null || !languageSnapshot) {return;}
        const edits = languageSnapshot.renameAt(renameOffset, renameInput.value.trim());
        if (edits.length === 0) {
            setNotice('Rename requires a valid local symbol name.', 'warning');
            return;
        }
        let source = input.value;
        for (const edit of [...edits].sort((a, b) => b.range.startOffset - a.range.startOffset)) {
            source = `${source.slice(0, edit.range.startOffset)}${edit.text}${source.slice(edit.range.endOffset)}`;
        }
        const target = edits[0]?.range.startOffset ?? 0;
        const name = renameInput.value.trim();
        input.value = source;
        renameBox.hidden = true;
        renameOffset = null;
        authoritativeDiagnostics = [];
        syntaxDiagnostics = [];
        explicitNotice = null;
        syncDiagnostics();
        options.onInput(source);
        scheduleLanguage(source, 0);
        scheduleValidation(source);
        input.focus({preventScroll: true});
        input.setSelectionRange(target, target + name.length);
    };

    renameInput.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            finishRename();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            renameBox.hidden = true;
            renameOffset = null;
            input.focus({preventScroll: true});
        }
    });

    input.addEventListener('scroll', sync);
    input.addEventListener('input', () => {
        authoritativeDiagnostics = [];
        syntaxDiagnostics = [];
        currentDiagnostics = [];
        languageSnapshot = null;
        explicitNotice = null;
        sync();
        options.onInput(input.value);
        const source = input.value;
        scheduleLanguage(source);
        scheduleValidation(source);
    });
    input.addEventListener('keydown', (event: KeyboardEvent) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && options.onSave) {
            event.preventDefault();
            void options.onSave(input.value);
            return;
        }
        if (event.key === 'F2') {
            event.preventDefault();
            startRename();
            return;
        }
        if (event.key === 'F12' && languageSnapshot) {
            event.preventDefault();
            if (event.shiftKey) {
                const references = languageSnapshot.referencesAt(input.selectionStart);
                const next = references.find((range) => range.startOffset > input.selectionStart) ?? references[0];
                if (next) {selectRange(next);}
            } else {
                const definition = languageSnapshot.definitionAt(input.selectionStart);
                if (definition) {selectRange(definition);}
            }
            return;
        }
        if (event.altKey && event.shiftKey && event.key === 'ArrowRight' && languageSnapshot) {
            const start = input.selectionStart;
            const end = input.selectionEnd;
            const next = languageSnapshot.selectionRangesAt(start).find((range) =>
                range.startOffset <= start && range.endOffset >= end
                && (range.startOffset < start || range.endOffset > end));
            if (next) {
                event.preventDefault();
                selectRange(next);
            }
        }
    });

    scheduleLanguage(input.value, 0);

    return {root: shell, input, setDiagnostics, setNotice};
};
