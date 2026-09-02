import {Language, Parser, type Node as SyntaxNode, type Tree} from 'web-tree-sitter';
import type {
    FoldingRange,
    LanguageDiagnostic,
    LanguagePoint,
    LanguageRange,
    LanguageSnapshot,
    LanguageSymbol,
    LanguageSymbolKind,
    RenameEdit,
    RpaLanguageService,
} from './contracts.js';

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
    references: LanguageRange[];
};

type Scope = {
    parent: Scope | null;
    definitions: Map<string, MutableSymbol[]>;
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
            const key = `${node.isMissing ? 'missing' : 'error'}:${range.startOffset}:${range.endOffset}:${node.type}`;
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
        const key = `${fold.startRow}:${fold.endRow}`;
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

const buildSymbols = (root: SyntaxNode, index: SourceIndex): Readonly<{
    symbols: MutableSymbol[];
    occurrences: Occurrence[];
}> => {
    const rootScope: Scope = {parent: null, definitions: new Map()};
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
                if (symbol && symbol.definitionOffset < beforeOffset) {return symbol;}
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
                const bodyScope: Scope = {parent: scope, definitions: new Map()};
                define(bodyScope, node.childForFieldName('item'), 'loop_variable');
                const body = node.childForFieldName('body');
                if (body) {visitChildren(body, bodyScope);}
                return;
            }
            case 'if_statement': {
                const condition = node.childForFieldName('condition');
                if (condition) {visit(condition, scope);}
                const thenBlock = node.childForFieldName('then');
                if (thenBlock) {visitChildren(thenBlock, {parent: scope, definitions: new Map()});}
                const elseBlock = node.childForFieldName('else');
                if (elseBlock) {visitChildren(elseBlock, {parent: scope, definitions: new Map()});}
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

const snapshotFromTree = (tree: Tree, source: string): LanguageSnapshot => {
    const index = new SourceIndex(source);
    const root = tree.rootNode;
    const diagnostics = collectSyntaxDiagnostics(root, index);
    const folds = collectFolds(root);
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
            const key = `${range.startOffset}:${range.endOffset}`;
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
    };
};

export const createRpaLanguageService = async (assets: RpaLanguageAssets): Promise<RpaLanguageService> => {
    await initParserRuntime(assets.runtimeWasm);
    const language = await Language.load(assets.languageWasm);
    const parser = new Parser();
    parser.setLanguage(language);
    let disposed = false;
    return {
        analyze: async (source) => {
            if (disposed) {throw new Error('RPA language service is disposed');}
            const tree = parser.parse(source);
            if (!tree) {throw new Error('RPA DSL parse did not produce a syntax tree');}
            try {return snapshotFromTree(tree, source);}
            finally {tree.delete();}
        },
        dispose: () => {
            if (disposed) {return;}
            disposed = true;
            parser.delete();
        },
    };
};
