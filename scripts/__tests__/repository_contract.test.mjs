import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {TEST_GATE_MAX_MS} from '../test_gate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

test('root package scripts only address existing workspace directories', () => {
    for (const [name, command] of Object.entries(packageJson.scripts)) {
        const matches = [...String(command).matchAll(/pnpm\s+-C\s+([^\s]+)/g)];
        for (const match of matches) {
            const directory = path.resolve(root, match[1]);
            assert.equal(
                existsSync(path.join(directory, 'package.json')),
                true,
                `script ${name} points to missing package directory ${match[1]}`,
            );
        }
    }
});

test('root typecheck delegates to package typecheck contracts', () => {
    assert.equal(packageJson.scripts['typecheck:agent'], 'pnpm --filter ./app/agent typecheck');
    assert.equal(packageJson.scripts['typecheck:extension'], 'pnpm --filter ./app/extension typecheck');
});

test('default test gate has a five minute hard upper bound', () => {
    assert.equal(packageJson.scripts.test, 'node scripts/test_gate.mjs');
    assert.equal(TEST_GATE_MAX_MS, 300_000);
});

test('documentation index only lists existing documents', () => {
    const source = readFileSync(path.join(root, 'docs/README.md'), 'utf8');
    const references = [...source.matchAll(/`((?:Contract|Runtime|Architecture|Development)\/[^`]+\.md)`/g)]
        .map((match) => match[1]);
    assert.ok(references.length > 0);
    for (const reference of references) {
        assert.equal(existsSync(path.join(root, 'docs', reference)), true, `missing indexed document: ${reference}`);
    }
});


const currentDocumentationFiles = () => {
    const files = [path.join(root, 'README.md'), path.join(root, 'docs', 'README.md')];
    for (const section of ['Contract', 'Runtime', 'Architecture', 'Development']) {
        const directory = path.join(root, 'docs', section);
        for (const name of readdirSync(directory)) {
            if (!name.endsWith('.md')) {continue;}
            if (section === 'Architecture' && name === 'ProductDeliverySpec.md') {continue;}
            files.push(path.join(directory, name));
        }
    }
    return files;
};

test('current documentation never points at retired pre-package source roots', () => {
    const retiredPatterns = [
        {pattern: /(?<!app\/)agent\/src\//u, label: 'agent/src/'},
        {pattern: /(?<!app\/)agent\/tests\//u, label: 'agent/tests/'},
        {pattern: /(?<!app\/)agent\/debug\//u, label: 'agent/debug/'},
        {pattern: /(?<!app\/)agent\/tree-sitter-rpa-dsl\//u, label: 'agent/tree-sitter-rpa-dsl/'},
        {pattern: /(?<!app\/)agent\/\.artifacts\//u, label: 'agent/.artifacts/'},
        {pattern: /(?<!app\/)extension\/src\//u, label: 'extension/src/'},
        {pattern: /docs\/Development\/reports\//u, label: 'docs/Development/reports/'},
        {pattern: /docs\/Development\/SnapshotEntityRecognitionV2Plan\.md/u, label: 'old Snapshot V2 plan path'},
        {pattern: /pnpm\s+-C\s+agent\b/u, label: 'pnpm -C agent'},
        {pattern: /--filter\s+\.\/agent\b/u, label: '--filter ./agent'},
        {pattern: /--filter\s+\.\/extension\b/u, label: '--filter ./extension'},
    ];
    for (const file of currentDocumentationFiles()) {
        const source = readFileSync(file, 'utf8');
        for (const {pattern, label} of retiredPatterns) {
            assert.doesNotMatch(source, pattern, `${path.relative(root, file)} references retired ${label}`);
        }
    }
});

test('current markdown relative links resolve to existing files', () => {
    for (const file of currentDocumentationFiles()) {
        const source = readFileSync(file, 'utf8');
        for (const match of source.matchAll(/\[[^\]]*\]\(([^)]+)\)/gu)) {
            const target = match[1];
            if (/^(?:https?:\/\/|mailto:|#|\/)/u.test(target)) {continue;}
            const relative = target.split('#', 1)[0];
            if (!relative) {continue;}
            assert.equal(
                existsSync(path.resolve(path.dirname(file), relative)),
                true,
                `${path.relative(root, file)} links to missing ${target}`,
            );
        }
    }
});
