import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createPrefixRouteSnapshot,
    dispatchPrefixRoute,
    resolvePrefixRoute,
} from '@rpa/shared/route';

test('PrefixRoute resolves the longest matching prefix and exposes the remaining operation', async () => {
    const calls: string[] = [];
    const snapshot = createPrefixRouteSnapshot<string, string>([
        {prefix: 'checkpoint', handle: async (_input, match) => {calls.push(`checkpoint:${match.operation}`); return 'base';}},
        {prefix: 'checkpoint.record', handle: async (_input, match) => {calls.push(`record:${match.operation}`); return 'record';}},
    ]);

    assert.equal(await dispatchPrefixRoute(snapshot, 'checkpoint.record.start', 'input'), 'record');
    assert.deepEqual(calls, ['record:start']);
    assert.deepEqual(resolvePrefixRoute(snapshot, 'checkpoint.save')?.match, {
        prefix: 'checkpoint',
        operation: 'save',
    });
});

test('PrefixRoute matches complete dotted segments rather than raw string prefixes', () => {
    const snapshot = createPrefixRouteSnapshot([{prefix: 'tab', handle: () => true}]);
    assert.equal(resolvePrefixRoute(snapshot, 'tab.open')?.match.operation, 'open');
    assert.equal(resolvePrefixRoute(snapshot, 'table.open'), null);
    assert.equal(resolvePrefixRoute(snapshot, 'tabular'), null);
});

test('PrefixRoute snapshot rejects duplicate prefixes', () => {
    assert.throws(
        () => createPrefixRouteSnapshot([
            {prefix: 'agent', handle: () => true},
            {prefix: 'agent', handle: () => false},
        ]),
        /duplicate route prefix: agent/u,
    );
});

test('PrefixRoute snapshot rejects malformed prefixes', () => {
    for (const prefix of ['', '.tab', 'tab.', 'tab..open', 'Tab', 'tab/open']) {
        assert.throws(
            () => createPrefixRouteSnapshot([{prefix, handle: () => true}]),
            /invalid route prefix/u,
            prefix,
        );
    }
});
