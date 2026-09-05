import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeDsl, rangeForPath} from './index';

test('builds nested control-flow outline with compiler paths', () => {
    const result = analyzeDsl('if input.ready:\n  for row in input.rows:\n    let value = query entity "rows" {}\n    click value\nelse:\n  snapshot\n');
    assert.equal(result.executableValid, true);
    assert.equal(result.outline[0].path, 'body.0');
    assert.deepEqual(result.outline[0].children.map((node) => node.path), ['body.0.then.0', 'body.0.else.0']);
    assert.equal(result.outline[0].children[0].children[0].path, 'body.0.then.0.body.0');
});

test('maps diagnostic paths exactly and falls back through parent paths', () => {
    const sourceMap = {'body.0': {line: 3, column: 1, endLine: 3, endColumn: 12}} as const;
    assert.deepEqual(rangeForPath('body.0.expr.args.4', sourceMap, 'x'), sourceMap['body.0']);
    assert.equal(rangeForPath('imports.0', {}, 'use resolves "x" as r').line, 1);
});

test('indexes variables, imports, entities, checkpoints and resolves', () => {
    const result = analyzeDsl('use entity_rules "orders" as e\nuse resolves "browser" as r\nlet value = query entity "orders" {}\nfill e.order.total with value\nclick r.submit\nuse checkpoint "save" with {value: value}\n', {
        entityRulesResolver: {resolveProfile: () => ({profile: {
            profileName: 'orders', entities: [{entityKey: 'order', businessTag: 'orders', kind: 'form', fields: [{fieldKey: 'total', targetKind: 'form.field'}], actions: [], columns: [], rowActions: [], supportedQueries: ['form.fields']}],
        }, diagnostics: []})},
        resolveResolver: {resolveBundle: () => ({resolves: {submit: {}}, diagnostics: []})},
    });
    assert.equal(result.executableValid, true);
    assert.deepEqual(result.symbols.filter((symbol) => symbol.role === 'definition').map((symbol) => symbol.name), ['e', 'r', 'value']);
    assert.ok(result.symbols.some((symbol) => symbol.kind === 'entity-reference' && symbol.name === 'e.order.total'));
    assert.ok(result.symbols.some((symbol) => symbol.kind === 'resolve-reference' && symbol.name === 'r.submit'));
    assert.ok(result.symbols.some((symbol) => symbol.kind === 'checkpoint-reference' && symbol.name === 'save'));
});

test('keeps invalid source non-executable while returning a parse diagnostic', () => {
    const result = analyzeDsl('if input.ready:\n  nope\n');
    assert.equal(result.executableValid, false);
    assert.equal(result.diagnostics[0].source, 'parse');
    assert.equal(result.diagnostics[0].code, 'ERR_DSL_PARSE');
    assert.equal(result.outline.length, 0);
});
