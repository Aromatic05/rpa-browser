import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRpaLanguageService} from './rpaLanguageService.js';

const runtimeWasm = fileURLToPath(new URL('../../node_modules/web-tree-sitter/web-tree-sitter.wasm', import.meta.url));
const languageWasm = new URL('../../../../../app/agent/tree-sitter-rpa-dsl/tree-sitter-rpa-dsl.wasm', import.meta.url);

const withService = async (run: (service: Awaited<ReturnType<typeof createRpaLanguageService>>) => Promise<void>): Promise<void> => {
    const service = await createRpaLanguageService({runtimeWasm, languageWasm});
    try {await run(service);}
    finally {service.dispose();}
};

const applyEdits = (source: string, edits: readonly Readonly<{range: Readonly<{startOffset: number; endOffset: number}>; text: string}>[]): string => {
    let next = source;
    for (const edit of [...edits].sort((a, b) => b.range.startOffset - a.range.startOffset)) {
        next = `${next.slice(0, edit.range.startOffset)}${edit.text}${next.slice(edit.range.endOffset)}`;
    }
    return next;
};

test('language service indexes lexical definitions and references without treating input as a local symbol', async () => {
    await withService(async (service) => {
        const source = [
            'use entity_rules "orders" as entity',
            'let rows = query entity "orders" {status: input.status}',
            'for item in rows:',
            '  let selected = compute eq(item.id, input.id)',
            '  click entity.formMain.submit',
            'output result = rows',
        ].join('\n');
        const snapshot = await service.analyze(source);
        assert.deepEqual(snapshot.diagnostics, []);
        assert.deepEqual(
            snapshot.symbols.map((symbol) => [symbol.name, symbol.kind, symbol.references.length]),
            [
                ['entity', 'import_alias', 1],
                ['rows', 'variable', 2],
                ['item', 'loop_variable', 1],
                ['selected', 'variable', 0],
                ['result', 'output', 0],
            ],
        );
        assert.equal(snapshot.symbols.some((symbol) => symbol.name === 'input'), false);

        const rowsReference = source.lastIndexOf('rows');
        const rowsDefinition = source.indexOf('rows');
        assert.equal(snapshot.definitionAt(rowsReference)?.startOffset, rowsDefinition);
        assert.deepEqual(
            snapshot.referencesAt(rowsDefinition).map((range) => source.slice(range.startOffset, range.endOffset)),
            ['rows', 'rows'],
        );

        const renamed = applyEdits(source, snapshot.renameAt(rowsReference, 'records'));
        assert.match(renamed, /let records =/u);
        assert.match(renamed, /for item in records:/u);
        assert.match(renamed, /output result = records/u);
        assert.equal(snapshot.renameAt(rowsReference, 'not-valid-name').length, 0);
        assert.ok(snapshot.folds.some((fold) => fold.startRow === 2 && fold.endRow >= 4));
    });
});

test('language service keeps non-ASCII source aligned with textarea UTF-16 offsets', async () => {
    await withService(async (service) => {
        const source = 'let rows = query entity "订单" {label: input.label}\noutput result = rows';
        const snapshot = await service.analyze(source);
        const referenceOffset = source.lastIndexOf('rows');
        const definitionOffset = source.indexOf('rows');
        assert.equal(snapshot.definitionAt(referenceOffset)?.startOffset, definitionOffset);
        const edits = snapshot.renameAt(referenceOffset, 'items');
        assert.deepEqual(edits.map((edit) => source.slice(edit.range.startOffset, edit.range.endOffset)), ['rows', 'rows']);
        assert.match(applyEdits(source, edits), /"订单"/u);
    });
});

test('language service exposes syntax diagnostics and nested semantic selection ranges', async () => {
    await withService(async (service) => {
        const invalid = await service.analyze('let bare = input.value');
        assert.ok(invalid.diagnostics.some((diagnostic) => diagnostic.severity === 'error'));

        const source = 'let title = query page title\noutput result = title';
        const snapshot = await service.analyze(source);
        assert.deepEqual(snapshot.diagnostics, []);
        const offset = source.lastIndexOf('title') + 1;
        const ranges = snapshot.selectionRangesAt(offset);
        assert.ok(ranges.length >= 2);
        assert.equal(source.slice(ranges[0]?.startOffset, ranges[0]?.endOffset), 'title');
        assert.equal(ranges.at(-1)?.startOffset, 0);
        assert.equal(ranges.at(-1)?.endOffset, source.length);
    });
});
