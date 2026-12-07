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
    assert.equal(packageJson.scripts['typecheck:launcher'], 'pnpm --filter ./app/launcher typecheck');
    assert.equal(packageJson.scripts['typecheck:agent'], 'pnpm --filter ./app/agent typecheck');
    assert.equal(packageJson.scripts['typecheck:extension'], 'pnpm --filter ./app/extension typecheck');
    assert.equal(packageJson.scripts['typecheck:workbench'], 'pnpm --filter @rpa/ex-workbench typecheck');
    assert.equal(
        packageJson.scripts.typecheck,
        'pnpm typecheck:launcher && pnpm typecheck:agent && pnpm typecheck:extension && pnpm typecheck:workbench',
    );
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

const walkFiles = (directory, accept, skipDirectory = () => false) => {
    if (!existsSync(directory)) {return [];}
    const result = [];
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            if (!skipDirectory(entry.name, fullPath)) {
                result.push(...walkFiles(fullPath, accept, skipDirectory));
            }
            continue;
        }
        if (entry.isFile() && accept(entry.name, fullPath)) {result.push(fullPath);}
    }
    return result;
};

const currentDocumentationFiles = () => {
    const files = [path.join(root, 'README.md'), path.join(root, 'docs', 'README.md')];
    for (const section of ['Contract', 'Runtime', 'Architecture', 'Development']) {
        const directory = path.join(root, 'docs', section);
        files.push(...walkFiles(
            directory,
            (name, fullPath) => name.endsWith('.md')
                && fullPath !== path.join(root, 'docs', 'Architecture', 'ProductDeliverySpec.md'),
        ));
    }
    for (const sourceRoot of [path.join(root, 'app'), path.join(root, 'packages')]) {
        files.push(...walkFiles(
            sourceRoot,
            (name) => name.endsWith('.md'),
            (name) => name === 'node_modules' || name === 'dist' || name === '.artifacts',
        ));
    }
    return [...new Set(files)];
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

test('current documentation exact repository paths resolve to existing files or directories', () => {
    const prefixes = ['app/', 'packages/', 'docs/', 'scripts/'];
    const gitignoredPaths = new Set(
        readFileSync(path.join(root, '.gitignore'), 'utf8')
            .split(/\r?\n/u)
            .map((line) => line.trim().replace(/\/$/u, ''))
            .filter((line) => line.length > 0 && !line.startsWith('#')),
    );
    for (const file of currentDocumentationFiles()) {
        const source = readFileSync(file, 'utf8');
        for (const match of source.matchAll(/`([^`\n]+)`/gu)) {
            const candidate = match[1].trim().replace(/[.,;:]$/u, '');
            if (!prefixes.some((prefix) => candidate.startsWith(prefix))) {continue;}
            if (/[\s*{}<>|\[\]]/u.test(candidate)) {continue;}
            const normalized = candidate.replace(/\/$/u, '');
            if (gitignoredPaths.has(normalized)) {continue;}
            assert.equal(
                existsSync(path.join(root, normalized)),
                true,
                `${path.relative(root, file)} references missing repository path ${candidate}`,
            );
        }
    }
});

const documentationCoverage = () => {
    const source = readFileSync(path.join(root, 'docs', 'Development', 'DocumentationCoverage.md'), 'utf8');
    const rows = new Map();
    for (const match of source.matchAll(/^\| `([^`]+)` \| ([^|]+) \|/gmu)) {
        const sourcePath = match[1];
        const ownerDocs = [...match[2].matchAll(/`([^`]+\.md)`/gu)].map((item) => item[1]);
        rows.set(sourcePath, ownerDocs);
    }
    return rows;
};

const packageRoots = () => [path.join(root, 'packages'), path.join(root, 'app')]
    .flatMap((base) => walkFiles(
        base,
        (name) => name === 'package.json',
        (name) => name === 'node_modules' || name === 'dist',
    ))
    .map((manifest) => path.dirname(manifest));

const productionSourceFiles = (directory) => walkFiles(
    directory,
    (name) => /\.(?:ts|tsx|vue)$/u.test(name)
        && !/\.(?:test|spec)\.(?:ts|tsx)$/u.test(name),
    (name) => name === '__tests__' || name === 'node_modules' || name === 'dist',
);

const lineCount = (file) => {
    const source = readFileSync(file, 'utf8');
    if (source.length === 0) {return 0;}
    return source.split(/\r?\n/u).length;
};

const productionFirstLevelSubsystems = () => {
    const packagePrefix = `${path.join(root, 'packages')}${path.sep}`;
    const packageOwners = packageRoots().filter((directory) => directory.startsWith(packagePrefix));
    const appOwners = ['agent', 'extension', 'launcher'].map((name) => path.join(root, 'app', name));
    const result = [];
    for (const ownerRoot of [...packageOwners, ...appOwners]) {
        const src = path.join(ownerRoot, 'src');
        if (!existsSync(src)) {continue;}
        for (const entry of readdirSync(src, {withFileTypes: true})) {
            if (!entry.isDirectory()) {continue;}
            const directory = path.join(src, entry.name);
            const loc = productionSourceFiles(directory).reduce((sum, file) => sum + lineCount(file), 0);
            if (loc >= 400) {
                result.push({directory, loc});
            }
        }
    }
    return result;
};

test('documentation coverage rows point to real source and owner documents', () => {
    const coverage = documentationCoverage();
    assert.ok(coverage.size > 0, 'documentation coverage table is empty');
    for (const [sourcePath, ownerDocs] of coverage) {
        assert.equal(existsSync(path.join(root, sourcePath)), true, `coverage source does not exist: ${sourcePath}`);
        assert.ok(ownerDocs.length > 0, `coverage source has no owner document: ${sourcePath}`);
        for (const ownerDoc of ownerDocs) {
            assert.equal(existsSync(path.join(root, ownerDoc)), true, `coverage owner does not exist: ${ownerDoc}`);
        }
    }
});

test('every source package has a documentation owner', () => {
    const coverage = documentationCoverage();
    for (const packageRoot of packageRoots()) {
        const relative = path.relative(root, packageRoot).replaceAll('\\', '/');
        assert.ok(coverage.has(relative), `source package is undocumented: ${relative}`);
    }
});

test('every production subsystem at or above 400 LOC has a documentation owner', () => {
    const coverage = documentationCoverage();
    const undocumented = productionFirstLevelSubsystems()
        .filter(({directory}) => !coverage.has(path.relative(root, directory).replaceAll('\\', '/')))
        .map(({directory, loc}) => `${path.relative(root, directory).replaceAll('\\', '/')} (${loc} LOC)`);
    assert.deepEqual(undocumented, [], `undocumented production subsystems:\n${undocumented.join('\n')}`);
});
