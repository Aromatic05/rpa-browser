/**
 * Script is the editor itself. No chooser, no card shell, no Save/Validate/
 * Reload/Test Run action row. The source plane owns the available space and
 * validation is continuous.
 */
import { el, productIcon } from '../components/common.js';
import { isProgramDirty, type ProgramDiagnostic } from '../model/programDocument.js';
import type { DocumentContext } from './context.js';

const KEYWORDS = new Set([
    'let', 'query', 'page', 'info', 'title', 'url', 'tab', 'tabs', 'output',
    'for', 'in', 'if', 'else', 'use', 'recover', 'with', 'input', 'true', 'false',
]);

const diagnosticsAt = (diagnostics: readonly ProgramDiagnostic[], line: number): readonly ProgramDiagnostic[] =>
    diagnostics.filter((diagnostic) => diagnostic.line === line);

const diagnosticTone = (diagnostics: readonly ProgramDiagnostic[]): 'error' | 'warning' | null =>
    diagnostics.some((diagnostic) => diagnostic.severity === 'error')
        ? 'error'
        : diagnostics.some((diagnostic) => diagnostic.severity === 'warning')
            ? 'warning'
            : null;

const renderHighlightedLine = (
    line: string,
    lineNumber: number,
    diagnostics: readonly ProgramDiagnostic[],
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
    pre: HTMLElement,
    source: string,
    diagnostics: readonly ProgramDiagnostic[],
): void => {
    pre.innerHTML = '';
    const lines = source.split('\n');
    lines.forEach((line, index) => {
        pre.append(renderHighlightedLine(line, index + 1, diagnostics));
    });
};

const fillGutter = (
    gutter: HTMLElement,
    source: string,
    diagnostics: readonly ProgramDiagnostic[],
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
        const breakpointSlot = el('span', 'rpa-editor-breakpoint-slot');
        if (tone) {
            breakpointSlot.classList.add(`rpa-editor-diagnostic-glyph--${tone}`);
            breakpointSlot.dataset.rpaEditorDiagnostic = tone;
        }
        const number = el('span', 'rpa-editor-line-number', [String(line)]);
        row.append(breakpointSlot, number);
        gutter.append(row);
    }
};

export const renderScriptDocument = (root: HTMLElement, ctx: DocumentContext): void => {
    root.dataset.rpaProductDocument = 'script';
    root.classList.add('rpa-editor-document');

    const script = ctx.script;
    const source = script?.source ?? '';
    const dirty = script ? isProgramDirty(script) : false;
    const shell = el('div', 'rpa-editor-shell');

    const codeLens = el('div', 'rpa-editor-codelens');
    if (script?.automationName) {
        const run = window.document.createElement('button');
        run.type = 'button';
        run.className = 'rpa-editor-action';
        run.append(productIcon('run'));
        run.setAttribute('aria-label', 'Run current automation');
        run.setAttribute('title', dirty ? 'Current draft has not been snapshotted for Run yet' : 'Run');
        run.dataset.rpaProductAction = 'test-run';
        run.disabled = dirty;
        run.addEventListener('click', () => {ctx.actions.runAutomation(script.automationName ?? '');});
        codeLens.append(run);
    }
    shell.append(codeLens);

    const plane = el('div', 'rpa-editor-plane');
    const gutter = el('div', 'rpa-editor-gutter');
    const viewport = el('div', 'rpa-editor-viewport');
    const projection = el('pre', 'rpa-editor-projection');
    const globalDiagnostics = el('div', 'rpa-editor-global-diagnostics');
    globalDiagnostics.hidden = true;
    const textarea = window.document.createElement('textarea');
    textarea.className = 'rpa-editor-input';
    textarea.dataset.rpaProductField = 'script-source';
    textarea.setAttribute('aria-label', 'Automation source');
    textarea.spellcheck = false;
    textarea.wrap = 'off';
    textarea.value = source;
    let currentDiagnostics: readonly ProgramDiagnostic[] = script?.diagnostics ?? [];
    fillGutter(gutter, source, currentDiagnostics);
    fillProjection(projection, source, currentDiagnostics);
    viewport.append(projection, textarea, globalDiagnostics);
    plane.append(gutter, viewport);
    shell.append(plane);

    let validationTimer: ReturnType<typeof setTimeout> | null = null;
    const syncGlobalDiagnostics = (): void => {
        const unanchored = currentDiagnostics.filter((diagnostic) => diagnostic.line === undefined);
        globalDiagnostics.innerHTML = '';
        globalDiagnostics.hidden = unanchored.length === 0;
        if (unanchored.length === 0) {return;}
        const first = unanchored[0];
        globalDiagnostics.className = `rpa-editor-global-diagnostics rpa-editor-global-diagnostics--${first?.severity ?? 'error'}`;
        globalDiagnostics.append(
            productIcon(first?.severity === 'warning' ? 'check' : 'error'),
            el('span', 'rpa-editor-global-diagnostic-message', [first?.message ?? 'Validation failed']),
        );
        if (unanchored.length > 1) {
            globalDiagnostics.append(el('span', 'rpa-editor-global-diagnostic-count', [`+${String(unanchored.length - 1)}`]));
        }
        globalDiagnostics.title = unanchored.map((diagnostic) => diagnostic.message).join('\n');
    };
    const sync = (): void => {
        fillGutter(gutter, textarea.value, currentDiagnostics);
        fillProjection(projection, textarea.value, currentDiagnostics);
        syncGlobalDiagnostics();
        projection.scrollTop = textarea.scrollTop;
        projection.scrollLeft = textarea.scrollLeft;
        gutter.scrollTop = textarea.scrollTop;
    };
    textarea.addEventListener('scroll', sync);
    textarea.addEventListener('input', () => {
        currentDiagnostics = [];
        sync();
        ctx.actions.editScriptSource(textarea.value);
        if (validationTimer !== null) {clearTimeout(validationTimer);}
        const validationSource = textarea.value;
        validationTimer = setTimeout(() => {
            void ctx.programDocuments.validateProgram(validationSource).then((diagnostics) => {
                if (textarea.value !== validationSource) {return;}
                currentDiagnostics = diagnostics;
                sync();
            }).catch(() => undefined);
        }, 320);
    });
    textarea.addEventListener('keydown', (event: KeyboardEvent) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            // The editor stays mounted while local source edits update the
            // shell state, so the render-time `dirty` snapshot is stale by
            // design. Delegate the save decision to the authoritative shell
            // state instead of silently ignoring Ctrl/Cmd+S after editing.
            if (script?.automationName) {ctx.actions.saveScript();}
        }
    });

    root.append(shell);
    if (ctx.scriptError) {
        root.append(el('div', 'rpa-editor-error', [ctx.scriptError]));
    }
};
