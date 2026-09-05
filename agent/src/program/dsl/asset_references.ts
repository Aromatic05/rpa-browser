import {parseDsl, parseDslDocument, type DslSourceLocation} from './parser';
import type {DslStmt} from './ast/types';

export type DslAssetReferences = {
    resolveBundles: Set<string>;
    entityRuleProfiles: Set<string>;
    checkpoints: Set<string>;
};

export type DslAssetReferenceRename = Readonly<{
    kind: 'checkpoint' | 'entity_rules';
    from: string;
    to: string;
}>;

export type DslAssetReferenceRewrite = Readonly<{
    source: string;
    replacements: number;
}>;

export const scanDslAssetReferences = (source: string): DslAssetReferences => {
    const program = parseDsl(source);
    const references: DslAssetReferences = {
        resolveBundles: new Set(), entityRuleProfiles: new Set(), checkpoints: new Set(),
    };
    for (const imported of program.imports || []) {
        if (imported.kind === 'resolves') {references.resolveBundles.add(imported.bundleName);}
        if (imported.kind === 'entity_rules') {references.entityRuleProfiles.add(imported.profileName);}
    }
    collectCheckpointReferences(program.body, references.checkpoints);
    return references;
};

const collectCheckpointReferences = (body: readonly DslStmt[], checkpoints: Set<string>): void => {
    for (const stmt of body) {
        if (stmt.kind === 'checkpoint') {checkpoints.add(stmt.id);}
        if (stmt.kind === 'if') {
            collectCheckpointReferences(stmt.then, checkpoints);
            collectCheckpointReferences(stmt.else || [], checkpoints);
        }
        if (stmt.kind === 'for') {collectCheckpointReferences(stmt.body, checkpoints);}
    }
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

const lineStarts = (source: string): number[] => {
    const starts = [0];
    for (let index = 0; index < source.length; index += 1) {
        if (source[index] === '\n') {starts.push(index + 1);}
    }
    return starts;
};

const lineSpan = (source: string, location: DslSourceLocation): Readonly<{start: number; end: number}> => {
    const starts = lineStarts(source);
    const start = starts[location.line - 1];
    const end = starts[location.endLine] ?? source.length;
    return {start, end};
};

const checkpointPaths = (
    body: readonly DslStmt[],
    checkpointId: string,
    blockPath = 'body',
    output: string[] = [],
): string[] => {
    body.forEach((statement, index) => {
        const path = `${blockPath}.${String(index)}`;
        if (statement.kind === 'checkpoint' && statement.id === checkpointId) {output.push(path);}
        if (statement.kind === 'if') {
            checkpointPaths(statement.then, checkpointId, `${path}.then`, output);
            checkpointPaths(statement.else ?? [], checkpointId, `${path}.else`, output);
        }
        if (statement.kind === 'for') {checkpointPaths(statement.body, checkpointId, `${path}.body`, output);}
    });
    return output;
};

/**
 * Rewrite one resource identity using parser-confirmed reference sites. The
 * operation preserves unrelated whitespace and never globally replaces string
 * content that merely happens to contain the old resource name.
 */
export const rewriteDslAssetReference = (
    source: string,
    rename: DslAssetReferenceRename,
): DslAssetReferenceRewrite => {
    if (rename.from === rename.to) {return {source, replacements: 0};}
    const document = parseDslDocument(source);
    if (rename.kind === 'entity_rules') {
        const aliases = new Set((document.program.imports ?? [])
            .filter((item) => item.kind === 'entity_rules' && item.profileName === rename.from)
            .map((item) => item.alias));
        if (aliases.size === 0) {return {source, replacements: 0};}
        const from = escapeRegExp(rename.from);
        const importLine = new RegExp(
            `^(\\s*use\\s+entity_rules\\s+")${from}("\\s+as\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*)$`,
            'gmu',
        );
        let replacements = 0;
        const rewritten = source.replace(importLine, (match, prefix: string, suffix: string, alias: string) => {
            if (!aliases.has(alias)) {return match;}
            replacements += 1;
            return `${prefix}${rename.to}${suffix}`;
        });
        if (replacements !== aliases.size) {
            throw new Error(`failed to locate every parsed entity_rules import for ${rename.from}`);
        }
        parseDsl(rewritten);
        return {source: rewritten, replacements};
    }

    const paths = checkpointPaths(document.program.body, rename.from);
    if (paths.length === 0) {return {source, replacements: 0};}
    const from = escapeRegExp(rename.from);
    const call = new RegExp(`(\\buse\\s+checkpoint\\s+")${from}(")`, 'u');
    const replacements = paths.map((path) => {
        const location = document.sourceMap[path];
        const span = lineSpan(source, location);
        const statementSource = source.slice(span.start, span.end);
        const match = call.exec(statementSource);
        if (match?.index === undefined) {
            throw new Error(`failed to locate parsed checkpoint reference for ${path}`);
        }
        const valueStart = span.start + match.index + match[1].length;
        return {start: valueStart, end: valueStart + rename.from.length};
    }).sort((left, right) => right.start - left.start);
    let rewritten = source;
    for (const replacement of replacements) {
        rewritten = `${rewritten.slice(0, replacement.start)}${rename.to}${rewritten.slice(replacement.end)}`;
    }
    parseDsl(rewritten);
    return {source: rewritten, replacements: replacements.length};
};
