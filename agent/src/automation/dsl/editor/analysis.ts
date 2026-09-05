import {normalizeDsl} from '../../../program/dsl/normalize';
import {parseDslDocument} from '../../../program/dsl/parser';
import type {DslSourceLocation, DslSourceMap} from '../../../program/dsl/parser/source_map';
import type {DslExpr, DslProgram, DslStmt, EntityReference, RefExpr, ResolveReference} from '../../../program/dsl/ast/types';
import {validateDsl} from '../../../program/dsl/validate';
import type {DslDiagnostic} from '../../../program/dsl/diagnostics';
import {DslError} from '../../../program/dsl/diagnostics/errors';
import {linkDsl, type DslEntityRulesResolver, type DslResolveResolver} from '../link';

export type SemanticPath = string;
export type EditorRange = DslSourceLocation;

export type EditorDiagnostic = DslDiagnostic & {
    range: EditorRange;
    source: 'parse' | 'link' | 'validate';
};

export type OutlineNode = {
    path: SemanticPath;
    label: string;
    kind: 'import' | 'if' | 'for' | 'statement';
    range: EditorRange;
    foldable: boolean;
    children: OutlineNode[];
};

export type EditorSymbolKind = 'variable' | 'import-alias' | 'entity-reference' | 'checkpoint-reference' | 'resolve-reference';
export type EditorSymbolRole = 'definition' | 'reference';

export type EditorSymbol = {
    id: string;
    name: string;
    kind: EditorSymbolKind;
    role: EditorSymbolRole;
    path: SemanticPath;
    range: EditorRange;
    target?: string;
};

export type EditorAnalysisResult = {
    source: string;
    executableValid: boolean;
    parsedProgram?: DslProgram;
    linkedProgram?: DslProgram;
    normalizedProgram?: DslProgram;
    sourceMap: DslSourceMap;
    diagnostics: EditorDiagnostic[];
    outline: OutlineNode[];
    symbols: EditorSymbol[];
};

export type AnalyzeDslOptions = {
    entityRulesResolver?: DslEntityRulesResolver;
    resolveResolver?: DslResolveResolver;
    allowFailureRoot?: boolean;
};

export const analyzeDsl = (source: string, options: AnalyzeDslOptions = {}): EditorAnalysisResult => {
    const empty = (diagnostics: EditorDiagnostic[], sourceMap: DslSourceMap = {}): EditorAnalysisResult => ({
        source,
        executableValid: false,
        sourceMap,
        diagnostics,
        outline: [],
        symbols: [],
    });

    let parsed;
    try {
        parsed = parseDslDocument(source);
    } catch (error) {
        return empty([toEditorDiagnostic(error, source)]);
    }

    const parsedProgram = parsed.program;
    const link = linkDsl(parsedProgram, options.entityRulesResolver, options.resolveResolver);
    const linkDiagnostics = link.diagnostics.map((diagnostic) => toRangedDiagnostic(diagnostic, 'link', parsed.sourceMap, source));
    if (linkDiagnostics.length > 0) {
        return {
            source, executableValid: false, parsedProgram, linkedProgram: link.program,
            sourceMap: parsed.sourceMap, diagnostics: linkDiagnostics,
            outline: makeOutline(parsedProgram, parsed.sourceMap, source),
            symbols: collectSymbols(parsedProgram, parsed.sourceMap, source),
        };
    }

    const normalizedProgram = normalizeDsl(link.program);
    const validationDiagnostics = validateDsl(normalizedProgram, {allowFailureRoot: options.allowFailureRoot});
    const diagnostics = validationDiagnostics.map((diagnostic) => toRangedDiagnostic(diagnostic, 'validate', parsed.sourceMap, source));
    return {
        source,
        executableValid: diagnostics.length === 0,
        parsedProgram,
        linkedProgram: link.program,
        normalizedProgram,
        sourceMap: parsed.sourceMap,
        diagnostics,
        outline: makeOutline(parsedProgram, parsed.sourceMap, source),
        symbols: collectSymbols(parsedProgram, parsed.sourceMap, source),
    };
};

const toEditorDiagnostic = (error: unknown, source: string): EditorDiagnostic => ({
    code: error instanceof DslError ? error.code : 'ERR_DSL_PARSE',
    message: error instanceof Error ? error.message : String(error),
    range: documentRange(source),
    source: 'parse',
});

const toRangedDiagnostic = (diagnostic: DslDiagnostic, sourceKind: EditorDiagnostic['source'], sourceMap: DslSourceMap, source: string): EditorDiagnostic => ({
    ...diagnostic,
    range: rangeForPath(diagnostic.path, sourceMap, source),
    source: sourceKind,
});

export const rangeForPath = (path: string | undefined, sourceMap: DslSourceMap, source = ''): EditorRange => {
    let candidate = path;
    while (candidate) {
        if (Object.prototype.hasOwnProperty.call(sourceMap, candidate)) {
            return sourceMap[candidate];
        }
        const parent = candidate.replace(/\.[^.]+$/, '');
        if (parent === candidate) {break;}
        candidate = parent;
    }
    const importMatch = path?.match(/^imports\.(\d+)/);
    if (importMatch) {
        const ranges = importRanges(source);
        const index = Number(importMatch[1]);
        if (index < ranges.length) {return ranges[index];}
    }
    return documentRange(source);
};

const makeOutline = (program: DslProgram, sourceMap: DslSourceMap, source: string): OutlineNode[] => {
    const imports = (program.imports || []).map((item, index) => ({
        path: `imports.${index}`, label: `${item.kind} ${item.kind === 'entity_rules' ? item.profileName : item.bundleName} as ${item.alias}`,
        kind: 'import' as const, range: importRanges(source)[index] || documentRange(source), foldable: false, children: [],
    }));
    return [...imports, ...outlineStatements(program.body, 'body', sourceMap, source)];
};

const outlineStatements = (body: readonly DslStmt[], basePath: string, sourceMap: DslSourceMap, source: string): OutlineNode[] => body.map((stmt, index) => {
    const path = `${basePath}.${index}`;
    const children = stmt.kind === 'if'
        ? [...outlineStatements(stmt.then, `${path}.then`, sourceMap, source), ...(stmt.else ? outlineStatements(stmt.else, `${path}.else`, sourceMap, source) : [])]
        : stmt.kind === 'for' ? outlineStatements(stmt.body, `${path}.body`, sourceMap, source) : [];
    return {
        path, label: statementLabel(stmt), kind: stmt.kind === 'if' || stmt.kind === 'for' ? stmt.kind : 'statement',
        range: children.length ? mergeRanges(rangeForPath(path, sourceMap, source), children.map((child) => child.range)) : rangeForPath(path, sourceMap, source),
        foldable: children.length > 0,
        children,
    };
});

const statementLabel = (stmt: DslStmt): string => stmt.kind === 'if' ? 'if' : stmt.kind === 'for' ? `for ${stmt.item}` : stmt.kind === 'checkpoint' ? `checkpoint ${stmt.id}` : stmt.kind;

const collectSymbols = (program: DslProgram, sourceMap: DslSourceMap, source: string): EditorSymbol[] => {
    const symbols: EditorSymbol[] = [];
    const add = (name: string, kind: EditorSymbolKind, role: EditorSymbolRole, path: string, target?: string) => symbols.push({id: `${kind}:${path}:${name}`, name, kind, role, path, range: rangeForPath(path, sourceMap, source), ...(target ? {target} : {})});
    (program.imports || []).forEach((item, index) => add(item.alias, 'import-alias', 'definition', `imports.${index}`, item.kind === 'entity_rules' ? item.profileName : item.bundleName));
    const visitStmt = (stmt: DslStmt, path: string) => {
        if (stmt.kind === 'let') {add(stmt.name, 'variable', 'definition', `${path}.name`); visitExpr(stmt.expr, `${path}.expr`); return;}
        if (stmt.kind === 'checkpoint') {add(stmt.id, 'checkpoint-reference', 'reference', `${path}.id`); if (stmt.bind) {add(stmt.bind, 'variable', 'definition', `${path}.bind`);} Object.entries(stmt.input || {}).forEach(([key, value]) => { visitExpr(value, `${path}.input.${key}`); }); return;}
        if (stmt.kind === 'if') {visitExpr(stmt.condition, `${path}.condition`); stmt.then.forEach((item, index) => { visitStmt(item, `${path}.then.${index}`); }); stmt.else?.forEach((item, index) => { visitStmt(item, `${path}.else.${index}`); }); return;}
        if (stmt.kind === 'for') {add(stmt.item, 'variable', 'definition', `${path}.item`); visitExpr(stmt.iterable, `${path}.iterable`); stmt.body.forEach((item, index) => { visitStmt(item, `${path}.body.${index}`); }); return;}
        const record = stmt as unknown as Record<string, unknown>;
        Object.entries(record).forEach(([key, value]) => {if (key !== 'kind') {visitValue(value, `${path}.${key}`);}});
    };
    const visitExpr = (expr: DslExpr, path: string) => { visitValue(expr, path); };
    const visitValue = (value: unknown, path: string) => {
        if (!value || typeof value !== 'object') {return;}
        if (Array.isArray(value)) {
            value.forEach((item, index) => { visitValue(item, `${path}.${index}`); });
            return;
        }
        const record = value as Record<string, unknown>;
        switch (record.kind) {
            case 'ref': {
                const ref = value as RefExpr;
                add(ref.ref, 'variable', 'reference', path);
                return;
            }
            case 'entity_ref': {
                const ref = value as EntityReference;
                add(`${ref.alias}.${ref.entityKey}.${ref.member}`, 'entity-reference', 'reference', path, ref.alias);
                if (ref.rowValue) {visitValue(ref.rowValue, `${path}.rowValue`);}
                return;
            }
            case 'resolve_ref': {
                const ref = value as ResolveReference;
                add(`${ref.alias}.${ref.symbol}`, 'resolve-reference', 'reference', path, ref.alias);
                return;
            }
            case 'compute':
                visitValue((value as Extract<DslExpr, {kind: 'compute'}>).expr, `${path}.expr`);
                return;
            default:
                Object.entries(record).forEach(([key, item]) => {
                    if (key !== 'kind') {visitValue(item, `${path}.${key}`);}
                });
        }
    };
    program.body.forEach((stmt, index) => { visitStmt(stmt, `body.${index}`); });
    return symbols;
};

const importRanges = (source: string): EditorRange[] => source.split(/\r?\n/).flatMap((line, index) => /^\s*use\s+(?:entity_rules|resolves)\s+/.test(line) ? [{line: index + 1, column: line.search(/\S/) + 1, endLine: index + 1, endColumn: line.length + 1}] : []);
const documentRange = (source: string): EditorRange => {const lines = source.split(/\r?\n/); return {line: 1, column: 1, endLine: lines.length, endColumn: lines[lines.length - 1].length + 1};};
const mergeRanges = (first: EditorRange, rest: readonly EditorRange[]): EditorRange => rest.reduce((range, item) => ({line: Math.min(range.line, item.line), column: range.line < item.line ? range.column : Math.min(range.column, item.column), endLine: Math.max(range.endLine, item.endLine), endColumn: range.endLine > item.endLine ? range.endColumn : Math.max(range.endColumn, item.endColumn)}), first);
