import {Language, Parser, type Node as SyntaxNode, type Tree} from 'web-tree-sitter';
import type {
    FoldingRange,
    LanguageBreadcrumb,
    LanguageCompletion,
    LanguageDiagnostic,
    LanguagePoint,
    LanguageRange,
    LanguageSnapshot,
    LanguageSymbol,
    LanguageSymbolKind,
    RenameEdit,
    RpaLanguageService,
} from "@rpa/extension-contracts/language";

export type RpaLanguageAssets = Readonly<{
    runtimeWasm: string;
    languageWasm: string | URL | Uint8Array;
}>;

type MutableSymbol = {
    id: string;
    name: string;
    kind: LanguageSymbolKind;
    definition: LanguageRange;
    definitionOffset: number;
    scopeRange: LanguageRange;
    references: LanguageRange[];
};

type Scope = {
    parent: Scope | null;
    definitions: Map<string, MutableSymbol[]>;
    range: LanguageRange;
};

type Occurrence = Readonly<{
    range: LanguageRange;
    symbol: MutableSymbol;
}>;

let parserRuntimeInit: Promise<void> | null = null;

const initParserRuntime = async (runtimeWasm: string): Promise<void> => {
    parserRuntimeInit ??= Parser.init({locateFile: () => runtimeWasm});
    await parserRuntimeInit;
};

class SourceIndex {
    private readonly lineStarts: number[] = [0];

    constructor(private readonly source: string) {
        for (let offset = 0; offset < source.length; offset += 1) {
            if (source[offset] === '\n') {this.lineStarts.push(offset + 1);}
        }
    }

    point(codeUnitOffset: number): LanguagePoint {
        const clamped = Math.max(0, Math.min(this.source.length, codeUnitOffset));
        let low = 0;
        let high = this.lineStarts.length - 1;
        while (low <= high) {
            const mid = Math.floor((low + high) / 2);
            if ((this.lineStarts[mid] ?? 0) <= clamped) {low = mid + 1;}
            else {high = mid - 1;}
        }
        const row = Math.max(0, high);
        return {row, column: clamped - (this.lineStarts[row] ?? 0)};
    }

    range(startOffset: number, endOffset: number): LanguageRange {
        return {
            startOffset,
            endOffset,
            start: this.point(startOffset),
            end: this.point(endOffset),
        };
    }
}

const isIdentifier = (value: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*$/u.test(value);

const containsOffset = (range: LanguageRange, offset: number): boolean =>
    range.startOffset === range.endOffset
        ? offset === range.startOffset
        : offset >= range.startOffset && offset < range.endOffset;

const rootReferenceName = (node: SyntaxNode): string => node.text.split('.', 1)[0] ?? '';

const rootReferenceRange = (node: SyntaxNode, index: SourceIndex): LanguageRange => {
    const name = rootReferenceName(node);
    return index.range(node.startIndex, node.startIndex + name.length);
};

const collectSyntaxDiagnostics = (root: SyntaxNode, index: SourceIndex): LanguageDiagnostic[] => {
    const diagnostics: LanguageDiagnostic[] = [];
    const seen = new Set<string>();
    const visit = (node: SyntaxNode): void => {
        if (node.isError || node.isMissing) {
            const range = index.range(node.startIndex, node.endIndex);
            const key = `${node.isMissing ? 'missing' : 'error'}:${String(range.startOffset)}:${String(range.endOffset)}:${node.type}`;
            if (!seen.has(key)) {
                seen.add(key);
                diagnostics.push({
                    severity: 'error',
                    message: node.isMissing ? `Expected ${node.type}` : 'Syntax error',
                    range,
                });
            }
        }
        for (const child of node.namedChildren) {visit(child);}
    };
    visit(root);
    return diagnostics;
};

const collectFolds = (root: SyntaxNode): FoldingRange[] => {
    const folds: FoldingRange[] = [];
    const seen = new Set<string>();
    for (const node of root.descendantsOfType(['if_statement', 'for_statement', 'object'])) {
        if (node.endPosition.row <= node.startPosition.row) {continue;}
        const fold = {startRow: node.startPosition.row, endRow: node.endPosition.row};
        const key = `${String(fold.startRow)}:${String(fold.endRow)}`;
        if (!seen.has(key)) {
            seen.add(key);
            folds.push(fold);
        }
    }
    return folds;
};

const collectSelectionRanges = (root: SyntaxNode, index: SourceIndex): LanguageRange[] => {
    const ranges: LanguageRange[] = [];
    const visit = (node: SyntaxNode): void => {
        if (node.isNamed) {ranges.push(index.range(node.startIndex, node.endIndex));}
        for (const child of node.namedChildren) {visit(child);}
    };
    visit(root);
    return ranges;
};

const stripQuoted = (value: string): string =>
    value.length >= 2 && value.startsWith('"') && value.endsWith('"')
        ? value.slice(1, -1)
        : value;

const breadcrumbFromNode = (node: SyntaxNode, index: SourceIndex): LanguageBreadcrumb | null => {
    const range = index.range(node.startIndex, node.endIndex);
    switch (node.type) {
        case 'source_file':
            return {kind: 'program', label: 'Program', range};
        case 'if_statement':
            return {kind: 'if', label: 'if', range};
        case 'for_statement': {
            const item = node.childForFieldName('item')?.text;
            return {kind: 'for', label: item ? `for ${item}` : 'for', range};
        }
        case 'let_statement': {
            const name = node.childForFieldName('name')?.text;
            return {kind: 'let', label: name ? `let ${name}` : 'let', range};
        }
        case 'output_statement': {
            const name = node.childForFieldName('name')?.text;
            return {kind: 'output', label: name ? `output ${name}` : 'output', range};
        }
        case 'ensure_statement':
            return {kind: 'ensure', label: 'ensure', range};
        case 'checkpoint_statement': {
            const id = node.childForFieldName('id')?.text;
            return {kind: 'checkpoint', label: id ? `checkpoint ${stripQuoted(id)}` : 'checkpoint', range};
        }
        case 'import_declaration': {
            const alias = node.childForFieldName('alias')?.text;
            return {kind: 'import', label: alias ? `use ${alias}` : 'use', range};
        }
        case 'business_action':
        case 'value_action':
        case 'click_action':
        case 'wait_action':
        case 'snapshot_action': {
            const label = node.type.replace('_action', '').replaceAll('_', ' ');
            return {kind: 'action', label, range};
        }
        default:
            return null;
    }
};

const collectBreadcrumbs = (root: SyntaxNode, index: SourceIndex): readonly LanguageBreadcrumb[] => {
    const breadcrumbs: LanguageBreadcrumb[] = [];
    const visit = (node: SyntaxNode): void => {
        const breadcrumb = breadcrumbFromNode(node, index);
        if (breadcrumb) {breadcrumbs.push(breadcrumb);}
        for (const child of node.namedChildren) {visit(child);}
    };
    visit(root);
    return breadcrumbs;
};

const buildSymbols = (root: SyntaxNode, index: SourceIndex): Readonly<{
    symbols: MutableSymbol[];
    occurrences: Occurrence[];
}> => {
    const rootScope: Scope = {parent: null, definitions: new Map(), range: index.range(root.startIndex, root.endIndex)};
    const symbols: MutableSymbol[] = [];
    const occurrences: Occurrence[] = [];
    let serial = 0;

    const define = (scope: Scope, node: SyntaxNode | null, kind: LanguageSymbolKind): void => {
        if (!node) {return;}
        const name = node.text;
        if (!isIdentifier(name)) {return;}
        const definition = index.range(node.startIndex, node.endIndex);
        const symbol: MutableSymbol = {
            id: `${kind}:${name}:${String(serial++)}`,
            name,
            kind,
            definition,
            definitionOffset: node.startIndex,
            scopeRange: scope.range,
            references: [],
        };
        const entries = scope.definitions.get(name) ?? [];
        entries.push(symbol);
        scope.definitions.set(name, entries);
        symbols.push(symbol);
        occurrences.push({range: definition, symbol});
    };

    const resolve = (scope: Scope, name: string, beforeOffset: number): MutableSymbol | null => {
        for (let cursor: Scope | null = scope; cursor; cursor = cursor.parent) {
            const entries = cursor.definitions.get(name) ?? [];
            for (let entryIndex = entries.length - 1; entryIndex >= 0; entryIndex -= 1) {
                const symbol = entries[entryIndex];
                if (symbol.definitionOffset < beforeOffset) {return symbol;}
            }
        }
        return null;
    };

    const reference = (scope: Scope, node: SyntaxNode): void => {
        const name = rootReferenceName(node);
        if (!name || name === 'input') {return;}
        const symbol = resolve(scope, name, node.startIndex);
        if (!symbol) {return;}
        const range = rootReferenceRange(node, index);
        symbol.references.push(range);
        occurrences.push({range, symbol});
    };

    const visitChildren = (node: SyntaxNode, scope: Scope): void => {
        for (const child of node.namedChildren) {visit(child, scope);}
    };

    const visit = (node: SyntaxNode, scope: Scope): void => {
        switch (node.type) {
            case 'import_declaration':
                define(scope, node.childForFieldName('alias'), 'import_alias');
                return;
            case 'let_statement': {
                const value = node.childForFieldName('value');
                if (value) {visit(value, scope);}
                define(scope, node.childForFieldName('name'), 'variable');
                return;
            }
            case 'output_statement': {
                const value = node.childForFieldName('value');
                if (value) {visit(value, scope);}
                define(scope, node.childForFieldName('name'), 'output');
                return;
            }
            case 'for_statement': {
                const iterable = node.childForFieldName('iterable');
                if (iterable) {visit(iterable, scope);}
                const body = node.childForFieldName('body');
                if (body) {
                    const bodyScope: Scope = {
                        parent: scope,
                        definitions: new Map(),
                        range: index.range(body.startIndex, body.endIndex),
                    };
                    define(bodyScope, node.childForFieldName('item'), 'loop_variable');
                    visitChildren(body, bodyScope);
                }
                return;
            }
            case 'if_statement': {
                const condition = node.childForFieldName('condition');
                if (condition) {visit(condition, scope);}
                const thenBlock = node.childForFieldName('then');
                if (thenBlock) {
                    visitChildren(thenBlock, {
                        parent: scope,
                        definitions: new Map(),
                        range: index.range(thenBlock.startIndex, thenBlock.endIndex),
                    });
                }
                const elseBlock = node.childForFieldName('else');
                if (elseBlock) {
                    visitChildren(elseBlock, {
                        parent: scope,
                        definitions: new Map(),
                        range: index.range(elseBlock.startIndex, elseBlock.endIndex),
                    });
                }
                return;
            }
            case 'reference':
                reference(scope, node);
                return;
            default:
                visitChildren(node, scope);
        }
    };

    visitChildren(root, rootScope);
    return {symbols, occurrences};
};

const STATEMENT_COMPLETIONS: readonly LanguageCompletion[] = Object.freeze([
    {label: 'let', kind: 'keyword', detail: 'Declare a local value', apply: 'let '},
    {label: 'output', kind: 'keyword', detail: 'Publish a program output', apply: 'output '},
    {label: 'if', kind: 'keyword', detail: 'Conditional block', apply: 'if '},
    {label: 'for', kind: 'keyword', detail: 'Loop over a value', apply: 'for '},
    {label: 'ensure', kind: 'keyword', detail: 'Assert a condition', apply: 'ensure '},
    {label: 'use checkpoint', kind: 'keyword', detail: 'Invoke a checkpoint'},
    {label: 'use entity_rules', kind: 'keyword', detail: 'Import entity rules'},
    {label: 'use resolves', kind: 'keyword', detail: 'Import a resolve bundle'},
    {label: 'click', kind: 'keyword', detail: 'Click a target', apply: 'click '},
    {label: 'fill', kind: 'keyword', detail: 'Fill a target', apply: 'fill '},
    {label: 'type', kind: 'keyword', detail: 'Type into a target', apply: 'type '},
    {label: 'select', kind: 'keyword', detail: 'Select an option', apply: 'select '},
    {label: 'wait', kind: 'keyword', detail: 'Wait in milliseconds', apply: 'wait '},
    {label: 'snapshot', kind: 'keyword', detail: 'Capture current browser state'},
    {label: 'query page', kind: 'keyword', detail: 'Read page metadata'},
    {label: 'compute', kind: 'keyword', detail: 'Evaluate a pure compute expression', apply: 'compute '},
]);

const COMPUTE_COMPLETIONS: readonly LanguageCompletion[] = Object.freeze(
    ['len', 'exists', 'first', 'get', 'eq', 'not', 'and', 'or']
        .map((label) => ({label, kind: 'operator' as const, detail: 'Compute operator', apply: `${label}(`})),
);

const completionScopeContains = (range: LanguageRange, offset: number): boolean =>
    offset >= range.startOffset && offset <= range.endOffset;

const visibleSymbolCompletions = (symbols: readonly MutableSymbol[], offset: number): readonly LanguageCompletion[] => {
    const byName = new Map<string, MutableSymbol>();
    const visible = symbols
        .filter((symbol) => symbol.definition.endOffset <= offset && completionScopeContains(symbol.scopeRange, offset))
        .sort((a, b) => {
            const scopeA = a.scopeRange.endOffset - a.scopeRange.startOffset;
            const scopeB = b.scopeRange.endOffset - b.scopeRange.startOffset;
            return scopeA - scopeB || b.definitionOffset - a.definitionOffset;
        });
    for (const symbol of visible) {
        if (!byName.has(symbol.name)) {byName.set(symbol.name, symbol);}
    }
    return [...byName.values()].map((symbol) => ({
        label: symbol.name,
        kind: 'symbol' as const,
        detail: symbol.kind.replace('_', ' '),
    }));
};

const snapshotFromTree = (tree: Tree, source: string): LanguageSnapshot => {
    const index = new SourceIndex(source);
    const root = tree.rootNode;
    const diagnostics = collectSyntaxDiagnostics(root, index);
    const folds = collectFolds(root);
    const breadcrumbs = collectBreadcrumbs(root, index);
    const semanticRanges = collectSelectionRanges(root, index);
    const built = buildSymbols(root, index);
    const publicSymbols: LanguageSymbol[] = built.symbols.map((symbol) => ({
        id: symbol.id,
        name: symbol.name,
        kind: symbol.kind,
        definition: symbol.definition,
        references: [...symbol.references],
    }));

    const occurrenceAt = (offset: number): Occurrence | undefined =>
        built.occurrences.find((occurrence) => containsOffset(occurrence.range, offset));

    const selectionRangesAt = (offset: number): readonly LanguageRange[] => {
        if (source.length === 0) {return [];}
        const sourceOffset = Math.min(offset, Math.max(0, source.length - 1));
        const ranges: LanguageRange[] = [];
        const seen = new Set<string>();
        for (const range of semanticRanges
            .filter((candidate) => containsOffset(candidate, sourceOffset))
            .sort((a, b) => (a.endOffset - a.startOffset) - (b.endOffset - b.startOffset))) {
            const key = `${String(range.startOffset)}:${String(range.endOffset)}`;
            if (!seen.has(key)) {
                seen.add(key);
                ranges.push(range);
            }
        }
        return ranges;
    };

    return {
        diagnostics,
        symbols: publicSymbols,
        folds,
        definitionAt: (offset) => occurrenceAt(offset)?.symbol.definition ?? null,
        referencesAt: (offset) => [...(occurrenceAt(offset)?.symbol.references ?? [])],
        renameAt: (offset, newName): readonly RenameEdit[] => {
            if (!isIdentifier(newName)) {return [];}
            const symbol = occurrenceAt(offset)?.symbol;
            if (!symbol) {return [];}
            return [symbol.definition, ...symbol.references]
                .sort((a, b) => a.startOffset - b.startOffset)
                .map((range) => ({range, text: newName}));
        },
        selectionRangesAt,
        breadcrumbsAt: (offset) => {
            if (source.length === 0) {return breadcrumbs.filter((item) => item.kind === 'program');}
            const sourceOffset = Math.min(Math.max(0, offset), source.length - 1);
            return breadcrumbs
                .filter((item) => containsOffset(item.range, sourceOffset))
                .sort((a, b) => {
                    const spanA = a.range.endOffset - a.range.startOffset;
                    const spanB = b.range.endOffset - b.range.startOffset;
                    return spanB - spanA || a.range.startOffset - b.range.startOffset;
                });
        },
        completionsAt: (offset) => {
            const sourceOffset = Math.min(Math.max(0, offset), source.length);
            return [
                ...visibleSymbolCompletions(built.symbols, sourceOffset),
                {label: 'input', kind: 'builtin', detail: 'Program input'},
                ...COMPUTE_COMPLETIONS,
                ...STATEMENT_COMPLETIONS,
            ];
        },
    };
};

export const createRpaLanguageService = async (assets: RpaLanguageAssets): Promise<RpaLanguageService> => {
    await initParserRuntime(assets.runtimeWasm);
    const language = await Language.load(assets.languageWasm);
    const parser = new Parser();
    parser.setLanguage(language);
    let disposed = false;
    return {
        analyze: (source) => {
            if (disposed) {return Promise.reject(new Error('RPA language service is disposed'));}
            const tree = parser.parse(source);
            if (!tree) {return Promise.reject(new Error('RPA DSL parse did not produce a syntax tree'));}
            try {return Promise.resolve(snapshotFromTree(tree, source));}
            finally {tree.delete();}
        },
        dispose: () => {
            if (disposed) {return;}
            disposed = true;
            parser.delete();
        },
    };
};
