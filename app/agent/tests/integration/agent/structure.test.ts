import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../../../../packages/agent/harness/src');

const directoryNames = (directory: string): string[] => fs.readdirSync(directory, {withFileTypes: true})
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

test('agent implementation is grouped by layered Harness responsibilities instead of flat files', () => {
    const entries = fs.readdirSync(root, {withFileTypes: true});
    assert.equal(entries.some((entry) => entry.isFile()), false);
    assert.deepEqual(
        directoryNames(root),
        ['agent', 'execution', 'knowledge', 'public', 'session', 'world'],
    );
    assert.deepEqual(
        directoryNames(path.join(root, 'agent')),
        ['conversation', 'governance', 'interaction', 'loop', 'model', 'tools', 'trace'],
    );
    assert.deepEqual(
        directoryNames(path.join(root, 'knowledge')),
        ['discovery', 'guidance', 'library'],
    );
    assert.deepEqual(
        directoryNames(path.join(root, 'execution')),
        ['continuation', 'debug', 'evaluation', 'program', 'react', 'report', 'runtime'],
    );
    assert.deepEqual(
        directoryNames(path.join(root, 'execution', 'debug')),
        ['agent', 'contracts', 'effects', 'history', 'patching', 'program', 'provenance', 'query', 'recovery', 'runtime', 'tools', 'transaction'],
    );
    assert.deepEqual(
        directoryNames(path.join(root, 'execution', 'evaluation')),
        ['analysis', 'core', 'corpus', 'faults', 'report', 'run', 'scenario'],
    );
});
