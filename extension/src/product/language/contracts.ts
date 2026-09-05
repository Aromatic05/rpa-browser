export type LanguagePoint = Readonly<{
    /** Zero-based line. */
    row: number;
    /** Zero-based UTF-16 column, matching textarea selection semantics. */
    column: number;
}>;

export type LanguageRange = Readonly<{
    /** UTF-16 offsets into the JavaScript source string. */
    startOffset: number;
    endOffset: number;
    start: LanguagePoint;
    end: LanguagePoint;
}>;

export type LanguageDiagnostic = Readonly<{
    severity: 'error' | 'warning';
    message: string;
    range?: LanguageRange;
}>;

export type LanguageSymbolKind = 'import_alias' | 'variable' | 'loop_variable' | 'output';

export type LanguageSymbol = Readonly<{
    id: string;
    name: string;
    kind: LanguageSymbolKind;
    definition: LanguageRange;
    references: readonly LanguageRange[];
}>;

export type FoldingRange = Readonly<{
    startRow: number;
    endRow: number;
}>;

export type LanguageBreadcrumbKind =
    | 'program'
    | 'if'
    | 'for'
    | 'let'
    | 'output'
    | 'ensure'
    | 'checkpoint'
    | 'action'
    | 'import';

/** Semantic AST path at the cursor. Labels are derived from Tree-sitter
 * fields, never by reparsing source text inside the UI. */
export type LanguageBreadcrumb = Readonly<{
    kind: LanguageBreadcrumbKind;
    label: string;
    range: LanguageRange;
}>;

export type LanguageCompletionKind = 'keyword' | 'symbol' | 'operator' | 'builtin';

export type LanguageCompletion = Readonly<{
    label: string;
    kind: LanguageCompletionKind;
    detail: string;
    apply?: string;
}>;

export type RenameEdit = Readonly<{
    range: LanguageRange;
    text: string;
}>;

export type LanguageSnapshot = Readonly<{
    diagnostics: readonly LanguageDiagnostic[];
    symbols: readonly LanguageSymbol[];
    folds: readonly FoldingRange[];
    definitionAt(offset: number): LanguageRange | null;
    referencesAt(offset: number): readonly LanguageRange[];
    renameAt(offset: number, newName: string): readonly RenameEdit[];
    selectionRangesAt(offset: number): readonly LanguageRange[];
    breadcrumbsAt(offset: number): readonly LanguageBreadcrumb[];
    completionsAt(offset: number): readonly LanguageCompletion[];
}>;

export type RpaLanguageService = Readonly<{
    analyze(source: string): Promise<LanguageSnapshot>;
    dispose(): void;
}>;
