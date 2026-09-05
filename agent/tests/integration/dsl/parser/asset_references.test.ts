import test from 'node:test';
import assert from 'node:assert/strict';
import {rewriteDslAssetReference, scanDslAssetReferences} from '../../../../src/program/dsl/asset_references';

test('resource refactor rewrites only parser-confirmed checkpoint references', () => {
    const source = `use checkpoint "login"\nif input.retry:\n  let repaired = use checkpoint "login"\nelse:\n  use checkpoint "login-copy"\n`;
    const rewritten = rewriteDslAssetReference(source, {kind: 'checkpoint', from: 'login', to: 'sign-in'});
    assert.equal(rewritten.replacements, 2);
    assert.equal(rewritten.source, `use checkpoint "sign-in"\nif input.retry:\n  let repaired = use checkpoint "sign-in"\nelse:\n  use checkpoint "login-copy"\n`);
    assert.deepEqual([...scanDslAssetReferences(rewritten.source).checkpoints].sort(), ['login-copy', 'sign-in']);
});

test('resource refactor rewrites entity_rules imports without touching another import kind with the same name', () => {
    const source = `use entity_rules "orders" as order\nuse resolves "orders" as recorded\noutput done = input.done\n`;
    const rewritten = rewriteDslAssetReference(source, {kind: 'entity_rules', from: 'orders', to: 'purchase-orders'});
    assert.equal(rewritten.replacements, 1);
    assert.equal(rewritten.source, `use entity_rules "purchase-orders" as order\nuse resolves "orders" as recorded\noutput done = input.done\n`);
    const references = scanDslAssetReferences(rewritten.source);
    assert.deepEqual([...references.entityRuleProfiles], ['purchase-orders']);
    assert.deepEqual([...references.resolveBundles], ['orders']);
});
