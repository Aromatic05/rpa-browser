import {Annotation, Compartment, EditorState, StateEffect, StateField, type Range} from '@codemirror/state';
import {
    Decoration,
    drawSelection,
    EditorView,
    GutterMarker,
    gutter,
    hoverTooltip,
    keymap,
    lineNumbers,
    placeholder as cmPlaceholder,
    type DecorationSet,
} from '@codemirror/view';
import {defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory} from '@codemirror/commands';
import {codeFolding, foldGutter, foldKeymap, foldService} from '@codemirror/language';
import {setDiagnostics as setCodeMirrorDiagnostics, type Diagnostic as CodeMirrorDiagnostic} from '@codemirror/lint';
import {
    autocompletion,
    closeCompletion,
    completionKeymap,
    completionStatus,
    currentCompletions,
    startCompletion,
    type Completion,
    type CompletionContext,
    type CompletionResult,
} from '@codemirror/autocomplete';
import {t} from '../i18n/index.js';
import {el, productIcon} from "../ui/common";
import {showContextMenu} from "../ui/contextMenu";
import type {FoldingRange, LanguageDiagnostic, LanguageSnapshot, RpaLanguageService} from "../contracts/language";
import {defaultKeybindings, matchesKeybinding, type WorkbenchKeybindings} from './keybindings.js';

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
    placeholder?: string;
    actions?: readonly HTMLElement[];
    currentLine?: number;
    breakpointLines?: readonly number[];
    disabledBreakpointLines?: readonly number[];
    breakpointConditions?: ReadonlyMap<number, string>;
    onToggleBreakpoint?: (line: number, enabled: boolean) => void;
    onSetBreakpointEnabled?: (line: number, enabled: boolean) => void;
    onSetBreakpointCondition?: (line: number, condition: string | null) => void;
    onSelectionChange?: (selection: Readonly<{startLine: number; endLine: number; empty: boolean}>) => void;
    languageService?: Promise<RpaLanguageService>;
    /** Keep Tree-sitter for symbols/folds/navigation without making its diagnostics authoritative. */
    languageDiagnostics?: boolean;
    keybindings?: WorkbenchKeybindings;
    requestValidation?: (source: string) => void;
    validate?: (source: string) => Promise<readonly SourceEditorDiagnostic[]>;
    onInput: (source: string) => void;
    onSave?: (source: string) => void | Promise<void>;
}>;

export type SourceEditorInputElement = HTMLElement & {
    value: string;
    selectionStart: number;
    selectionEnd: number;
    setSelectionRange(start: number, end: number): void;
};

export type SourceEditorCommand = 'goToDefinition' | 'findReferences' | 'renameSymbol' | 'expandSelection';

const diagnosticIdentity = (diagnostic: SourceEditorDiagnostic): string =>
    `${diagnostic.severity}:${String(diagnostic.line ?? 0)}:${String(diagnostic.column ?? 0)}:${diagnostic.message}`;

export type SourceEditorHandle = Readonly<{
    root: HTMLElement;
    input: SourceEditorInputElement;
    setSource: (source: string) => void;
    setDiagnostics: (diagnostics: readonly SourceEditorDiagnostic[]) => void;
    setCurrentLine: (line: number | null) => void;
    setBreakpoints: (lines: readonly number[], disabledLines?: readonly number[], conditions?: ReadonlyMap<number, string>) => void;
    setNotice: (message: string | null, tone?: 'error' | 'warning' | 'info') => void;
    setKeybindings: (keybindings: WorkbenchKeybindings) => void;
    setPlaceholder: (text: string | null) => void;
    executeCommand: (command: SourceEditorCommand) => boolean;
    revealRange: (start: number, end: number) => void;
    destroy: () => void;
}>;

const KEYWORDS = new Set([
    'let', 'query', 'page', 'info', 'title', 'url', 'tab_id', 'tabs', 'output',
    'for', 'in', 'if', 'else', 'use', 'entity_rules', 'resolves', 'as', 'checkpoint',
    'compute', 'ensure', 'with', 'input', 'true', 'false', 'null',
    'fill', 'type', 'select', 'click', 'wait', 'snapshot', 'form', 'table', 'field', 'action', 'filter',
]);

const languageDiagnostic = (diagnostic: LanguageDiagnostic): SourceEditorDiagnostic => ({
    severity: diagnostic.severity,
    message: diagnostic.message,
    ...(diagnostic.range === undefined ? {} : {
        line: diagnostic.range.start.row + 1,
        column: diagnostic.range.start.column + 1,
    }),
});

const rangeContains = (range: Readonly<{startOffset: number; endOffset: number}>, offset: number): boolean =>
    offset >= range.startOffset && offset <= range.endOffset;

const mergeDiagnostics = (
    syntax: readonly SourceEditorDiagnostic[],
    authoritative: readonly SourceEditorDiagnostic[],
): readonly SourceEditorDiagnostic[] => {
    const seen = new Set<string>();
    return [...syntax, ...authoritative].filter((diagnostic) => {
        const key = diagnosticIdentity(diagnostic);
        if (seen.has(key)) {return false;}
        seen.add(key);
        return true;
    });
};

const syntaxDecorations = (state: EditorState): DecorationSet => {
    const ranges: Range<Decoration>[] = [];
    const source = state.doc.toString();
    const tokenRe = /#[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b[A-Za-z_][A-Za-z0-9_.-]*\b|\b\d+(?:\.\d+)?\b/gu;
    for (const match of source.matchAll(tokenRe)) {
        const token = match[0];
        const from = match.index;
        if (token.length === 0) {continue;}
        const className = token.startsWith('#')
            ? 'rpa-token--comment'
            : /^["']/u.test(token)
                ? 'rpa-token--string'
                : /^\d/u.test(token)
                    ? 'rpa-token--number'
                    : KEYWORDS.has(token)
                        ? 'rpa-token--keyword'
                        : 'rpa-token--identifier';
        ranges.push(Decoration.mark({class: className}).range(from, from + token.length));
    }
    return Decoration.set(ranges, true);
};

const syntaxField = StateField.define<DecorationSet>({
    create: syntaxDecorations,
    update: (value, transaction) => transaction.docChanged ? syntaxDecorations(transaction.state) : value,
    provide: (field) => EditorView.decorations.from(field),
});

type EditorUiState = Readonly<{
    currentLine: number | null;
    breakpointLines: ReadonlySet<number>;
    disabledBreakpointLines: ReadonlySet<number>;
    breakpointConditions: ReadonlyMap<number, string>;
}>;
const setEditorUi = StateEffect.define<EditorUiState>();
const languageRefresh = StateEffect.define<number>();

const createUiField = (initial: EditorUiState): StateField<EditorUiState> => StateField.define<EditorUiState>({
    create: () => initial,
    update: (value, transaction) => {
        for (const effect of transaction.effects) {
            if (effect.is(setEditorUi)) {value = effect.value;}
        }
        return value;
    },
    provide: (field) => EditorView.decorations.compute([field], (state) => {
        const current = state.field(field).currentLine;
        if (current === null || current < 1 || current > state.doc.lines) {return Decoration.none;}
        const line = state.doc.line(current);
        return Decoration.set([Decoration.line({
            class: 'rpa-editor-code-line--current',
            attributes: {
                'data-rpa-editor-current-instruction': 'true',
                'data-rpa-editor-line': String(current),
            },
        }).range(line.from)]);
    }),
});

class BreakpointMarker extends GutterMarker {
    constructor(
        readonly lineNumber: number,
        readonly active: boolean,
        readonly enabled: boolean,
        readonly condition: string | undefined,
        readonly onToggle?: (line: number, enabled: boolean) => void,
        readonly onSetEnabled?: (line: number, enabled: boolean) => void,
        readonly onEditCondition?: (line: number, condition?: string) => void,
        readonly onSetCondition?: (line: number, condition: string | null) => void,
        readonly diagnosticTone?: 'error' | 'warning',
        readonly diagnosticTitle?: string,
    ) {super();}

    eq(other: GutterMarker): boolean {
        return other instanceof BreakpointMarker
            && other.lineNumber === this.lineNumber
            && other.active === this.active
            && other.enabled === this.enabled
            && other.condition === this.condition
            && other.diagnosticTone === this.diagnosticTone
            && other.diagnosticTitle === this.diagnosticTitle;
    }

    toDOM(view: EditorView): Node {
        const button = view.dom.ownerDocument.createElement('button');
        button.type = 'button';
        button.className = `rpa-editor-breakpoint-slot${this.active ? ' rpa-editor-breakpoint-slot--active' : ''}${this.active && !this.enabled ? ' rpa-editor-breakpoint-slot--disabled' : ''}${this.active && this.condition ? ' rpa-editor-breakpoint-slot--conditional' : ''}`;
        button.dataset.rpaProductAction = `toggle-breakpoint:${String(this.lineNumber)}`;
        button.dataset.rpaEditorLine = String(this.lineNumber);
        if (this.active) {
            button.dataset.rpaEditorBreakpoint = this.enabled ? 'true' : 'disabled';
            button.dataset.rpaEditorBreakpointEnabled = this.enabled ? 'true' : 'false';
            if (this.condition) {button.dataset.rpaEditorBreakpointCondition = this.condition;}
        }
        if (this.diagnosticTone) {
            button.classList.add(`rpa-editor-diagnostic-glyph--${this.diagnosticTone}`);
            button.dataset.rpaEditorDiagnostic = this.diagnosticTone;
        }
        if (this.diagnosticTitle) {button.title = this.diagnosticTitle;}
        else if (this.condition) {button.title = `Breakpoint condition: ${this.condition}`;}
        button.setAttribute('aria-label', this.active
            ? `${this.condition ? 'Conditional b' : 'B'}reakpoint on line ${String(this.lineNumber)}; click to remove`
            : `Add breakpoint on line ${String(this.lineNumber)}`);
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.onToggle?.(this.lineNumber, !this.active);
        });
        button.addEventListener('contextmenu', (event: MouseEvent) => {
            event.stopPropagation();
            showContextMenu(button, event, this.active ? [
                {
                    label: this.enabled ? 'Disable Breakpoint' : 'Enable Breakpoint',
                    action: () => {this.onSetEnabled?.(this.lineNumber, !this.enabled);},
                    disabled: this.onSetEnabled === undefined,
                },
                {
                    label: this.condition ? 'Edit Condition…' : 'Add Condition…',
                    action: () => {this.onEditCondition?.(this.lineNumber, this.condition);},
                    disabled: this.onEditCondition === undefined,
                },
                ...(this.condition ? [{
                    label: 'Remove Condition',
                    action: () => {this.onSetCondition?.(this.lineNumber, null);},
                    disabled: this.onSetCondition === undefined,
                }] : []),
                {label: 'Remove Breakpoint', action: () => {this.onToggle?.(this.lineNumber, false);}},
            ] : [
                {label: 'Add Breakpoint', action: () => {this.onToggle?.(this.lineNumber, true);}},
            ]);
        });
        return button;
    }
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, max));

export const createSourceEditor = (options: SourceEditorOptions): SourceEditorHandle => {
    const shell = el('div', 'rpa-editor-shell rpa-editor-shell--codemirror');
    const codeLens = el('div', 'rpa-editor-codelens');
    for (const action of options.actions ?? []) {codeLens.append(action);}
    const problemsAction = document.createElement('button');
    problemsAction.type = 'button';
    problemsAction.className = 'rpa-editor-action';
    problemsAction.dataset.rpaProductAction = 'editor-problems';
    problemsAction.setAttribute('aria-label', 'Problems');
    problemsAction.append(productIcon('warning'));
    const outlineAction = document.createElement('button');
    outlineAction.type = 'button';
    outlineAction.className = 'rpa-editor-action';
    outlineAction.dataset.rpaProductAction = 'editor-outline';
    outlineAction.setAttribute('aria-label', 'Outline');
    outlineAction.append(productIcon('procedure'));
    codeLens.append(problemsAction, outlineAction);

    const breadcrumb = el('nav', 'rpa-editor-breadcrumb');
    breadcrumb.dataset.rpaEditorBreadcrumb = 'true';
    breadcrumb.setAttribute('aria-label', 'Code breadcrumbs');
    breadcrumb.hidden = true;

    const editorHost = el('div', 'rpa-editor-cm');
    const notice = el('div', 'rpa-editor-global-diagnostics');
    notice.hidden = true;

    const renameBox = el('div', 'rpa-editor-rename');
    renameBox.hidden = true;
    const renameLabel = el('span', 'rpa-editor-rename-label', ['Rename']);
    const renameInput = document.createElement('input');
    renameInput.type = 'text';
    renameInput.className = 'rpa-editor-rename-input';
    renameInput.dataset.rpaProductField = 'language-rename';
    renameInput.setAttribute('aria-label', 'Rename symbol');
    renameBox.append(renameLabel, renameInput);

    const findBox = el('div', 'rpa-editor-find');
    findBox.hidden = true;
    const findRow = el('div', 'rpa-editor-find-row');
    const findInput = document.createElement('input');
    findInput.type = 'text';
    findInput.className = 'rpa-editor-find-input';
    findInput.dataset.rpaProductField = 'editor-find';
    findInput.setAttribute('aria-label', 'Find');
    const findStatus = el('span', 'rpa-editor-find-status');
    const previousMatch = document.createElement('button');
    previousMatch.type = 'button';
    previousMatch.className = 'rpa-editor-find-action';
    previousMatch.dataset.rpaProductAction = 'find-previous';
    previousMatch.setAttribute('aria-label', 'Previous match');
    previousMatch.textContent = '↑';
    const nextMatch = document.createElement('button');
    nextMatch.type = 'button';
    nextMatch.className = 'rpa-editor-find-action';
    nextMatch.dataset.rpaProductAction = 'find-next';
    nextMatch.setAttribute('aria-label', 'Next match');
    nextMatch.textContent = '↓';
    const closeFind = document.createElement('button');
    closeFind.type = 'button';
    closeFind.className = 'rpa-editor-find-action';
    closeFind.dataset.rpaProductAction = 'find-close';
    closeFind.setAttribute('aria-label', 'Close Find');
    closeFind.textContent = '×';
    findRow.append(findInput, findStatus, previousMatch, nextMatch, closeFind);

    const replaceRow = el('div', 'rpa-editor-find-row rpa-editor-replace-row');
    replaceRow.hidden = true;
    const replaceInput = document.createElement('input');
    replaceInput.type = 'text';
    replaceInput.className = 'rpa-editor-find-input';
    replaceInput.dataset.rpaProductField = 'editor-replace';
    replaceInput.setAttribute('aria-label', 'Replace');
    const replaceCurrent = document.createElement('button');
    replaceCurrent.type = 'button';
    replaceCurrent.className = 'rpa-editor-find-action rpa-editor-find-action--text';
    replaceCurrent.dataset.rpaProductAction = 'replace-current';
    replaceCurrent.textContent = 'Replace';
    const replaceAll = document.createElement('button');
    replaceAll.type = 'button';
    replaceAll.className = 'rpa-editor-find-action rpa-editor-find-action--text';
    replaceAll.dataset.rpaProductAction = 'replace-all';
    replaceAll.textContent = 'All';
    replaceRow.append(replaceInput, replaceCurrent, replaceAll);
    findBox.append(findRow, replaceRow);

    const breakpointConditionBox = el('div', 'rpa-editor-breakpoint-condition');
    breakpointConditionBox.hidden = true;
    const breakpointConditionLabel = el('span', 'rpa-editor-breakpoint-condition-label');
    const breakpointConditionInput = document.createElement('input');
    breakpointConditionInput.type = 'text';
    breakpointConditionInput.className = 'rpa-editor-breakpoint-condition-input';
    breakpointConditionInput.dataset.rpaProductField = 'breakpoint-condition';
    breakpointConditionInput.setAttribute('aria-label', 'Breakpoint condition');
    breakpointConditionInput.autocomplete = 'off';
    breakpointConditionInput.spellcheck = false;
    const breakpointConditionApply = document.createElement('button');
    breakpointConditionApply.type = 'button';
    breakpointConditionApply.className = 'rpa-editor-find-action';
    breakpointConditionApply.dataset.rpaProductAction = 'apply-breakpoint-condition';
    breakpointConditionApply.setAttribute('aria-label', 'Apply breakpoint condition');
    breakpointConditionApply.append(productIcon('check'));
    const breakpointConditionClose = document.createElement('button');
    breakpointConditionClose.type = 'button';
    breakpointConditionClose.className = 'rpa-editor-find-action';
    breakpointConditionClose.dataset.rpaProductAction = 'close-breakpoint-condition';
    breakpointConditionClose.setAttribute('aria-label', 'Close breakpoint condition');
    breakpointConditionClose.append(productIcon('close'));
    breakpointConditionBox.append(
        breakpointConditionLabel,
        breakpointConditionInput,
        breakpointConditionApply,
        breakpointConditionClose,
    );

    type AuxiliaryView = 'problems' | 'outline';
    let auxiliaryView: AuxiliaryView | null = null;
    const auxiliary = el('section', 'rpa-editor-auxiliary');
    auxiliary.hidden = true;
    const auxiliaryHeader = el('div', 'rpa-editor-auxiliary-header');
    const auxiliaryTitle = el('span', 'rpa-editor-auxiliary-title');
    const auxiliaryClose = document.createElement('button');
    auxiliaryClose.type = 'button';
    auxiliaryClose.className = 'rpa-editor-find-action';
    auxiliaryClose.dataset.rpaProductAction = 'editor-auxiliary-close';
    auxiliaryClose.setAttribute('aria-label', 'Close editor panel');
    auxiliaryClose.textContent = '×';
    auxiliaryHeader.append(auxiliaryTitle, auxiliaryClose);
    const auxiliaryBody = el('div', 'rpa-editor-auxiliary-body');
    auxiliary.append(auxiliaryHeader, auxiliaryBody);

    shell.append(codeLens, breadcrumb, editorHost, notice, renameBox, findBox, breakpointConditionBox, auxiliary);

    let authoritativeDiagnostics: readonly SourceEditorDiagnostic[] = options.diagnostics ?? [];
    let syntaxDiagnostics: readonly SourceEditorDiagnostic[] = [];
    let currentDiagnostics: readonly SourceEditorDiagnostic[] = authoritativeDiagnostics;
    let languageSnapshot: LanguageSnapshot | null = null;
    let languageSnapshotSource: string | null = null;
    let languageRevision = 0;
    let folds: readonly FoldingRange[] = [];
    let currentLine = options.currentLine ?? null;
    let breakpointLines = new Set(options.breakpointLines ?? []);
    let disabledBreakpointLines = new Set(options.disabledBreakpointLines ?? []);
    let breakpointConditions = new Map(options.breakpointConditions ?? []);
    let keybindings = options.keybindings ?? defaultKeybindings();
    let breakpointConditionLine: number | null = null;
    let explicitNotice: Readonly<{message: string; tone: 'error' | 'warning' | 'info'}> | null = null;
    let validationTimer: ReturnType<typeof setTimeout> | null = null;
    let languageTimer: ReturnType<typeof setTimeout> | null = null;
    let autoCompleteAfterLanguage = false;
    let renameOffset: number | null = null;

    const symbolRangeAt = (offset: number) => {
        const symbol = languageSnapshot?.symbols.find((candidate) =>
            rangeContains(candidate.definition, offset)
            || candidate.references.some((reference) => rangeContains(reference, offset)));
        if (!symbol) {return null;}
        const range = rangeContains(symbol.definition, offset)
            ? symbol.definition
            : symbol.references.find((reference) => rangeContains(reference, offset)) ?? symbol.definition;
        return {symbol, range};
    };

    const symbolHover = hoverTooltip((_editorView, offset) => {
        const match = symbolRangeAt(offset);
        if (!match) {return null;}
        return {
            pos: match.range.startOffset,
            end: match.range.endOffset,
            above: true,
            create: () => {
                const dom = document.createElement('div');
                dom.className = 'rpa-editor-symbol-hover';
                dom.dataset.rpaEditorSymbolHover = match.symbol.name;
                dom.append(
                    el('strong', 'rpa-editor-symbol-hover-name', [match.symbol.name]),
                    el('span', 'rpa-editor-symbol-hover-meta', [
                        `${match.symbol.kind.replace('_', ' ')} · definition Ln ${String(match.symbol.definition.start.row + 1)} · ${String(match.symbol.references.length)} reference${match.symbol.references.length === 1 ? '' : 's'}`,
                    ]),
                );
                return {dom};
            },
        };
    }, {hoverTime: 250, hideOnChange: 'touch'});

    const renderBreadcrumb = (editorView: EditorView): void => {
        breadcrumb.replaceChildren();
        if (!languageSnapshot || languageSnapshotSource !== editorView.state.doc.toString()) {
            breadcrumb.hidden = true;
            return;
        }
        const items = languageSnapshot.breadcrumbsAt(editorView.state.selection.main.head);
        breadcrumb.hidden = items.length === 0;
        items.forEach((item, index) => {
            if (index > 0) {
                const separator = el('span', 'rpa-editor-breadcrumb-separator', ['›']);
                separator.setAttribute('aria-hidden', 'true');
                breadcrumb.append(separator);
            }
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'rpa-editor-breadcrumb-item';
            button.dataset.rpaEditorBreadcrumbKind = item.kind;
            button.dataset.rpaProductAction = `editor-breadcrumb:${item.kind}:${String(index)}`;
            const localizedLabel = item.label === 'Program' ? t('editor.breadcrumb.program') : item.label;
            button.textContent = localizedLabel;
            button.setAttribute('aria-label', `${localizedLabel}, line ${String(item.range.start.row + 1)}`);
            button.addEventListener('click', () => {selectRange(item.range);});
            breadcrumb.append(button);
        });
    };

    const reportSelection = (editorView: EditorView): void => {
        const selection = editorView.state.selection.main;
        renderBreadcrumb(editorView);
        options.onSelectionChange?.({
            startLine: editorView.state.doc.lineAt(selection.from).number,
            endLine: editorView.state.doc.lineAt(selection.to).number,
            empty: selection.empty,
        });
    };

    function closeBreakpointCondition(returnFocus = true): void {
        breakpointConditionLine = null;
        breakpointConditionBox.hidden = true;
        breakpointConditionInput.value = '';
        if (returnFocus) {view.focus();}
    }

    function applyBreakpointCondition(): void {
        const line = breakpointConditionLine;
        if (line === null) {return;}
        const condition = breakpointConditionInput.value.trim();
        closeBreakpointCondition(false);
        options.onSetBreakpointCondition?.(line, condition || null);
        view.focus();
    }

    function openBreakpointCondition(line: number, condition?: string): void {
        breakpointConditionLine = line;
        breakpointConditionLabel.textContent = `Breakpoint · Ln ${String(line)}`;
        breakpointConditionInput.value = condition ?? '';
        breakpointConditionBox.hidden = false;
        breakpointConditionInput.focus({preventScroll: true});
        breakpointConditionInput.select();
    }

    breakpointConditionApply.addEventListener('click', applyBreakpointCondition);
    breakpointConditionClose.addEventListener('click', () => {closeBreakpointCondition();});
    breakpointConditionInput.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter') {event.preventDefault(); applyBreakpointCondition();}
        else if (event.key === 'Escape') {event.preventDefault(); closeBreakpointCondition();}
    });

    const uiField = createUiField({currentLine, breakpointLines, disabledBreakpointLines, breakpointConditions});
    const externalSource = Annotation.define<boolean>();

    const foldRangeForLine = (editorState: EditorState, lineStart: number): {from: number; to: number} | null => {
        const startRow = editorState.doc.lineAt(lineStart).number - 1;
        const range = folds.find((candidate) => candidate.startRow === startRow && candidate.endRow > candidate.startRow);
        if (!range) {return null;}
        const first = editorState.doc.line(range.startRow + 1);
        const last = editorState.doc.line(clamp(range.endRow + 1, 1, editorState.doc.lines));
        return last.to > first.to ? {from: first.to, to: last.to} : null;
    };

    const breakpointGutter = gutter({
        class: 'rpa-editor-breakpoint-gutter',
        renderEmptyElements: true,
        lineMarker: (editorView, line) => {
            const lineNumber = editorView.state.doc.lineAt(line.from).number;
            const ui = editorView.state.field(uiField);
            const lineDiagnostics = currentDiagnostics.filter((diagnostic) => diagnostic.line === lineNumber);
            const diagnosticTone = lineDiagnostics.some((diagnostic) => diagnostic.severity === 'error')
                ? 'error' as const
                : lineDiagnostics.some((diagnostic) => diagnostic.severity === 'warning')
                    ? 'warning' as const
                    : undefined;
            const diagnosticTitle = lineDiagnostics.length === 0
                ? undefined
                : lineDiagnostics.map((diagnostic) => diagnostic.message).join('\n');
            return new BreakpointMarker(
                lineNumber,
                ui.breakpointLines.has(lineNumber),
                !ui.disabledBreakpointLines.has(lineNumber),
                ui.breakpointConditions.get(lineNumber),
                options.onToggleBreakpoint,
                options.onSetBreakpointEnabled,
                (targetLine, condition) => {openBreakpointCondition(targetLine, condition);},
                options.onSetBreakpointCondition,
                diagnosticTone,
                diagnosticTitle,
            );
        },
        lineMarkerChange: (update) => update.docChanged || update.transactions.some((transaction) =>
            transaction.effects.some((effect) => effect.is(setEditorUi))),
    });

    const languageCompletionSource = (context: CompletionContext): CompletionResult | null => {
        if (!languageSnapshot || languageSnapshotSource !== context.state.doc.toString()) {return null;}
        const word = context.matchBefore(/[A-Za-z_][A-Za-z0-9_.]*$/u);
        if (!context.explicit && (!word || word.from === word.to)) {return null;}
        const options: Completion[] = languageSnapshot.completionsAt(context.pos).map((item) => ({
            label: item.label,
            detail: item.detail,
            type: item.kind === 'keyword'
                ? 'keyword'
                : item.kind === 'operator'
                    ? 'function'
                    : item.kind === 'builtin'
                        ? 'constant'
                        : 'variable',
            ...(item.apply === undefined ? {} : {apply: item.apply}),
        }));
        return options.length === 0 ? null : {
            from: word?.from ?? context.pos,
            options,
        };
    };

    const syncCompletionState = (editorView: EditorView): void => {
        const status = completionStatus(editorView.state);
        editorView.contentDOM.dataset.rpaEditorCompletionState = status ?? 'closed';
        editorView.contentDOM.dataset.rpaEditorCompletionCount = String(currentCompletions(editorView.state).length);
        editorView.contentDOM.setAttribute('aria-expanded', status === 'active' ? 'true' : 'false');
    };

    const theme = EditorView.theme({
        '&': {height: '100%', backgroundColor: '#1e1e1e', color: '#d4d4d4'},
        '.cm-scroller': {
            overflow: 'auto',
            fontFamily: "'JetBrainsMono Nerd Font Mono', 'CaskaydiaCove Nerd Font Mono', 'JetBrains Mono', 'Cascadia Mono', monospace",
            fontSize: '13px',
            lineHeight: '20px',
        },
        '.cm-content': {padding: '8px 18px 40px 6px', caretColor: '#aeafad'},
        '.cm-line': {padding: '0'},
        '.cm-gutters': {backgroundColor: '#1e1e1e', color: '#858585', border: 'none'},
        '.cm-lineNumbers .cm-gutterElement': {minWidth: '34px', padding: '0 8px 0 2px'},
        '.cm-foldGutter .cm-gutterElement': {width: '14px', padding: '0', color: '#858585'},
        '.rpa-editor-breakpoint-gutter .cm-gutterElement': {width: '16px', padding: '0'},
        '.cm-selectionBackground': {backgroundColor: 'rgba(0,122,204,.55) !important'},
        '&.cm-focused': {outline: 'none'},
        '.cm-foldPlaceholder': {border: '0', backgroundColor: '#2a2d2e', color: '#b7b7b7'},
    }, {dark: true});

    function scheduleLanguage(source: string, delay = 90): void {
        if (!options.languageService) {return;}
        if (languageTimer !== null) {clearTimeout(languageTimer);}
        languageTimer = setTimeout(() => {analyzeLanguage(source);}, delay);
    }

    function scheduleValidation(source: string): void {
        if (!options.requestValidation && !options.validate) {return;}
        if (validationTimer !== null) {clearTimeout(validationTimer);}
        validationTimer = setTimeout(() => {
            if (view.state.doc.toString() !== source) {return;}
            if (options.requestValidation) {
                options.requestValidation(source);
                return;
            }
            void options.validate?.(source).then((diagnostics) => {
                if (view.state.doc.toString() !== source) {return;}
                setDiagnostics(diagnostics);
            }).catch(() => undefined);
        }, 320);
    }

    const placeholderCompartment = new Compartment();
    let currentPlaceholder: string | null = options.placeholder ?? null;

    const state = EditorState.create({
        doc: options.source,
        extensions: [
            EditorState.tabSize.of(4),
            EditorState.allowMultipleSelections.of(true),
            EditorView.lineWrapping,
            drawSelection(),
            lineNumbers(),
            breakpointGutter,
            codeFolding({placeholderText: ' … '}),
            foldService.of((editorState, lineStart) => foldRangeForLine(editorState, lineStart)),
            foldGutter({
                openText: '⌄',
                closedText: '›',
                foldingChanged: (update) => update.transactions.some((transaction) =>
                    transaction.effects.some((effect) => effect.is(languageRefresh))),
            }),
            history({minDepth: 200}),
            autocompletion({override: [languageCompletionSource], activateOnTyping: false}),
            keymap.of([indentWithTab, ...completionKeymap, ...defaultKeymap, ...historyKeymap, ...foldKeymap]),
            placeholderCompartment.of(currentPlaceholder ? cmPlaceholder(currentPlaceholder) : []),
            syntaxField,
            uiField,
            symbolHover,
            theme,
            EditorView.domEventHandlers({
                mousedown: (event, editorView) => {
                    if (!(event.ctrlKey || event.metaKey) || event.button !== 0 || !languageSnapshot) {return false;}
                    const offset = editorView.posAtCoords({x: event.clientX, y: event.clientY})
                        ?? editorView.state.selection.main.head;
                    const definition = languageSnapshot.definitionAt(offset);
                    if (!definition) {return false;}
                    event.preventDefault();
                    selectRange(definition);
                    return true;
                },
                blur: () => {
                    autoCompleteAfterLanguage = false;
                    return false;
                },
            }),
            EditorView.contentAttributes.of({
                'aria-label': options.ariaLabel,
                'aria-autocomplete': 'list',
                'aria-expanded': 'false',
                'data-rpa-product-field': options.field,
                spellcheck: 'false',
            }),
            EditorView.updateListener.of((update) => {
                syncCompletionState(update.view);
                if (update.selectionSet) {reportSelection(update.view);}
                if (!update.docChanged) {return;}
                const source = update.state.doc.toString();
                const external = update.transactions.some((transaction) => transaction.annotation(externalSource) === true);
                autoCompleteAfterLanguage = !external && update.transactions.some((transaction) => transaction.isUserEvent('input.type'));
                if (!external) {options.onInput(source);}
                scheduleLanguage(source);
                scheduleValidation(source);
            }),
        ],
    });
    const view = new EditorView({state, parent: editorHost});
    syncCompletionState(view);
    reportSelection(view);
    queueMicrotask(() => {
        const root = shell.getRootNode();
        if (root.nodeType === 11) {view.setRoot(root as ShadowRoot);}
    });

    const input = view.contentDOM as SourceEditorInputElement;
    input.classList.add('rpa-editor-input');

    const setSelectionRange = (start: number, end: number): void => {
        const length = view.state.doc.length;
        const anchor = clamp(start, 0, length);
        const head = clamp(end, anchor, length);
        view.dispatch({selection: {anchor, head}, scrollIntoView: true});
    };
    Object.defineProperties(input, {
        value: {
            configurable: true,
            get: () => view.state.doc.toString(),
            set: (source: string) => {
                const current = view.state.doc.toString();
                if (source === current) {return;}
                const selection = view.state.selection.main;
                view.dispatch({
                    changes: {from: 0, to: current.length, insert: source},
                    selection: {
                        anchor: Math.min(selection.anchor, source.length),
                        head: Math.min(selection.head, source.length),
                    },
                    annotations: isolateHistory.of('full'),
                });
            },
        },
        selectionStart: {
            configurable: true,
            get: () => view.state.selection.main.from,
            set: (value: number) => {setSelectionRange(value, Math.max(value, view.state.selection.main.to));},
        },
        selectionEnd: {
            configurable: true,
            get: () => view.state.selection.main.to,
            set: (value: number) => {setSelectionRange(view.state.selection.main.from, value);},
        },
        scrollTop: {
            configurable: true,
            get: () => view.scrollDOM.scrollTop,
            set: (value: number) => {view.scrollDOM.scrollTop = value;},
        },
        scrollLeft: {
            configurable: true,
            get: () => view.scrollDOM.scrollLeft,
            set: (value: number) => {view.scrollDOM.scrollLeft = value;},
        },
    });
    input.setSelectionRange = setSelectionRange;

    type Match = Readonly<{start: number; end: number}>;
    const findMatches = (): Match[] => {
        const query = findInput.value;
        const source = view.state.doc.toString();
        if (!query) {return [];}
        const matches: Match[] = [];
        let start = 0;
        while (start <= source.length) {
            const index = source.indexOf(query, start);
            if (index < 0) {break;}
            matches.push({start: index, end: index + query.length});
            start = index + query.length;
        }
        return matches;
    };

    const selectedMatchIndex = (matches: readonly Match[]): number => {
        const selection = view.state.selection.main;
        return matches.findIndex((match) => match.start === selection.from && match.end === selection.to);
    };

    const syncFindStatus = (): void => {
        const matches = findMatches();
        if (!findInput.value) {findStatus.textContent = ''; return;}
        if (matches.length === 0) {findStatus.textContent = 'No results'; return;}
        const current = selectedMatchIndex(matches);
        findStatus.textContent = `${String(current < 0 ? 1 : current + 1)} / ${String(matches.length)}`;
    };

    const selectMatch = (direction: 1 | -1): void => {
        const matches = findMatches();
        if (matches.length === 0) {syncFindStatus(); return;}
        const selection = view.state.selection.main;
        const current = selectedMatchIndex(matches);
        let index: number;
        if (current >= 0) {
            index = (current + direction + matches.length) % matches.length;
        } else if (direction > 0) {
            const next = matches.findIndex((match) => match.start >= selection.to);
            index = next < 0 ? 0 : next;
        } else {
            index = -1;
            for (let candidate = matches.length - 1; candidate >= 0; candidate -= 1) {
                if ((matches[candidate]?.end ?? 0) <= selection.from) {index = candidate; break;}
            }
            if (index < 0) {index = matches.length - 1;}
        }
        const match = matches.at(index);
        if (!match) {return;}
        setSelectionRange(match.start, match.end);
        syncFindStatus();
    };

    const openFind = (replace: boolean): void => {
        findBox.hidden = false;
        replaceRow.hidden = !replace;
        const selection = view.state.selection.main;
        const selected = view.state.doc.sliceString(selection.from, selection.to);
        if (selected && !selected.includes('\n')) {findInput.value = selected;}
        findInput.focus({preventScroll: true});
        findInput.select();
        syncFindStatus();
    };

    const hideFind = (): void => {
        findBox.hidden = true;
        view.focus();
    };

    const diagnosticPosition = (diagnostic: SourceEditorDiagnostic): {from: number; to: number} => {
        if (diagnostic.line === undefined || diagnostic.line < 1 || diagnostic.line > view.state.doc.lines) {
            return {from: 0, to: Math.min(1, view.state.doc.length)};
        }
        const line = view.state.doc.line(diagnostic.line);
        const from = clamp(line.from + (diagnostic.column ?? 1) - 1, line.from, line.to);
        return {from, to: Math.min(line.to, from + 1)};
    };

    const syncCodeMirrorDiagnostics = (): void => {
        const diagnostics: CodeMirrorDiagnostic[] = currentDiagnostics.map((diagnostic) => {
            const position = diagnosticPosition(diagnostic);
            return {
                from: position.from,
                to: position.to,
                severity: diagnostic.severity,
                message: diagnostic.message,
            };
        });
        view.dispatch(setCodeMirrorDiagnostics(view.state, diagnostics));
    };

    const offsetAt = (lineNumber: number, column = 1): number => {
        const line = view.state.doc.line(clamp(lineNumber, 1, view.state.doc.lines));
        return clamp(line.from + column - 1, line.from, line.to);
    };

    const selectRange = (range: Readonly<{startOffset: number; endOffset: number}>): void => {
        view.focus();
        setSelectionRange(range.startOffset, range.endOffset);
    };

    const goToDefinition = (): void => {
        const definition = languageSnapshot?.definitionAt(view.state.selection.main.from);
        if (definition) {selectRange(definition);}
    };

    const goToNextReference = (): void => {
        const selection = view.state.selection.main;
        const references = languageSnapshot?.referencesAt(selection.from) ?? [];
        const next = references.find((range) => range.startOffset > selection.from) ?? references.at(0);
        if (next) {selectRange(next);}
    };

    const expandSelection = (): void => {
        const snapshot = languageSnapshot;
        if (!snapshot) {return;}
        const selection = view.state.selection.main;
        const next = snapshot.selectionRangesAt(selection.from).find((range) =>
            range.startOffset <= selection.from
            && range.endOffset >= selection.to
            && (range.startOffset < selection.from || range.endOffset > selection.to));
        if (next) {selectRange(next);}
    };

    type AuxiliaryFocusTarget = Readonly<{view: AuxiliaryView; key: string}>;
    const captureAuxiliaryFocus = (): AuxiliaryFocusTarget | null => {
        if (auxiliaryView === null) {return null;}
        const active = (shell.getRootNode() as Document | ShadowRoot).activeElement;
        if (!(active instanceof HTMLElement) || !auxiliaryBody.contains(active)) {return null;}
        const row = active.closest<HTMLElement>('[data-rpa-editor-aux-key]');
        const key = row?.dataset.rpaEditorAuxKey;
        return key ? {view: auxiliaryView, key} : null;
    };
    const restoreAuxiliaryFocus = (target: AuxiliaryFocusTarget | null): void => {
        if (target?.view !== auxiliaryView) {return;}
        const row = Array.from(auxiliaryBody.querySelectorAll<HTMLElement>('[data-rpa-editor-aux-key]'))
            .find((candidate) => candidate.dataset.rpaEditorAuxKey === target.key);
        if (row) {
            row.focus({preventScroll: true});
            return;
        }
        (target.view === 'problems' ? problemsAction : outlineAction).focus({preventScroll: true});
    };
    const problemFocusBase = (diagnostic: SourceEditorDiagnostic): string => diagnosticIdentity(diagnostic);

    const renderAuxiliary = (): void => {
        const focusTarget = captureAuxiliaryFocus();
        problemsAction.title = currentDiagnostics.length === 0
            ? 'Problems'
            : `Problems (${String(currentDiagnostics.length)})`;
        outlineAction.title = languageSnapshot === null
            ? 'Outline'
            : `Outline (${String(languageSnapshot.symbols.length)})`;
        problemsAction.classList.toggle('rpa-editor-action--active', auxiliaryView === 'problems');
        outlineAction.classList.toggle('rpa-editor-action--active', auxiliaryView === 'outline');
        auxiliary.hidden = auxiliaryView === null;
        auxiliaryBody.replaceChildren();
        if (auxiliaryView === null) {return;}
        if (auxiliaryView === 'problems') {
            auxiliaryTitle.textContent = `Problems · ${String(currentDiagnostics.length)}`;
            if (currentDiagnostics.length === 0) {
                auxiliaryBody.append(el('div', 'rpa-editor-auxiliary-empty', ['No problems in this buffer.']));
                restoreAuxiliaryFocus(focusTarget);
                return;
            }
            const occurrences = new Map<string, number>();
            currentDiagnostics.forEach((diagnostic, index) => {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'rpa-editor-auxiliary-row';
                row.dataset.rpaProductAction = `editor-problem:${String(index)}`;
                const base = problemFocusBase(diagnostic);
                const occurrence = occurrences.get(base) ?? 0;
                occurrences.set(base, occurrence + 1);
                row.dataset.rpaEditorAuxKey = `problem:${base}:${String(occurrence)}`;
                const location = diagnostic.line === undefined
                    ? 'Buffer'
                    : `Ln ${String(diagnostic.line)}, Col ${String(diagnostic.column ?? 1)}`;
                row.append(
                    productIcon(diagnostic.severity === 'error' ? 'error' : 'warning'),
                    el('span', 'rpa-editor-auxiliary-message', [diagnostic.message]),
                    el('span', 'rpa-editor-auxiliary-location', [location]),
                );
                row.addEventListener('click', () => {
                    if (diagnostic.line === undefined) {return;}
                    const offset = offsetAt(diagnostic.line, diagnostic.column ?? 1);
                    view.focus();
                    setSelectionRange(offset, Math.min(offset + 1, view.state.doc.length));
                });
                auxiliaryBody.append(row);
            });
            restoreAuxiliaryFocus(focusTarget);
            return;
        }
        const symbols = languageSnapshot?.symbols ?? [];
        auxiliaryTitle.textContent = `Outline · ${String(symbols.length)}`;
        if (symbols.length === 0) {
            auxiliaryBody.append(el('div', 'rpa-editor-auxiliary-empty', ['No symbols in this buffer.']));
            restoreAuxiliaryFocus(focusTarget);
            return;
        }
        for (const symbol of symbols) {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'rpa-editor-auxiliary-row';
            row.dataset.rpaProductAction = `editor-symbol:${symbol.id}`;
            row.dataset.rpaEditorAuxKey = `symbol:${symbol.id}`;
            row.append(
                productIcon(symbol.kind === 'output' ? 'run' : 'script'),
                el('span', 'rpa-editor-auxiliary-message', [symbol.name]),
                el('span', 'rpa-editor-auxiliary-location', [
                    `${symbol.kind.replace('_', ' ')} · Ln ${String(symbol.definition.start.row + 1)}`,
                ]),
            );
            row.addEventListener('click', () => {selectRange(symbol.definition);});
            auxiliaryBody.append(row);
        }
        restoreAuxiliaryFocus(focusTarget);
    };

    const syncNotice = (): void => {
        const unanchored = currentDiagnostics.filter((diagnostic) => diagnostic.line === undefined);
        notice.replaceChildren();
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
        notice.title = explicitNotice
            ? explicitNotice.message
            : unanchored.map((diagnostic) => diagnostic.message).join('\n');
    };

    const syncDiagnostics = (): void => {
        currentDiagnostics = mergeDiagnostics(syntaxDiagnostics, authoritativeDiagnostics);
        syncCodeMirrorDiagnostics();
        updateUi();
        syncNotice();
        renderAuxiliary();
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

    const analyzeLanguage = (source: string): void => {
        const service = options.languageService;
        if (!service) {return;}
        const revision = ++languageRevision;
        void service.then((language) => language.analyze(source)).then((snapshot) => {
            if (revision !== languageRevision || view.state.doc.toString() !== source) {return;}
            languageSnapshot = snapshot;
            languageSnapshotSource = source;
            folds = snapshot.folds;
            syntaxDiagnostics = options.languageDiagnostics === false ? [] : snapshot.diagnostics.map(languageDiagnostic);
            view.dispatch({effects: languageRefresh.of(revision)});
            syncDiagnostics();
            renderBreadcrumb(view);
            if (autoCompleteAfterLanguage && view.hasFocus) {
                autoCompleteAfterLanguage = false;
                startCompletion(view);
            }
        }).catch(() => undefined);
    };

    const startRename = (): void => {
        const snapshot = languageSnapshot;
        if (!snapshot) {return;}
        const offset = view.state.selection.main.from;
        const definition = snapshot.definitionAt(offset);
        if (!definition) {return;}
        renameOffset = offset;
        renameInput.value = view.state.doc.sliceString(definition.startOffset, definition.endOffset);
        renameBox.hidden = false;
        renameInput.focus({preventScroll: true});
        renameInput.select();
    };

    const executeCommand = (command: SourceEditorCommand): boolean => {
        if (languageSnapshot === null) {return false;}
        if (command === 'goToDefinition') {goToDefinition(); return true;}
        if (command === 'findReferences') {goToNextReference(); return true;}
        if (command === 'renameSymbol') {startRename(); return true;}
        expandSelection();
        return true;
    };

    const finishRename = (): void => {
        if (renameOffset === null || !languageSnapshot) {return;}
        const name = renameInput.value.trim();
        const edits = languageSnapshot.renameAt(renameOffset, name);
        if (edits.length === 0) {
            setNotice('Rename requires a valid local symbol name.', 'warning');
            return;
        }
        const target = edits[0]?.range.startOffset ?? 0;
        view.dispatch({
            changes: edits.map((edit) => ({
                from: edit.range.startOffset,
                to: edit.range.endOffset,
                insert: edit.text,
            })),
            selection: {anchor: target, head: target + name.length},
            scrollIntoView: true,
        });
        renameBox.hidden = true;
        renameOffset = null;
        view.focus();
    };

    findInput.addEventListener('input', () => {
        const matches = findMatches();
        const selection = view.state.selection.main;
        const first = matches.find((match) => match.start >= selection.to) ?? matches.at(0);
        if (first) {setSelectionRange(first.start, first.end);}
        syncFindStatus();
    });
    findInput.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            selectMatch(event.shiftKey ? -1 : 1);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            hideFind();
        }
    });
    replaceInput.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            replaceCurrent.click();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            hideFind();
        }
    });
    previousMatch.addEventListener('click', () => {selectMatch(-1); findInput.focus({preventScroll: true});});
    nextMatch.addEventListener('click', () => {selectMatch(1); findInput.focus({preventScroll: true});});
    closeFind.addEventListener('click', hideFind);
    replaceCurrent.addEventListener('click', () => {
        if (!findInput.value) {return;}
        let matches = findMatches();
        let current = selectedMatchIndex(matches);
        if (current < 0) {
            selectMatch(1);
            matches = findMatches();
            current = selectedMatchIndex(matches);
        }
        const match = current < 0 ? undefined : matches[current];
        if (!match) {return;}
        const replacement = replaceInput.value;
        view.dispatch({
            changes: {from: match.start, to: match.end, insert: replacement},
            selection: {anchor: match.start + replacement.length},
            scrollIntoView: true,
        });
        syncFindStatus();
        replaceInput.focus({preventScroll: true});
    });
    replaceAll.addEventListener('click', () => {
        const matches = findMatches();
        if (!findInput.value || matches.length === 0) {syncFindStatus(); return;}
        const replacement = replaceInput.value;
        view.dispatch({
            changes: matches.map((match) => ({from: match.start, to: match.end, insert: replacement})),
            selection: {anchor: (matches[0]?.start ?? 0) + replacement.length},
            scrollIntoView: true,
        });
        syncFindStatus();
        replaceInput.focus({preventScroll: true});
    });
    renameInput.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            finishRename();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            renameBox.hidden = true;
            renameOffset = null;
            view.focus();
        }
    });
    problemsAction.addEventListener('click', () => {
        auxiliaryView = auxiliaryView === 'problems' ? null : 'problems';
        renderAuxiliary();
    });
    outlineAction.addEventListener('click', () => {
        auxiliaryView = auxiliaryView === 'outline' ? null : 'outline';
        renderAuxiliary();
    });
    auxiliaryClose.addEventListener('click', () => {
        auxiliaryView = null;
        renderAuxiliary();
        view.focus();
    });

    input.addEventListener('contextmenu', (event: MouseEvent) => {
        showContextMenu(input, event, [
            {label: 'Find', action: () => {openFind(false);}},
            {label: 'Replace', action: () => {openFind(true);}},
            {label: 'Problems', action: () => {auxiliaryView = 'problems'; renderAuxiliary();}},
            {label: 'Outline', action: () => {auxiliaryView = 'outline'; renderAuxiliary();}},
            {label: 'Go to Definition', action: goToDefinition, disabled: languageSnapshot === null},
            {label: 'Go to References', action: goToNextReference, disabled: languageSnapshot === null},
            {label: 'Rename Symbol', action: startRename, disabled: languageSnapshot === null},
        ]);
    });
    input.addEventListener('keydown', (event: KeyboardEvent) => {
        const command = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        if (command && key === 'f') {event.preventDefault(); openFind(false); return;}
        if (command && key === 'h') {event.preventDefault(); openFind(true); return;}
        if (event.key === 'F3' && !findBox.hidden) {event.preventDefault(); selectMatch(event.shiftKey ? -1 : 1); return;}
        if (matchesKeybinding(event, keybindings['editor.save']) && options.onSave) {
            event.preventDefault();
            void options.onSave(view.state.doc.toString());
            return;
        }
        if (matchesKeybinding(event, keybindings['editor.toggleBreakpoint']) && options.onToggleBreakpoint) {
            event.preventDefault();
            const line = view.state.doc.lineAt(view.state.selection.main.from).number;
            options.onToggleBreakpoint(line, !breakpointLines.has(line));
            return;
        }
        if (matchesKeybinding(event, keybindings['editor.rename'])) {event.preventDefault(); executeCommand('renameSymbol'); return;}
        if (matchesKeybinding(event, keybindings['editor.goToDefinition']) && languageSnapshot) {
            event.preventDefault();
            executeCommand('goToDefinition');
            return;
        }
        if (matchesKeybinding(event, keybindings['editor.findReferences']) && languageSnapshot) {
            event.preventDefault();
            executeCommand('findReferences');
            return;
        }
        if (event.altKey && event.shiftKey && event.key === 'ArrowRight' && languageSnapshot) {
            event.preventDefault();
            executeCommand('expandSelection');
        }
    });

    const setSource = (source: string): void => {
        const current = view.state.doc.toString();
        if (source === current) {return;}
        const selection = view.state.selection.main;
        const scrollTop = view.scrollDOM.scrollTop;
        const scrollLeft = view.scrollDOM.scrollLeft;
        view.dispatch({
            changes: {from: 0, to: current.length, insert: source},
            selection: {
                anchor: Math.min(selection.anchor, source.length),
                head: Math.min(selection.head, source.length),
            },
            annotations: externalSource.of(true),
        });
        view.scrollDOM.scrollTop = scrollTop;
        view.scrollDOM.scrollLeft = scrollLeft;
    };

    const updateUi = (): void => {
        view.dispatch({effects: setEditorUi.of({currentLine, breakpointLines, disabledBreakpointLines, breakpointConditions})});
    };
    const setCurrentLine = (line: number | null): void => {
        currentLine = line;
        updateUi();
    };
    const setBreakpoints = (
        lines: readonly number[],
        disabledLines: readonly number[] = [],
        conditions: ReadonlyMap<number, string> = new Map(),
    ): void => {
        breakpointLines = new Set(lines);
        disabledBreakpointLines = new Set(disabledLines.filter((line) => breakpointLines.has(line)));
        breakpointConditions = new Map([...conditions].filter(([line]) => breakpointLines.has(line)));
        updateUi();
    };
    const setKeybindings = (next: WorkbenchKeybindings): void => {keybindings = next;};
    const setPlaceholder = (text: string | null): void => {
        const normalized = text && text.length > 0 ? text : null;
        if (normalized === currentPlaceholder) {return;}
        currentPlaceholder = normalized;
        view.dispatch({
            effects: placeholderCompartment.reconfigure(normalized ? cmPlaceholder(normalized) : []),
        });
        renderBreadcrumb(view);
    };
    const revealRange = (start: number, end: number): void => {
        view.focus();
        setSelectionRange(start, end);
    };
    const destroy = (): void => {
        if (validationTimer !== null) {clearTimeout(validationTimer); validationTimer = null;}
        if (languageTimer !== null) {clearTimeout(languageTimer); languageTimer = null;}
        languageRevision += 1;
        closeCompletion(view);
        view.destroy();
    };

    currentDiagnostics = mergeDiagnostics(syntaxDiagnostics, authoritativeDiagnostics);
    syncDiagnostics();
    renderAuxiliary();
    scheduleLanguage(options.source, 0);
    scheduleValidation(options.source);

    return {
        root: shell,
        input,
        setSource,
        setDiagnostics,
        setCurrentLine,
        setBreakpoints,
        setNotice,
        setKeybindings,
        setPlaceholder,
        executeCommand,
        revealRange,
        destroy,
    };
};
