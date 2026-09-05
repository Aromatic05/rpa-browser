import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const agentRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const repoRoot = path.resolve(agentRoot, '../..');
const snapshotRoot = path.join(repoRoot, 'packages/executor/src/snapshot');
const snapshotCoreRoot = path.join(repoRoot, 'packages/snapshot/src');
const semanticsRoot = path.join(repoRoot, 'packages/semantics/src');

const runtimeExpectedBranches: Record<string, readonly string[]> = {
    '.': ['annotator', 'performance', 'projection', 'rules', 'session'],
    rules: ['runtime'],
};

const coreExpectedBranches: Record<string, readonly string[]> = {
    observation: ['analysis', 'capture', 'model', 'replay'],
    indexes: ['locator', 'ownership', 'relation'],
    components: ['control', 'form', 'shared', 'table'],
    'components/control': ['action', 'assembly', 'capture', 'model'],
    'components/form': ['assembly', 'capture', 'model', 'replay'],
    'components/table': ['assembly', 'capture', 'model'],
};

const moduleRanks: Record<string, number> = {
    'observation/model': 0,
    'indexes/relation': 1,
    'indexes/locator': 1,
    'indexes/ownership': 1,
    'observation/analysis': 2,
    'observation/capture': 3,
    'observation/replay': 3,
    'components/shared': 4,
    'components/control/model': 5,
    'components/control/assembly': 6,
    'components/control/capture': 7,
    'components/control/action': 8,
    'components/form/model': 9,
    'components/form/assembly': 10,
    'components/form/capture': 11,
    'components/form/replay': 11,
    'components/table/model': 12,
    'components/table/assembly': 13,
    'components/table/capture': 14,
    'semantics/control': 15,
    'semantics/query': 16,
    'semantics/binding': 17,
    'rules/runtime': 18,
    session: 19,
    projection: 20,
    annotator: 21,
    performance: 22,
};

const legacyDirectoryNames = new Set([
    'analysis',
    'capture',
    'component',
    'control',
    'entity_rule',
    'form',
    'laboratory',
    'locator',
    'ownership',
    'relation',
]);

const listDirectories = (directory: string): string[] => fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

const listFiles = (directory: string): string[] => fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();

const walkTypescript = (directory: string): string[] => fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
        const target = path.join(directory, entry.name);
        if (entry.isDirectory()) {return walkTypescript(target);}
        return entry.isFile() && entry.name.endsWith('.ts') ? [target] : [];
    });

const moduleOf = (filePath: string): string | null => {
    if (filePath.startsWith(semanticsRoot + path.sep)) {
        const relative = path.relative(semanticsRoot, filePath).split(path.sep);
        return relative[0] === 'control' || relative[0] === 'query' || relative[0] === 'binding'
            ? `semantics/${relative[0]}`
            : null;
    }
    const root = filePath.startsWith(snapshotCoreRoot + path.sep) ? snapshotCoreRoot : snapshotRoot;
    const relative = path.relative(root, filePath).split(path.sep);
    if (relative[0] === 'observation' && relative.length >= 3) {return relative.slice(0, 2).join('/');}
    if (relative[0] === 'indexes' && relative.length >= 3) {return relative.slice(0, 2).join('/');}
    if (relative[0] === 'rules' && relative.length >= 3) {return relative.slice(0, 2).join('/');}
    if (relative[0] === 'session' && relative.length >= 2) {return 'session';}
    if (relative[0] === 'projection' && relative.length >= 2) {return 'projection';}
    if (relative[0] === 'annotator' && relative.length >= 2) {return 'annotator';}
    if (relative[0] === 'performance' && relative.length >= 2) {return 'performance';}
    if (relative[0] === 'components' && relative[1] === 'shared') {return 'components/shared';}
    if (relative[0] === 'components'
        && (relative[1] === 'control' || relative[1] === 'form' || relative[1] === 'table')
        && relative.length >= 4) {
        return relative.slice(0, 3).join('/');
    }
    return null;
};

const resolveRelativeImport = (sourceFile: string, specifier: string): string | null => {
    const base = path.resolve(path.dirname(sourceFile), specifier);
    const sourceBase = /\.js$/u.test(base) ? base.slice(0, -3) : base;
    for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.d.ts`,
        `${sourceBase}.ts`,
        `${sourceBase}.d.ts`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.d.ts'),
    ]) {
        if (fs.existsSync(candidate)) {return candidate;}
    }
    return null;
};

test('snapshot folders contain peer modules at each branch', () => {
    assert.deepEqual(listFiles(snapshotRoot), ['index.ts']);
    for (const [relative, expected] of Object.entries(runtimeExpectedBranches)) {
        const directory = relative === '.' ? snapshotRoot : path.join(snapshotRoot, relative);
        assert.deepEqual(listDirectories(directory), [...expected].sort(), relative);
        assert.deepEqual(listFiles(directory), ['index.ts'], relative);
    }

    assert.deepEqual(listDirectories(snapshotCoreRoot), ['components', 'indexes', 'observation', 'public']);
    assert.deepEqual(listFiles(snapshotCoreRoot), []);
    for (const [relative, expected] of Object.entries(coreExpectedBranches)) {
        const directory = path.join(snapshotCoreRoot, relative);
        assert.deepEqual(listDirectories(directory), [...expected].sort(), relative);
        assert.deepEqual(listFiles(directory), ['index.ts'], relative);
    }
    assert.deepEqual(listDirectories(path.join(snapshotCoreRoot, 'public')), []);
    assert.ok(listFiles(path.join(snapshotCoreRoot, 'public')).every((name) => name.endsWith('.ts')));

    assert.deepEqual(listDirectories(semanticsRoot), ['binding', 'control', 'public', 'query']);
    assert.deepEqual(listFiles(semanticsRoot), []);
    assert.deepEqual(listDirectories(path.join(semanticsRoot, 'public')), []);
    assert.ok(listFiles(path.join(semanticsRoot, 'public')).every((name) => name.endsWith('.ts')));

    for (const modulePath of Object.keys(moduleRanks)) {
        const isCore = modulePath.startsWith('observation/')
            || modulePath.startsWith('indexes/')
            || modulePath.startsWith('components/');
        const isSemantics = modulePath.startsWith('semantics/');
        const directory = isSemantics
            ? path.join(semanticsRoot, modulePath.slice('semantics/'.length))
            : path.join(isCore ? snapshotCoreRoot : snapshotRoot, modulePath);
        assert.equal(listDirectories(directory).length, 0, `${modulePath} must be a leaf module`);
        assert.ok(listFiles(directory).every((name) => name.endsWith('.ts')), modulePath);
    }

    assert.equal(fs.existsSync(path.join(agentRoot, 'src/entity_rules')), false);
    assert.equal(fs.existsSync(path.join(snapshotRoot, 'entity_rule')), false);
    for (const name of listDirectories(snapshotRoot)) {
        assert.equal(legacyDirectoryNames.has(name), false, `legacy top-level snapshot directory: ${name}`);
    }
});

test('snapshot dependencies point inward and never reverse layer direction', () => {
    const importPattern = /(?:from\s+|import\s*\()(['"])(\.[^'"]+)\1/g;
    for (const sourceFile of [
        ...walkTypescript(snapshotCoreRoot),
        ...walkTypescript(semanticsRoot),
        ...walkTypescript(snapshotRoot),
    ]) {
        if (path.basename(sourceFile) === 'index.ts'
            || sourceFile.startsWith(path.join(snapshotCoreRoot, 'public') + path.sep)
            || sourceFile.startsWith(path.join(semanticsRoot, 'public') + path.sep)) {continue;}
        const sourceModule = moduleOf(sourceFile);
        assert.ok(sourceModule, `unclassified snapshot source: ${path.relative(snapshotRoot, sourceFile)}`);
        const sourceRank = moduleRanks[sourceModule];
        const source = fs.readFileSync(sourceFile, 'utf8');

        for (const match of source.matchAll(importPattern)) {
            const specifier = match[2];
            const targetFile = resolveRelativeImport(sourceFile, specifier);
            assert.ok(targetFile, `${path.relative(snapshotRoot, sourceFile)} has unresolved import ${specifier}`);

            if (!targetFile.startsWith(snapshotRoot + path.sep)
                && !targetFile.startsWith(snapshotCoreRoot + path.sep)
                && !targetFile.startsWith(semanticsRoot + path.sep)) {
                const sharedAnnotatorContract = path.resolve(
                    agentRoot,
                    '../../shared/annotator-contract/index.d.ts',
                );
                if (targetFile === sharedAnnotatorContract) {
                    assert.equal(
                        path.relative(snapshotRoot, sourceFile),
                        'annotator/contracts.ts',
                        'only annotator/contracts.ts may import the shared annotator contract',
                    );
                    assert.match(
                        source,
                        /export type\s*\{[\s\S]*?\}\s*from\s*['"]\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/shared\/annotator-contract\/index\.js['"]/u,
                        'shared annotator contract import must remain type-only',
                    );
                    continue;
                }
                assert.equal(sourceModule, 'rules/runtime', `${sourceModule} must not import project code outside snapshot`);
                continue;
            }

            const targetModule = moduleOf(targetFile);
            if (!targetModule) {continue;}
            const targetRank = moduleRanks[targetModule];
            assert.ok(
                targetRank <= sourceRank,
                `${sourceModule} must not depend on higher layer ${targetModule}: ${path.relative(snapshotRoot, sourceFile)}`,
            );
        }
    }
});
