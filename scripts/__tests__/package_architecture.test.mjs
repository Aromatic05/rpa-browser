import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const packagesRoot = path.join(root, 'packages');
const appRoot = path.join(root, 'app');

const allowedPackageDependencies = Object.freeze({
    shared: [],
    control: ['shared', 'workflow', 'workspace'],
    script: ['snapshot'],
    snapshot: [],
    workflow: ['script', 'shared'],
    executor: ['script', 'shared', 'snapshot', 'workflow'],
    runner: ['executor', 'script', 'shared', 'snapshot', 'workflow'],
    service: ['executor', 'harness', 'mcp', 'runner', 'script', 'shared', 'workbench', 'workflow', 'workspace'],
    workbench: ['executor', 'harness', 'script', 'shared', 'workflow'],
    authoring: ['executor', 'runner', 'script', 'shared', 'snapshot', 'workflow'],
    mcp: ['executor', 'runner', 'script', 'shared'],
    workspace: ['authoring', 'executor', 'mcp', 'runner', 'shared', 'workflow'],
    harness: ['executor', 'runner', 'script', 'shared', 'snapshot', 'workflow'],
    'ex-workbench': ['shared'],
});

const packageNamespaces = Object.freeze({
    core: Object.freeze([
        {key: 'script', domain: 'script'},
        {key: 'shared', domain: 'shared'},
        {key: 'snapshot', domain: 'snapshot'},
        {key: 'workflow', domain: 'workflow'},
    ]),
    agent: Object.freeze([
        {key: 'authoring', domain: 'authoring'},
        {key: 'control', domain: 'control'},
        {key: 'executor', domain: 'executor'},
        {key: 'harness', domain: 'harness'},
        {key: 'mcp', domain: 'mcp'},
        {key: 'runner', domain: 'runner'},
        {key: 'service', domain: 'service'},
        {key: 'workbench', domain: 'workbench'},
        {key: 'workspace', domain: 'workspace'},
    ]),
    extension: Object.freeze([
        {key: 'ex-workbench', domain: 'workbench'},
    ]),
});

const readJson = (filePath) => JSON.parse(readFileSync(filePath, 'utf8'));
const packageEntries = Object.entries(packageNamespaces).flatMap(([namespace, specs]) => specs.map(({key, domain}) => {
    const directory = path.join(packagesRoot, namespace, domain);
    return [key, {
        name: key,
        domain,
        namespace,
        directory,
        manifest: readJson(path.join(directory, 'package.json')),
    }];
}));
const packageDirectories = packageEntries.map(([name]) => name).sort();
const packages = new Map(packageEntries);
const packagesByManifestName = new Map(packageEntries.map(([name, pkg]) => [pkg.manifest.name, name]));
const packageDirectory = (name) => {
    const pkg = packages.get(name);
    assert.ok(pkg, `unknown package ${name}`);
    return pkg.directory;
};

const workspaceDependencies = (manifest) => {
    const names = new Set();
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const dependency of Object.keys(manifest[field] ?? {})) {
            if (!dependency.startsWith('@rpa/')) {continue;}
            names.add(packagesByManifestName.get(dependency) ?? dependency.slice('@rpa/'.length));
        }
    }
    return [...names].sort();
};

const walkSourceFiles = (directory) => {
    if (!existsSync(directory)) {return [];}
    const files = [];
    const walk = (current) => {
        for (const entry of readdirSync(current, {withFileTypes: true})) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile() && /\.(?:[cm]?[jt]sx?)$/u.test(entry.name)) {
                files.push(full);
            }
        }
    };
    walk(directory);
    return files;
};

const moduleSpecifiers = (source) => {
    const specifiers = [];
    const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"]+)\1/gu;
    for (const match of source.matchAll(pattern)) {specifiers.push(match[2]);}
    return specifiers;
};

const isInside = (candidate, directory) => candidate === directory || candidate.startsWith(`${directory}${path.sep}`);

const assertRelativeTypeScriptGraphIsAcyclic = (directory, label) => {
    const files = walkSourceFiles(directory).filter((filePath) => filePath.endsWith('.ts'));
    const fileSet = new Set(files.map((filePath) => path.resolve(filePath)));
    const graph = new Map(files.map((filePath) => [path.resolve(filePath), []]));
    const resolveRelativeModule = (filePath, specifier) => {
        const base = path.resolve(path.dirname(filePath), specifier);
        for (const candidate of [base, `${base}.ts`, path.join(base, 'index.ts')]) {
            const resolved = path.resolve(candidate);
            if (fileSet.has(resolved)) {return resolved;}
        }
        return null;
    };
    for (const filePath of files) {
        const resolvedFile = path.resolve(filePath);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = resolveRelativeModule(filePath, specifier);
            if (target) {graph.get(resolvedFile).push(target);}
        }
    }
    const visiting = new Set();
    const visited = new Set();
    const stack = [];
    const visit = (filePath) => {
        if (visited.has(filePath)) {return;}
        if (visiting.has(filePath)) {
            const start = stack.indexOf(filePath);
            const cycle = [...stack.slice(start), filePath]
                .map((entry) => path.relative(root, entry))
                .join(' -> ');
            assert.fail(`${label} dependency cycle: ${cycle}`);
        }
        visiting.add(filePath);
        stack.push(filePath);
        for (const target of graph.get(filePath) ?? []) {visit(target);}
        stack.pop();
        visiting.delete(filePath);
        visited.add(filePath);
    };
    for (const filePath of graph.keys()) {visit(filePath);}
};

const workspaceRoots = [
    ...[...packages.values()].map((pkg) => ({kind: 'package', name: pkg.name, directory: pkg.directory, manifest: pkg.manifest})),
    ...['agent', 'extension', 'launcher'].map((name) => {
        const directory = path.join(appRoot, name);
        return {kind: 'app', name, directory, manifest: readJson(path.join(directory, 'package.json'))};
    }),
];

const declaredRpaDependencies = new Map(workspaceRoots.map((workspace) => [
    workspace.directory,
    new Set(workspaceDependencies(workspace.manifest)),
]));

test('package namespaces and package identities follow the physical ownership model', () => {
    assert.deepEqual(
        readdirSync(packagesRoot, {withFileTypes: true}).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort(),
        Object.keys(packageNamespaces).sort(),
    );
    assert.deepEqual(packageDirectories, Object.keys(allowedPackageDependencies).sort());
    for (const [namespace, specs] of Object.entries(packageNamespaces)) {
        const namespaceRoot = path.join(packagesRoot, namespace);
        const actualDomains = readdirSync(namespaceRoot, {withFileTypes: true})
            .filter((entry) => entry.isDirectory() && existsSync(path.join(namespaceRoot, entry.name, 'package.json')))
            .map((entry) => entry.name)
            .sort();
        assert.deepEqual(actualDomains, specs.map(({domain}) => domain).sort(), `${namespace} package set must match the declared namespace`);
    }
    for (const [name, pkg] of packages) {
        assert.match(pkg.domain, /^[a-z][a-z0-9]*$/u, `physical package domain must be one lowercase word: ${pkg.domain}`);
        if (pkg.namespace === 'extension') {
            assert.equal(name, `ex-${pkg.domain}`, `extension/${pkg.domain} key must use the ex- prefix`);
        } else {
            assert.equal(name, pkg.domain, `${pkg.namespace}/${pkg.domain} key must equal the canonical domain`);
        }
        assert.equal(pkg.manifest.name, `@rpa/${name}`, `${pkg.namespace}/${pkg.domain} package identity must follow namespace naming`);
    }
});

test('package namespace dependencies never cross Agent and Extension runtimes', () => {
    const allowedNamespaces = Object.freeze({
        core: new Set(['core']),
        agent: new Set(['agent', 'core']),
        extension: new Set(['extension', 'core']),
    });
    for (const [name, pkg] of packages) {
        for (const dependency of workspaceDependencies(pkg.manifest)) {
            const target = packages.get(dependency);
            assert.ok(target, `${name} depends on unknown workspace package ${dependency}`);
            assert.equal(
                allowedNamespaces[pkg.namespace].has(target.namespace),
                true,
                `${pkg.namespace}/${name} must not depend on ${target.namespace}/${dependency}`,
            );
        }
    }
});

test('package dependency graph follows the declared DAG and contains no cycle', () => {
    const graph = new Map();
    for (const [name, pkg] of packages) {
        const actual = workspaceDependencies(pkg.manifest);
        const allowed = new Set(allowedPackageDependencies[name]);
        for (const dependency of actual) {
            assert.equal(packages.has(dependency), true, `${name} depends on unknown workspace package ${dependency}`);
            assert.equal(allowed.has(dependency), true, `${name} must not depend on ${dependency}`);
        }
        graph.set(name, actual);
    }

    const visiting = new Set();
    const visited = new Set();
    const stack = [];
    const visit = (name) => {
        if (visited.has(name)) {return;}
        if (visiting.has(name)) {
            const start = stack.indexOf(name);
            assert.fail(`package dependency cycle: ${[...stack.slice(start), name].join(' -> ')}`);
        }
        visiting.add(name);
        stack.push(name);
        for (const dependency of graph.get(name) ?? []) {visit(dependency);}
        stack.pop();
        visiting.delete(name);
        visited.add(name);
    };
    for (const name of graph.keys()) {visit(name);}
});

test('package exports are explicit single-word facades with no wildcard surface', () => {
    for (const [name, pkg] of packages) {
        const exportsMap = pkg.manifest.exports;
        assert.equal(typeof exportsMap, 'object', `${name} must declare an exports map`);
        const publicDirectory = path.join(pkg.directory, 'src', 'public');
        const exportedFiles = new Set();

        for (const [key, target] of Object.entries(exportsMap)) {
            assert.match(key, /^\.\/[a-z][a-z0-9]*$/u, `${name} export key must be a single-word subpath: ${key}`);
            const expectedTarget = `./src/public/${key.slice(2)}.ts`;
            assert.equal(target, expectedTarget, `${name} export ${key} must route through its public facade`);
            const targetPath = path.join(pkg.directory, target);
            assert.equal(existsSync(targetPath), true, `${name} export ${key} points to missing ${target}`);
            exportedFiles.add(path.basename(targetPath));
            const source = readFileSync(targetPath, 'utf8');
            assert.doesNotMatch(source, /\bexport\s+(?:type\s+)?\*/u, `${name} ${key} must not wildcard-export internals`);
        }

        const publicFiles = readdirSync(publicDirectory)
            .filter((entry) => statSync(path.join(publicDirectory, entry)).isFile() && entry.endsWith('.ts'))
            .sort();
        assert.deepEqual(publicFiles, [...exportedFiles].sort(), `${name} public facades and package exports must match exactly`);
    }
});

test('package source roots contain no flat production modules', () => {
    for (const [name, pkg] of packages) {
        const sourceRoot = path.join(pkg.directory, 'src');
        const flatModules = readdirSync(sourceRoot, {withFileTypes: true})
            .filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]sx?)$/u.test(entry.name))
            .map((entry) => entry.name)
            .sort();
        assert.deepEqual(
            flatModules,
            [],
            `${name} production modules must live in an explicit source subdomain instead of src/ root`,
        );
    }
});

test('public facades export only symbols owned by their package', () => {
    const crossPackageReExport = /\bexport\s+(?:type\s+)?\{[\s\S]*?\}\s+from\s+(['"])(@rpa\/[^'"]+)\1/gu;
    for (const [name, pkg] of packages) {
        const publicDirectory = path.join(pkg.directory, 'src', 'public');
        for (const entry of readdirSync(publicDirectory, {withFileTypes: true})) {
            if (!entry.isFile() || !entry.name.endsWith('.ts')) {continue;}
            const filePath = path.join(publicDirectory, entry.name);
            const source = readFileSync(filePath, 'utf8');
            const reExports = [...source.matchAll(crossPackageReExport)].map((match) => match[2]);
            assert.deepEqual(
                reExports,
                [],
                `${name} public facade must not impersonate another package owner: ${path.relative(root, filePath)}`,
            );
        }
    }
});

test('public facade symbols have one owner within each package', () => {
    for (const [name, pkg] of packages) {
        const publicDirectory = path.join(pkg.directory, 'src', 'public');
        const owners = new Map();
        for (const entry of readdirSync(publicDirectory, {withFileTypes: true})) {
            if (!entry.isFile() || !entry.name.endsWith('.ts')) {continue;}
            const source = readFileSync(path.join(publicDirectory, entry.name), 'utf8');
            const exportPattern = /\bexport\s+(?:type\s+)?\{([\s\S]*?)\}\s+from\s+['"][^'"]+['"]/gu;
            for (const match of source.matchAll(exportPattern)) {
                for (const item of match[1].split(',')) {
                    const raw = item.trim();
                    if (!raw) {continue;}
                    const aliasMatch = raw.match(/(?:^|\s)as\s+([A-Za-z_$][\w$]*)$/u);
                    const symbol = aliasMatch?.[1] ?? raw.replace(/^type\s+/u, '').trim().split(/\s+/u)[0];
                    if (!owners.has(symbol)) {owners.set(symbol, new Set());}
                    owners.get(symbol).add(entry.name);
                }
            }
        }
        for (const [symbol, files] of owners) {
            assert.equal(
                files.size,
                1,
                `${name} public symbol must have one facade owner: ${symbol} -> ${[...files].join(', ')}`,
            );
        }
    }
});

test('production sources use only declared package facades and never deep-import sibling packages', () => {
    for (const workspace of workspaceRoots) {
        const declared = declaredRpaDependencies.get(workspace.directory);
        for (const file of walkSourceFiles(path.join(workspace.directory, 'src'))) {
            const source = readFileSync(file, 'utf8');
            for (const specifier of moduleSpecifiers(source)) {
                const scoped = /^(@rpa\/[a-z][a-z0-9-]*)(\/[^/]+)?$/u.exec(specifier);
                if (scoped) {
                    const [, packageName, suffix = ''] = scoped;
                    const dependency = packagesByManifestName.get(packageName);
                    const target = dependency === undefined ? undefined : packages.get(dependency);
                    assert.ok(target, `${path.relative(root, file)} imports unknown ${specifier}`);
                    assert.equal(declared.has(dependency), true, `${path.relative(root, file)} imports undeclared package ${dependency}`);
                    const exportKey = suffix ? `.${suffix}` : '.';
                    assert.equal(
                        Object.prototype.hasOwnProperty.call(target.manifest.exports, exportKey),
                        true,
                        `${path.relative(root, file)} deep-imports non-public ${specifier}`,
                    );
                    continue;
                }

                if (!specifier.startsWith('.')) {continue;}
                const target = path.resolve(path.dirname(file), specifier);
                if (workspace.kind === 'package') {
                    assert.equal(
                        isInside(target, workspace.directory),
                        true,
                        `${path.relative(root, file)} uses a relative import outside package ${workspace.name}: ${specifier}`,
                    );
                    continue;
                }
                if (isInside(target, packagesRoot)) {
                    assert.fail(`${path.relative(root, file)} bypasses package exports with ${specifier}`);
                }
                for (const other of workspaceRoots) {
                    if (other.directory !== workspace.directory && isInside(target, other.directory)) {
                        assert.fail(`${path.relative(root, file)} uses a relative import into workspace ${other.name}: ${specifier}`);
                    }
                }
            }
        }
    }
});

test('Extension Workbench internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('ex-workbench'), 'src'),
        'Extension Workbench',
    );
});

test('Extension Workbench production subdomains follow the declared internal DAG', () => {
    const workbenchRoot = path.join(packageDirectory('ex-workbench'), 'src');
    const allowed = Object.freeze({
        contracts: [],
        i18n: [],
        ui: ['contracts', 'i18n'],
        shell: ['contracts', 'i18n', 'ui'],
        editor: ['contracts', 'i18n', 'shell', 'ui'],
        pages: ['contracts', 'i18n', 'shell', 'ui'],
        public: ['contracts', 'editor', 'i18n', 'pages', 'shell', 'ui'],
    });
    const domainOf = (filePath) => path.relative(workbenchRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(workbenchRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(workbenchRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Workbench source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, workbenchRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Workbench domain dependency must follow the internal DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Backend Workbench internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('workbench'), 'src'),
        'Backend Workbench',
    );
});

test('Workbench facade delegates Agent Session activity projection to its Session relay', () => {
    const facadeRoot = path.join(packageDirectory('workbench'), 'src', 'facade');
    const service = readFileSync(path.join(facadeRoot, 'service.ts'), 'utf8');
    const session = readFileSync(path.join(facadeRoot, 'session.ts'), 'utf8');

    assert.match(service, /createWorkbenchSessionRelay/u);
    assert.doesNotMatch(service, /subscribeActivity|activeThinkingBlocks|sessionToolCalls|actionEntityRefs|sessionChats/u);
    assert.match(session, /subscribeActivity/u);
    assert.match(session, /activeThinkingBlocks/u);
    assert.match(session, /sessionToolCalls/u);
    assert.match(session, /actionEntityRefs/u);
    assert.match(session, /sessionChats/u);
    assertRelativeTypeScriptGraphIsAcyclic(facadeRoot, 'Backend Workbench Facade');
});

test('Workbench Chat durability is storage-first and fail-closed', () => {
    const chatRoot = path.join(packageDirectory('workbench'), 'src', 'chat');
    const repository = readFileSync(path.join(chatRoot, 'repository.ts'), 'utf8');
    const storage = readFileSync(path.join(chatRoot, 'storage.ts'), 'utf8');

    assert.match(storage, /class ChatStorageError/u);
    assert.match(storage, /corrupt Chat log/u);
    assert.doesNotMatch(storage, /safeReadJsonSync/u);

    const persistStart = repository.indexOf('const persist =');
    const durableAppend = repository.indexOf('storage.append(chatId, events)', persistStart);
    const memoryCommit = repository.indexOf('logs.set(chatId, log)', persistStart);
    assert.ok(persistStart >= 0 && durableAppend > persistStart && memoryCommit > durableAppend,
        'Chat repository must persist before advancing its in-memory log');

    const createStart = repository.indexOf('create: (input) =>');
    const createAppend = repository.indexOf('storage.append(chatId, [event])', createStart);
    const createCommit = repository.indexOf('logs.set(chatId, [event])', createStart);
    assert.ok(createStart >= 0 && createAppend > createStart && createCommit > createAppend,
        'Chat creation must persist before exposing the new Chat in memory');
});

test('native Agent Conversation branch identity is owned by Harness conversation', () => {
    const identity = readFileSync(
        path.join(packageDirectory('harness'), 'src', 'agent', 'conversation', 'identity.ts'),
        'utf8',
    );
    const workbenchRoot = path.join(packageDirectory('workbench'), 'src');
    const facadeService = readFileSync(path.join(workbenchRoot, 'facade', 'service.ts'), 'utf8');

    assert.match(identity, /BRANCH_MARKER/u);
    assert.match(facadeService, /createAgentConversationBranchId/u);
    for (const filePath of walkSourceFiles(workbenchRoot)) {
        if (!filePath.endsWith('.ts') || /\.test\.ts$/u.test(filePath)) {continue;}
        assert.doesNotMatch(
            readFileSync(filePath, 'utf8'),
            /:branch:/u,
            `Workbench must not encode the native conversation branch ABI: ${path.relative(workbenchRoot, filePath)}`,
        );
    }
});


test('Workbench saved Run service delegates live debugger execution state', () => {
    const runtimeRoot = path.join(packageDirectory('workbench'), 'src', 'run', 'runtime');
    const service = readFileSync(path.join(runtimeRoot, 'service.ts'), 'utf8');
    const execution = readFileSync(path.join(runtimeRoot, 'execution.ts'), 'utf8');
    const reducer = readFileSync(path.join(packageDirectory('workbench'), 'src', 'run', 'reducer.ts'), 'utf8');

    assert.match(service, /createSavedAutomationExecutionRuntime/u);
    assert.match(service, /launchStorage\.load\(runId\)/u);
    assert.doesNotMatch(service, /type RuntimeExecution|executeObserved|crossBarrier|scheduleAdvance|requestPause/u);
    assert.match(execution, /type RuntimeExecution/u);
    assert.match(execution, /createSavedAutomationExecutionRuntime/u);
    assert.match(execution, /executeObserved/u);
    assert.match(execution, /crossBarrier/u);
    assert.match(execution, /RunExecutionPort/u);
    assert.match(execution, /toRunPause/u);
    assert.doesNotMatch(execution, /const runPauseFrom/u);
    assert.match(reducer, /toRunLocation/u);
    assert.doesNotMatch(reducer, /programId: location\.programId/u);
    assertRelativeTypeScriptGraphIsAcyclic(runtimeRoot, 'Backend Workbench Run Runtime');
});


test('Backend Workbench production subdomains follow the declared internal DAG', () => {
    const workbenchRoot = path.join(packageDirectory('workbench'), 'src');
    const allowed = Object.freeze({
        authoring: [],
        chat: [],
        draft: [],
        run: [],
        entity: ['presentation'],
        presentation: ['chat', 'run'],
        program: ['draft'],
        resource: ['draft'],
        facade: ['authoring', 'chat', 'entity', 'program', 'resource', 'run'],
        public: ['chat', 'entity', 'facade', 'resource', 'run'],
    });
    const domainOf = (filePath) => path.relative(workbenchRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(workbenchRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(workbenchRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown backend Workbench source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, workbenchRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Backend Workbench dependency must follow the internal DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Service internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('service'), 'src'),
        'Service',
    );
});

test('Product command parsing and dispatch have separate owners', () => {
    const productRoot = path.join(packageDirectory('service'), 'src', 'product');
    const commandRoot = path.join(productRoot, 'command');
    const productIndex = readFileSync(path.join(productRoot, 'index.ts'), 'utf8');
    const dispatch = readFileSync(path.join(commandRoot, 'dispatch.ts'), 'utf8');
    const errors = readFileSync(path.join(commandRoot, 'error.ts'), 'utf8');
    assert.equal(existsSync(path.join(productRoot, 'command.ts')), false);
    assert.equal(existsSync(path.join(commandRoot, 'index.ts')), false);
    assert.match(productIndex, /\.\/command\/contracts/u);
    assert.match(productIndex, /\.\/command\/parse/u);
    assert.match(productIndex, /\.\/command\/dispatch/u);
    assert.match(dispatch, /classifyWorkbenchProductError/u);
    assert.doesNotMatch(dispatch, /\/not found\/u/u);
    assert.doesNotMatch(dispatch, /ProductCommandError/u);
    assert.match(errors, /WORKBENCH_PRODUCT_ERRORS/u);
    assert.match(errors, /ProductFaultError/u);
    assert.match(errors, /return null/u);
    assertRelativeTypeScriptGraphIsAcyclic(commandRoot, 'Service Product Command');
});

test('Product boundary has one canonical cross-runtime fault contract', () => {
    const readProductionTree = (directory) => walkSourceFiles(directory)
        .filter((filePath) => filePath.endsWith('.ts') && !/\.test\.ts$/u.test(filePath) && !filePath.split(path.sep).includes('__tests__'))
        .map((filePath) => readFileSync(filePath, 'utf8'))
        .join('\n');
    const serviceProduct = readProductionTree(path.join(packageDirectory('service'), 'src', 'product'));
    const extensionProduct = [
        readProductionTree(path.join(root, 'app', 'extension', 'src', 'shared')),
        readProductionTree(path.join(root, 'app', 'extension', 'src', 'content')),
        readProductionTree(path.join(packageDirectory('ex-workbench'), 'src')),
    ].join('\n');
    const sharedProduct = readProductionTree(path.join(packageDirectory('shared'), 'src', 'product'));
    assert.match(sharedProduct, /export type ProductFault/u);
    assert.match(sharedProduct, /export type ProductOperation/u);
    assert.match(serviceProduct, /@rpa\/shared\/product/u);
    assert.match(extensionProduct, /@rpa\/shared\/product/u);
    assert.doesNotMatch(serviceProduct, /ProductCommandError/u);
    assert.doesNotMatch(extensionProduct, /ProductTransportError/u);
});

test('Product event stream projection owns Session synchronization outside ProductController', () => {
    const productRoot = path.join(packageDirectory('service'), 'src', 'product');
    const eventsRoot = path.join(productRoot, 'events');
    const controller = readFileSync(path.join(productRoot, 'controller.ts'), 'utf8');
    const eventLog = readFileSync(path.join(eventsRoot, 'log.ts'), 'utf8');
    const eventProjection = readFileSync(path.join(eventsRoot, 'projection.ts'), 'utf8');
    const publicProduct = readFileSync(path.join(packageDirectory('service'), 'src', 'public', 'product.ts'), 'utf8');

    assert.equal(existsSync(path.join(productRoot, 'events.ts')), false);
    assert.match(eventLog, /createProductEventLog/u);
    assert.match(eventLog, /delete: \(taskId\)/u);
    assert.match(eventProjection, /createProductEventProjection/u);
    assert.match(eventProjection, /subscribeActivity/u);
    assert.match(eventProjection, /effectsEmitted/u);
    assert.match(eventProjection, /retainedTaskIds/u);
    assert.match(eventProjection, /trackers\.delete\(taskId\)/u);
    assert.match(eventProjection, /events\.delete\(taskId\)/u);
    assert.match(controller, /createProductEventProjection/u);
    assert.match(controller, /productError\('ERR_NOT_FOUND'/u);
    assert.doesNotMatch(controller, /type TaskTracker|subscribeActivity|effectsEmitted|toolCalls: Map/u);
    assert.match(publicProduct, /\.\.\/product\/events\/log/u);
    assertRelativeTypeScriptGraphIsAcyclic(eventsRoot, 'Service Product Events');
});


test('Service HTTP server delegates Session and Product route adapters', () => {
    const serviceRoot = path.join(packageDirectory('service'), 'src', 'service');
    const httpRoot = path.join(serviceRoot, 'http');
    const server = readFileSync(path.join(serviceRoot, 'server.ts'), 'utf8');
    const io = readFileSync(path.join(httpRoot, 'io.ts'), 'utf8');
    const session = readFileSync(path.join(httpRoot, 'session.ts'), 'utf8');
    const product = readFileSync(path.join(httpRoot, 'product.ts'), 'utf8');

    assert.match(server, /handleSessionHttpRequest/u);
    assert.match(server, /handleProductHttpRequest/u);
    assert.doesNotMatch(server, /parseInteractionRoute|parseProductRoute|requireRevision|switch \(productRoute\.verb\)/u);
    assert.match(io, /authorizeHttpEndpoint/u);
    assert.match(io, /readJsonBody/u);
    assert.match(session, /handleSessionHttpRequest/u);
    assert.match(product, /handleProductHttpRequest/u);
    assertRelativeTypeScriptGraphIsAcyclic(httpRoot, 'Service HTTP');
});


test('Service production subdomains follow the composition DAG', () => {
    const serviceRoot = path.join(packageDirectory('service'), 'src');
    const allowed = Object.freeze({
        product: [],
        service: ['product'],
        binding: ['service'],
        public: ['product', 'service', 'binding'],
    });
    const domainOf = (filePath) => path.relative(serviceRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(serviceRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(serviceRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Service source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, serviceRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Service domain dependency must follow the composition DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('harness orchestration never owns Playwright runtime objects', () => {
    const harnessManifest = readJson(path.join(packageDirectory('harness'), 'package.json'));
    assert.equal(harnessManifest.dependencies?.playwright, undefined, 'harness must not depend directly on playwright');
    for (const filePath of walkSourceFiles(path.join(packageDirectory('harness'), 'src'))) {
        if (!filePath.endsWith('.ts')) {continue;}
        const source = readFileSync(filePath, 'utf8');
        assert.equal(
            /from\s+['"]playwright['"]|import\(\s*['"]playwright['"]\s*\)/.test(source),
            false,
            `harness must not import playwright directly: ${path.relative(root, filePath)}`,
        );
    }
});

test('Harness Evaluation and Knowledge have dedicated public facades', () => {
    const publicRoot = path.join(packageDirectory('harness'), 'src', 'public');
    const execution = readFileSync(path.join(publicRoot, 'execution.ts'), 'utf8');
    const evaluation = readFileSync(path.join(publicRoot, 'evaluation.ts'), 'utf8');
    const knowledge = readFileSync(path.join(publicRoot, 'knowledge.ts'), 'utf8');
    assert.doesNotMatch(execution, /\.\.\/execution\/evaluation\//u);
    assert.doesNotMatch(execution, /\.\.\/knowledge\/discovery(?:\/|')/u);
    assert.match(evaluation, /\.\.\/execution\/evaluation\//u);
    assert.doesNotMatch(evaluation, /\.\.\/knowledge\/discovery(?:\/|')/u);
    assert.match(knowledge, /\.\.\/knowledge\/discovery(?:\/|')/u);
    assert.doesNotMatch(knowledge, /\.\.\/execution\/evaluation\//u);
});

test('Harness Trace substrate never depends on Execution or Report, and Tools never depend on Trace', () => {
    const harnessRoot = path.join(packageDirectory('harness'), 'src');
    const traceRoot = path.join(harnessRoot, 'agent', 'trace');
    const toolsRoot = path.join(harnessRoot, 'agent', 'tools');
    const forbiddenFromTrace = [
        path.join(harnessRoot, 'execution'),
    ];
    for (const filePath of walkSourceFiles(traceRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                forbiddenFromTrace.some((domain) => isInside(target, domain)),
                false,
                `Trace must stay below Execution/Report: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
    for (const filePath of walkSourceFiles(toolsRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, traceRoot),
                false,
                `Tools must expose observation contracts without depending on Trace: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Workspace owns the canonical Activity instance and Harness consumes only the shared contract', () => {
    const harnessRoot = path.join(packageDirectory('harness'), 'src');
    const sharedActivity = path.join(packageDirectory('shared'), 'src', 'activity', 'workspace.ts');
    const workspaceRuntime = readFileSync(path.join(packageDirectory('workspace'), 'src', 'aggregate', 'runtime.ts'), 'utf8');
    const sessionManager = readFileSync(path.join(harnessRoot, 'session', 'manager.ts'), 'utf8');
    const oldReservation = path.join(harnessRoot, 'agent', 'governance', 'reservation.ts');
    assert.equal(existsSync(sharedActivity), true, 'Shared must own the WorkspaceActivity contract');
    assert.equal(existsSync(oldReservation), false, 'The obsolete Harness reservation model must not coexist with WorkspaceActivity');
    assert.match(workspaceRuntime, /createWorkspaceActivityCoordinator\(\{workspaceId:/u);
    assert.match(sessionManager, /@rpa\/shared\/activity/u);
    assert.doesNotMatch(sessionManager, /activityReservation|WorkspaceActivityReservation/u);
});

test('Harness Session domain owns lifecycle and Service only composes it', () => {
    const harnessRoot = path.join(packageDirectory('harness'), 'src');
    const sessionRoot = path.join(harnessRoot, 'session');
    const sessionFacade = readFileSync(path.join(harnessRoot, 'public', 'session.ts'), 'utf8');
    const sessionStore = readFileSync(path.join(sessionRoot, 'store.ts'), 'utf8');
    const sessionManager = readFileSync(path.join(sessionRoot, 'manager.ts'), 'utf8');
    const harnessManifest = readJson(path.join(packageDirectory('harness'), 'package.json'));
    const serviceProductRoot = path.join(packageDirectory('service'), 'src', 'product');
    const servicePublicRoot = path.join(packageDirectory('service'), 'src', 'public');
    assert.match(sessionFacade, /\bcreateSessionManager\b/u);
    assert.match(sessionFacade, /\bcreateSessionStore\b/u);
    assert.match(sessionFacade, /\bisTerminalSessionState\b/u);
    assert.match(sessionFacade, /\bSessionSnapshot\b/u);
    assert.equal(harnessManifest.exports?.['./session'], './src/public/session.ts');
    assert.equal(existsSync(path.join(sessionRoot, 'manager.ts')), true);
    assert.equal(existsSync(path.join(serviceProductRoot, 'task.ts')), false,
        'Service must not own a duplicate Session terminal-state helper');
    assert.match(sessionStore, /isTerminalSessionState/u);
    assert.doesNotMatch(sessionStore, /record\.state !== 'running'/u,
        'Session retention must not treat paused as terminal');
    assert.match(sessionManager, /interactionCoordinator\.deleteSession\(sessionId\)/u);
    assert.match(sessionManager, /pauseRequests\.delete\(sessionId\)/u);
    for (const filePath of walkSourceFiles(servicePublicRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const source = readFileSync(filePath, 'utf8');
        assert.doesNotMatch(
            source,
            /\bcreateSessionManager\b|\bcreateSessionStore\b|\bSessionSnapshot\b|\bSessionManagerOptions\b/u,
            `${path.relative(root, filePath)} must not re-export Session lifecycle`,
        );
    }
});

test('Session activity buffering is owned by the activity relay, not SessionManager', () => {
    const sessionRoot = path.join(packageDirectory('harness'), 'src', 'session');
    const manager = readFileSync(path.join(sessionRoot, 'manager.ts'), 'utf8');
    const activity = readFileSync(path.join(sessionRoot, 'activity.ts'), 'utf8');
    assert.match(manager, /createSessionActivityRelay/u);
    assert.doesNotMatch(manager, /textBuffers|thinkingBuffers|FlushTimers|setTimeout\s*\(/u);
    assert.match(activity, /textBuffers/u);
    assert.match(activity, /thinkingBuffers/u);
    assert.match(activity, /thinkingActive/u);
    assert.match(activity, /const flush = \(sessionId/u);
    assert.match(activity, /setTimeout\s*\(/u);
    assert.match(manager, /activity\.flush\(sessionId\)/u);
    assert.doesNotMatch(manager, /activity\.flushOutput\(sessionId\)/u,
        'Session settlement must drain the complete Activity relay, not only assistant text');
});

test('Session interaction lifecycle is owned by the interaction coordinator', () => {
    const sessionRoot = path.join(packageDirectory('harness'), 'src', 'session');
    const manager = readFileSync(path.join(sessionRoot, 'manager.ts'), 'utf8');
    const coordinator = readFileSync(path.join(sessionRoot, 'interactions.ts'), 'utf8');
    assert.match(manager, /createSessionInteractionCoordinator/u);
    assert.doesNotMatch(
        manager,
        /interactions\.(request|approve|deny|answer|choose|beginGuidance|returnControl|cancel|expire|listByRun|listBySession|get)\b/u,
    );
    assert.match(coordinator, /handlePausedResult/u);
    assert.match(coordinator, /restoreApprovalInteractions/u);
    assert.match(coordinator, /sweepOrphans/u);
});

test('Session continuation persistence and restart restore are owned by the continuation coordinator', () => {
    const sessionRoot = path.join(packageDirectory('harness'), 'src', 'session');
    const manager = readFileSync(path.join(sessionRoot, 'manager.ts'), 'utf8');
    const continuation = readFileSync(path.join(sessionRoot, 'continuation.ts'), 'utf8');
    assert.match(manager, /createSessionContinuationCoordinator/u);
    assert.doesNotMatch(
        manager,
        /loadContinuation|saveContinuation|deleteContinuation|restoreDurableContinuations|readyPromise/u,
    );
    assert.match(continuation, /loadContinuation/u);
    assert.match(continuation, /saveContinuation/u);
    assert.match(continuation, /deleteContinuation/u);
    assert.match(continuation, /restoreApprovalInteractions/u);
});

test('Harness Debug core never depends on Continuation or Agent Execution adapters', () => {
    const harnessRoot = path.join(packageDirectory('harness'), 'src');
    const executionRoot = path.join(harnessRoot, 'execution');
    const debugRoot = path.join(executionRoot, 'debug');
    const continuationRoot = path.join(executionRoot, 'continuation');
    const programRoot = path.join(executionRoot, 'program');
    const reactRoot = path.join(executionRoot, 'react');
    const agentAdapterRoot = path.join(debugRoot, 'agent');
    for (const filePath of walkSourceFiles(debugRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        if (isInside(filePath, agentAdapterRoot)) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, continuationRoot)
                    || isInside(target, programRoot)
                    || isInside(target, reactRoot)
                    || isInside(target, agentAdapterRoot),
                false,
                `Debug core must stay below Continuation/Execution adapters: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('retained execution savepoint storage is owned outside the live DSL session', () => {
    const executionRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug', 'runtime');
    const session = readFileSync(path.join(executionRoot, 'dsl_session.ts'), 'utf8');
    const savepoints = readFileSync(path.join(executionRoot, 'savepoints.ts'), 'utf8');
    assert.match(session, /createDebugExecutionSavepointStore/u);
    assert.doesNotMatch(session, /const\s+executionSavepoints\s*=\s*new Map|let\s+currentStatementEvent/u);
    assert.match(savepoints, /createDebugExecutionSavepointStore/u);
    assert.match(savepoints, /captureCurrentStatementAt/u);
    assert.match(savepoints, /DebugExecutionSavepointRecord/u);
});

test('saved Program resume is owned outside the live DSL session', () => {
    const executionRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug', 'runtime');
    const session = readFileSync(path.join(executionRoot, 'dsl_session.ts'), 'utf8');
    const resume = readFileSync(path.join(executionRoot, 'resume.ts'), 'utf8');
    assert.match(session, /createDebugExecutionResumer/u);
    assert.doesNotMatch(
        session,
        /lastCheckpointFrameIndex|createProgramResumeContext|recordCompletedCheckpoint|const\s+programSource/u,
    );
    assert.match(resume, /lastCheckpointFrameIndex/u);
    assert.match(resume, /recordCompletedCheckpoint/u);
    assert.match(resume, /runFromSavedState/u);
});

test('retained recovery policy is owned by Debug Recovery rather than the execution session', () => {
    const debugRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug');
    const sessionSource = readFileSync(path.join(debugRoot, 'runtime', 'dsl_session.ts'), 'utf8');
    const policySource = readFileSync(path.join(debugRoot, 'recovery', 'retained_policy.ts'), 'utf8');
    assert.doesNotMatch(sessionSource, /@rpa\/runner\/recovery|normalizeStepEntityRulesControl|aggregateEffectRisk|executedEffectsSince/u);
    assert.match(policySource, /@rpa\/runner\/recovery/u);
    assert.match(policySource, /normalizeStepEntityRulesControl/u);
    assert.match(policySource, /aggregateEffectRisk/u);
    assert.match(policySource, /executedEffectsSince/u);
});

test('retained checkpoint recovery orchestration is owned by Debug Recovery', () => {
    const debugRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug');
    const sessionSource = readFileSync(path.join(debugRoot, 'runtime', 'dsl_session.ts'), 'utf8');
    const orchestratorSource = readFileSync(path.join(debugRoot, 'recovery', 'retained_orchestrator.ts'), 'utf8');
    assert.match(sessionSource, /createRetainedRecoveryOrchestrator/u);
    assert.doesNotMatch(
        sessionSource,
        /runCheckpointRecovery|selectRecovery|recoveryAttemptsByPoint|(?:const|let)\s+pendingRecovery\b|createRecoveryBodyExecutor/u,
    );
    assert.match(orchestratorSource, /runCheckpointRecovery/u);
    assert.match(orchestratorSource, /selectRecovery/u);
    assert.match(orchestratorSource, /attemptsByPoint/u);
    assert.match(orchestratorSource, /createRecoveryBodyExecutor/u);
});

test('rewind candidate planning is owned outside the live execution session', () => {
    const executionRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug', 'runtime');
    const sessionSource = readFileSync(path.join(executionRoot, 'dsl_session.ts'), 'utf8');
    const policySource = readFileSync(path.join(executionRoot, 'rewind_policy.ts'), 'utf8');
    assert.match(sessionSource, /planDslDebugRewind/u);
    assert.doesNotMatch(sessionSource, /\btargetMatch\b|\bnestedTarget\b|\breplayStatements\b|\bcheckpointStack\b/u);
    assert.match(policySource, /buildDebugExecutionHistory/u);
    assert.match(policySource, /isRewindableStatementLocation/u);
    assert.match(policySource, /replayStatements/u);
    assert.match(policySource, /checkpointStack/u);
});

test('rollback execution is owned by Debug Transaction rather than the live execution session', () => {
    const debugRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug');
    const sessionSource = readFileSync(path.join(debugRoot, 'runtime', 'dsl_session.ts'), 'utf8');
    const rollbackSource = readFileSync(path.join(debugRoot, 'transaction', 'rollback.ts'), 'utf8');
    assert.match(sessionSource, /executeDebugRollback/u);
    assert.doesNotMatch(sessionSource, /executePhysicalCompensations|isEmptyWorldViewDiff|compensatedSequences/u);
    assert.match(rollbackSource, /executePhysicalCompensations/u);
    assert.match(rollbackSource, /isEmptyWorldViewDiff/u);
    assert.match(rollbackSource, /compensatedSequences/u);
});

test('durable Debug image and paused-Debug Agent adapter are owned by their implementation domains', () => {
    const harnessRoot = path.join(packageDirectory('harness'), 'src');
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'contracts', 'execution.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'contracts', 'state.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'contracts', 'image.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'runtime', 'image.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'agent', 'runner.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'agent', 'query_runner.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'continuation', 'contracts.ts')), false);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'continuation', 'image.ts')), false);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'runtime', 'contracts.ts')), false);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'runtime', 'state.ts')), false);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'runtime', 'image_contracts.ts')), false);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug', 'runtime', 'agent_runner.ts')), false);
    const debugFacade = readFileSync(path.join(harnessRoot, 'public', 'debug.ts'), 'utf8');
    const executionFacade = readFileSync(path.join(harnessRoot, 'public', 'execution.ts'), 'utf8');
    assert.doesNotMatch(debugFacade, /createPausedDslDebugAgentRunner/u);
    assert.match(executionFacade, /createPausedDslDebugAgentRunner/u);
});

test('retained Debug Agent tools are owned by Debug Tools rather than Debug Runtime', () => {
    const debugRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug');
    const runtimeRoot = path.join(debugRoot, 'runtime');
    const retainedToolsRoot = path.join(debugRoot, 'tools', 'retained');
    assert.equal(existsSync(path.join(runtimeRoot, 'agent_tools.ts')), false);
    for (const moduleName of ['state.ts', 'read.ts', 'mutation.ts', 'control.ts', 'index.ts']) {
        assert.equal(existsSync(path.join(retainedToolsRoot, moduleName)), true);
    }
    const entry = readFileSync(path.join(retainedToolsRoot, 'index.ts'), 'utf8');
    assert.match(entry, /createRetainedDebugReadTools/u);
    assert.match(entry, /createRetainedDebugMutationTools/u);
    assert.match(entry, /createRetainedDebugControlTools/u);
    assert.match(entry, /createRetainedDebugToolState/u);
});

test('Debug Program patch coordination is owned by Patching rather than retained Runtime', () => {
    const debugRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug');
    const runtimeSource = readFileSync(path.join(debugRoot, 'runtime', 'dsl_session.ts'), 'utf8');
    const patchingRoot = path.join(debugRoot, 'patching');
    assert.equal(existsSync(path.join(patchingRoot, 'compile.ts')), true);
    assert.equal(existsSync(path.join(patchingRoot, 'control.ts')), true);
    assert.equal(existsSync(path.join(debugRoot, 'runtime', 'patch_statement.ts')), false);
    assert.match(runtimeSource, /createDebugProgramPatchCoordinator/u);
    assert.doesNotMatch(
        runtimeSource,
        /compileStatementPatch|collectAvailableVariablesAtPath|isDurableProgramPatchStatement|buildDebugProgramOverlay/u,
    );
    const controlSource = readFileSync(path.join(patchingRoot, 'control.ts'), 'utf8');
    assert.match(controlSource, /compileStatementPatch/u);
    assert.match(controlSource, /buildDebugExecutionHistory/u);
    assert.match(controlSource, /isDurableProgramPatchStatement/u);
});

test('Program runner composition delegates retained AgentSession lifecycle', () => {
    const programRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'program');
    const runner = readFileSync(path.join(programRoot, 'runner.ts'), 'utf8');
    const controlLoop = readFileSync(path.join(programRoot, 'control_loop.ts'), 'utf8');
    const continuation = readFileSync(path.join(programRoot, 'continuation.ts'), 'utf8');
    const interactionTool = readFileSync(path.join(programRoot, 'interaction_tool.ts'), 'utf8');
    assert.doesNotMatch(
        runner,
        /createPiAgentSession|createAgentTraceCollector|createAgentContextAccountant|validateModelRequestedInteraction/u,
        'Program runner must remain composition-only',
    );
    assert.equal(
        (runner.match(/createRetainedControlLoop\s*\(/gu) ?? []).length,
        1,
        'Program runner must have one retained control-loop composition point',
    );
    assert.match(controlLoop, /createPiAgentSession/u);
    assert.match(controlLoop, /createAgentTraceCollector/u);
    assert.match(controlLoop, /createAgentContextAccountant/u);
    assert.doesNotMatch(runner, /exportContinuationImage|continuePaused|ERR_AGENT_PROGRAM_CONFLICT/u);
    assert.match(continuation, /exportContinuationImage/u);
    assert.match(continuation, /continuePaused/u);
    assert.match(continuation, /ERR_AGENT_PROGRAM_CONFLICT/u);
    assert.match(interactionTool, /validateModelRequestedInteraction/u);
});

test('WebSocket transport dependency is owned only by shared', () => {
    for (const [name, entry] of packages) {
        if (name === 'shared') {continue;}
        assert.equal(entry.manifest.dependencies?.ws, undefined, `${name} must not own ws transport`);
        assert.equal(entry.manifest.devDependencies?.['@types/ws'], undefined, `${name} must not own ws transport types`);
    }
});

test('runner and harness do not receive arbitrary Workspace lookup capability', () => {
    for (const packageName of ['executor', 'harness']) {
        for (const filePath of walkSourceFiles(path.join(packagesRoot, packageName, 'src'))) {
            if (!filePath.endsWith('.ts')) {continue;}
            const source = readFileSync(filePath, 'utf8');
            assert.equal(
                /\.resolveWorkspace\s*\(/.test(source),
                false,
                `${packageName} must receive a bound Workspace context instead of resolving arbitrary Workspace names: ${path.relative(root, filePath)}`,
            );
        }
    }
});

test('Runner execution closure uses an explicit checkpoint consumer port instead of type-punning Workspace capabilities', () => {
    const source = readFileSync(path.join(packageDirectory('runner'), 'src', 'task', 'run_closure.ts'), 'utf8');
    assert.doesNotMatch(source, /as unknown as/u);
    assert.match(source, /deps\.checkpointProvider\?\.\(\)/u);
    assert.match(source, /deps\.workflowProvider\?\.\(\)/u);
    assert.doesNotMatch(source, /workspace\.checkpoint\.getProvider/u);
    assert.doesNotMatch(source, /workflow:\s*workspace\.workflow/u);
});

test('Step protocol is owned by script rather than executor implementation facade', () => {
    const scriptSteps = readFileSync(path.join(packageDirectory('script'), 'src', 'public', 'steps.ts'), 'utf8');
    const runnerSteps = readFileSync(path.join(packageDirectory('runner'), 'src', 'public', 'steps.ts'), 'utf8');
    const executorManifest = readJson(path.join(packageDirectory('executor'), 'package.json'));
    assert.match(scriptSteps, /\bStepUnion\b/u, 'script steps facade must expose the Step protocol');
    assert.doesNotMatch(runnerSteps, /@rpa\/script\/steps/u, 'runner steps facade must not re-export the Script Step protocol');
    assert.equal(executorManifest.exports?.['./serialization'], undefined, 'executor must not restore a generic serialization facade');
});

test('Workflow package never depends on Executor runtime ownership', () => {
    const workflowRoot = packageDirectory('workflow');
    const manifest = readJson(path.join(workflowRoot, 'package.json'));
    assert.equal(manifest.dependencies?.['@rpa/executor'], undefined);
    for (const filePath of walkSourceFiles(path.join(workflowRoot, 'src'))) {
        if (!filePath.endsWith('.ts')) {continue;}
        const source = readFileSync(filePath, 'utf8');
        assert.doesNotMatch(
            source,
            /@rpa\/executor\//u,
            `Workflow package must not import Executor runtime ownership: ${path.relative(root, filePath)}`,
        );
    }
});


test('Workflow internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('workflow'), 'src'),
        'Workflow',
    );
});

test('Workflow production subdomains follow artifact-storage ownership', () => {
    const workflowRoot = path.join(packageDirectory('workflow'), 'src');
    const allowed = Object.freeze({
        artifact: [],
        storage: ['artifact'],
        public: ['artifact', 'storage'],
    });
    const domainOf = (filePath) => path.relative(workflowRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(workflowRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(workflowRoot, filePath);
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Workflow source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, workflowRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Workflow domain dependency must follow storage -> artifact: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Executor snapshot adapters depend only on the stable Entity Rules contract', () => {
    const executorRoot = path.join(packageDirectory('executor'), 'src');
    const snapshotRoot = path.join(executorRoot, 'snapshot');
    const rulesRoot = path.join(executorRoot, 'rules');
    for (const filePath of walkSourceFiles(snapshotRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            const outsideSnapshot = isInside(target, executorRoot) && !isInside(target, snapshotRoot);
            const allowedRulesContract = isInside(target, rulesRoot) && path.basename(target) === 'contracts';
            assert.equal(
                outsideSnapshot && !allowedRulesContract,
                false,
                `Executor snapshot adapters may depend only on the Entity Rules contract: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Entity Rules core never depends on higher Executor runtime domains', () => {
    const executorRoot = path.join(packageDirectory('executor'), 'src');
    const rulesRoot = path.join(executorRoot, 'rules');
    const forbidden = ['runtime', 'runner', 'dsl', 'checkpoint', 'recording', 'mcp', 'snapshot'];
    for (const filePath of walkSourceFiles(rulesRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                forbidden.some((domain) => isInside(target, path.join(executorRoot, domain))),
                false,
                `Entity Rules core must stay below Executor integration domains: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Runner channel infrastructure is owned below run_steps orchestration', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const runSteps = readFileSync(path.join(runnerRoot, 'task', 'run_steps.ts'), 'utf8');
    const channels = readFileSync(path.join(runnerRoot, 'runtime', 'channels.ts'), 'utf8');
    const control = readFileSync(path.join(runnerRoot, 'task', 'control.ts'), 'utf8');
    const taskRunner = readFileSync(path.join(runnerRoot, 'dsl', 'task_runner.ts'), 'utf8');
    assert.match(runSteps, /\.\.\/runtime\/channels/u);
    assert.doesNotMatch(
        runSteps,
        /queueWaiters|signalWaiters|createResultPipe\s*=|createSignalChannel\s*=|sendSignal\s*=/u,
    );
    assert.match(channels, /createStepsQueue/u);
    assert.match(channels, /createResultPipe/u);
    assert.match(channels, /createSignalChannel/u);
    assert.match(channels, /sendSignal/u);
    assert.match(control, /\.\.\/runtime\/channels/u);
    assert.match(taskRunner, /\.\.\/runtime\/channels/u);
});

test('Runner step executors use the narrow Task Step adapter instead of run_steps', () => {
    const executorsRoot = path.join(packageDirectory('runner'), 'src', 'steps', 'executors');
    for (const filePath of walkSourceFiles(executorsRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const source = readFileSync(filePath, 'utf8');
        const relative = path.relative(executorsRoot, filePath);
        const specifiers = moduleSpecifiers(source);
        assert.deepEqual(
            specifiers.filter((specifier) => /run_steps$/u.test(specifier)),
            [],
            `step executor must not depend on task/run_steps.ts: ${path.relative(root, filePath)}`,
        );
        if (relative === 'checkpoint.ts') {
            assert.equal(specifiers.includes('../../task/step_execution'), true);
            assert.match(source, /executeStepWithRuntimeContracts/u);
        }
    }
});

test('Runner single-Step execution is owned outside run_steps orchestration', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const runSteps = readFileSync(path.join(runnerRoot, 'task', 'run_steps.ts'), 'utf8');
    const stepExecution = readFileSync(path.join(runnerRoot, 'task', 'step_execution.ts'), 'utf8');
    const runtimeFacade = readFileSync(path.join(runnerRoot, 'public', 'runtime.ts'), 'utf8');

    assert.match(runSteps, /\.\/step_execution/u);
    assert.match(stepExecution, /executeStepWithRuntimeContracts/u);
    assert.match(stepExecution, /resolveStepArgsRefs/u);
    assert.match(stepExecution, /resolveStepEntityRulesExecution/u);
    assert.match(stepExecution, /markPageSessionDirtyAfterStep/u);
    assert.doesNotMatch(runSteps, /resolveStepArgsRefs|resolveStepEntityRulesExecution|markPageSessionDirtyAfterStep/u);
    assert.match(runtimeFacade, /\.\.\/task\/step_execution/u);
});

test('Runner execution closure owns Workflow and DSL asset freezing outside run_steps', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const runSteps = readFileSync(path.join(runnerRoot, 'task', 'run_steps.ts'), 'utf8');
    const closure = readFileSync(path.join(runnerRoot, 'task', 'run_closure.ts'), 'utf8');
    assert.match(runSteps, /resolveRunExecutionClosure/u);
    assert.doesNotMatch(
        runSteps,
        /materializeReferencedCheckpointRuntimeSnapshot|validateCheckpointFileForSerialization|isAutomaticRecoveryCheckpoint|\bWorkflow\b/u,
    );
    assert.match(closure, /materializeReferencedCheckpointRuntimeSnapshot/u);
    assert.match(closure, /validateCheckpointFileForSerialization/u);
    assert.match(closure, /checkpointStepResolves/u);
    assert.match(closure, /checkpointBodies/u);
    assert.doesNotMatch(closure, /\bstepResolves:\s*snapshot|\bbodies:\s*snapshot/u);
});

test('RunnerControl delegates in-memory TaskRun state semantics to run_state', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const control = readFileSync(path.join(runnerRoot, 'task', 'control.ts'), 'utf8');
    const state = readFileSync(path.join(runnerRoot, 'task', 'run_state.ts'), 'utf8');
    assert.match(control, /\.\/run_state/u);
    assert.match(control, /createTaskRunState/u);
    assert.doesNotMatch(
        control,
        /type\s+TaskRunState\s*=|const\s+assertRunActive\s*=|const\s+assertRunStatus\s*=|const\s+serializeRunTransition\s*=|createRunExecutionLifecycle/u,
    );
    assert.match(state, /type\s+TaskRunState\s*=/u);
    assert.match(state, /createTaskRunState/u);
    assert.match(state, /serializeRunTransition/u);
    assert.match(state, /settleExecution/u);
    assert.match(state, /haltedCheckpoint/u);
});

test('RunnerControl delegates runSteps promise lifecycle to run_launch', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const control = readFileSync(path.join(runnerRoot, 'task', 'control.ts'), 'utf8');
    const launch = readFileSync(path.join(runnerRoot, 'task', 'run_launch.ts'), 'utf8');
    assert.match(control, /\.\/run_launch/u);
    assert.match(control, /launchTaskRun/u);
    assert.doesNotMatch(control, /\brunSteps\s*\(/u);
    assert.match(launch, /\brunSteps\s*\(/u);
    assert.match(launch, /persistFailedCheckpoint/u);
    assert.match(launch, /settleExecution/u);
});

test('RunnerControl delegates checkpoint store mechanics to run_persistence', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const control = readFileSync(path.join(runnerRoot, 'task', 'control.ts'), 'utf8');
    const persistence = readFileSync(path.join(runnerRoot, 'task', 'run_persistence.ts'), 'utf8');
    assert.match(control, /\.\/run_persistence/u);
    assert.match(control, /createRunCheckpointPersistence/u);
    assert.doesNotMatch(
        control,
        /createTaskCheckpointStore|runtime\.checkpointStore|\.checkpoints\.(get|set|has|delete)\b|\.load\s*\(|\.flush\s*\(|toTaskRunCheckpoint|checkpointLoaded|checkpointEnabled/u,
    );
    assert.match(persistence, /createTaskCheckpointStore/u);
    assert.match(persistence, /store\.load/u);
    assert.match(persistence, /store\.flush/u);
    assert.match(persistence, /toTaskRunCheckpoint/u);
    assert.match(persistence, /const\s+previous\s*=\s*store\.checkpoints\.get/u);
});

test('Authoring internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('authoring'), 'src'),
        'Authoring',
    );
});

test('Authoring production subdomains follow the human-participation DAG', () => {
    const authoringRoot = path.join(packageDirectory('authoring'), 'src');
    const allowed = Object.freeze({
        entity: [],
        annotator: ['entity'],
        recording: [],
        public: ['annotator', 'entity', 'recording'],
    });
    const domainOf = (filePath) => path.relative(authoringRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(authoringRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(authoringRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Authoring source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, authoringRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Authoring domain dependency must follow the human-participation DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Annotator projection protocol parsing is owned outside the controller', () => {
    const annotatorRoot = path.join(packageDirectory('authoring'), 'src', 'annotator');
    const controller = readFileSync(path.join(annotatorRoot, 'controller.ts'), 'utf8');
    const protocol = readFileSync(path.join(annotatorRoot, 'protocol.ts'), 'utf8');

    assert.match(controller, /\.\/protocol/u);
    assert.match(controller, /parseAnnotatorEnvelope/u);
    assert.match(protocol, /parseProjectionApplyPayload/u);
    assert.match(protocol, /parseProjectionSavePayload/u);
    assert.match(protocol, /assertAllowedKeys/u);
    assert.match(protocol, /requireSemantic/u);
    assert.doesNotMatch(
        controller,
        /requirePayload|requireAnnotatorProtocol|assertAllowedKeys|requireSemantic|requireApply|optionalExpectedRevision|assertOptionalBoolean/u,
    );
    assertRelativeTypeScriptGraphIsAcyclic(annotatorRoot, 'Authoring Annotator');
});


test('Legacy Annotator actions enter through a dedicated control module', () => {
    const annotatorRoot = path.join(packageDirectory('authoring'), 'src', 'annotator');
    const legacyRoot = path.join(annotatorRoot, 'legacy');
    const controller = readFileSync(path.join(annotatorRoot, 'controller.ts'), 'utf8');
    assert.equal(existsSync(path.join(annotatorRoot, 'legacy.ts')), false);
    assert.match(controller, /\.\/legacy\/control/u);
    assertRelativeTypeScriptGraphIsAcyclic(legacyRoot, 'Authoring Legacy Annotator');
});

test('Recording subdomain source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('authoring'), 'src', 'recording'),
        'Authoring Recording',
    );
});

test('RecordingControl delegates browser capture lifecycle to capture/lifecycle', () => {
    const recordingRoot = path.join(packageDirectory('authoring'), 'src', 'recording');
    const control = readFileSync(path.join(recordingRoot, 'control.ts'), 'utf8');
    const lifecycle = readFileSync(path.join(recordingRoot, 'capture', 'lifecycle.ts'), 'utf8');
    assert.match(control, /\.\/capture\/lifecycle/u);
    assert.doesNotMatch(
        control,
        /setRecorderRuntimeEnabled|stopAcceptingWorkspaceRecordingEvents|awaitWorkspaceRecordingEvents|disableWorkspaceRecordingState|ensureRecorder\s*\(/u,
    );
    assert.match(lifecycle, /setRecorderRuntimeEnabled/u);
    assert.match(lifecycle, /stopAcceptingWorkspaceRecordingEvents/u);
    assert.match(lifecycle, /awaitWorkspaceRecordingEvents/u);
    assert.match(lifecycle, /disableWorkspaceRecording/u);
    assert.match(lifecycle, /ensureRecorder/u);
});

test('RecordingControl delegates checkpoint.record workflow to checkpoint/control', () => {
    const recordingRoot = path.join(packageDirectory('authoring'), 'src', 'recording');
    const control = readFileSync(path.join(recordingRoot, 'control.ts'), 'utf8');
    const checkpointControl = readFileSync(path.join(recordingRoot, 'checkpoint', 'control.ts'), 'utf8');
    assert.match(control, /\.\/checkpoint\/control/u);
    assert.match(control, /createCheckpointRecordControl/u);
    assert.doesNotMatch(
        control,
        /checkpoint\.record\.|buildRecordedCheckpoint|checkpointEntityRuleOptions|checkpointStepSummary|requireCheckpointEntityRuleOption|getCheckpointRecordingSession|startCheckpointRecording|finishCheckpointRecording|clearCheckpointRecording/u,
    );
    for (const actionType of [
        'checkpoint.record.start',
        'checkpoint.record.stop',
        'checkpoint.record.get',
        'checkpoint.record.cancel',
        'checkpoint.record.save',
    ]) {
        assert.match(checkpointControl, new RegExp(actionType.replaceAll('.', '\\.'), 'u'));
    }
});

test('RecordingControl delegates play lifecycle to replay/control and Replay core lives under replay/runtime', () => {
    const recordingRoot = path.join(packageDirectory('authoring'), 'src', 'recording');
    const control = readFileSync(path.join(recordingRoot, 'control.ts'), 'utf8');
    const replayControl = readFileSync(path.join(recordingRoot, 'replay', 'control.ts'), 'utf8');
    const replayRuntime = path.join(recordingRoot, 'replay', 'runtime.ts');
    assert.match(control, /\.\/replay\/control/u);
    assert.match(control, /createReplayControl/u);
    assert.doesNotMatch(
        control,
        /play\.(start|stop)|activeReplay|beginReplay|cancelReplay|endReplay|replayRecording|PLAY_(STARTED|PROGRESS|FAILED|COMPLETED|CANCELED|STEP)/u,
    );
    assert.match(replayControl, /play\.start/u);
    assert.match(replayControl, /play\.stop/u);
    assert.match(replayControl, /activeReplay/u);
    assert.match(replayControl, /replayRecording/u);
    assert.equal(existsSync(replayRuntime), true);
    assert.equal(existsSync(path.join(recordingRoot, 'replay.ts')), false);
});

test('RecordingControl delegates record.event ingress to capture/control', () => {
    const recordingRoot = path.join(packageDirectory('authoring'), 'src', 'recording');
    const control = readFileSync(path.join(recordingRoot, 'control.ts'), 'utf8');
    const captureControl = readFileSync(path.join(recordingRoot, 'capture', 'control.ts'), 'utf8');
    assert.match(control, /\.\/capture\/control/u);
    assert.match(control, /createRecordingCaptureControl/u);
    assert.doesNotMatch(
        control,
        /record\.event|RecorderEvent|ingestRecordPayload|trackWorkspaceRecordingEvent|isWorkspaceRecordingEnabled/u,
    );
    assert.match(captureControl, /record\.event/u);
    assert.match(captureControl, /trackWorkspaceRecordingEvent/u);
    assert.match(captureControl, /ingestRecordPayload/u);
    assert.match(captureControl, /awaitExecutableTab/u);
});


test('Checkpoint program contract is owned by script rather than executor runtime facade', () => {
    const scriptCheckpoint = readFileSync(path.join(packageDirectory('script'), 'src', 'public', 'checkpoint.ts'), 'utf8');
    const executorCheckpoint = readFileSync(path.join(packageDirectory('executor'), 'src', 'public', 'checkpoint.ts'), 'utf8');
    const executorLanguage = readFileSync(path.join(packageDirectory('executor'), 'src', 'public', 'language.ts'), 'utf8');
    assert.match(scriptCheckpoint, /\bCheckpointProvider\b/u, 'script checkpoint facade must expose the provider contract');
    assert.match(scriptCheckpoint, /\bCheckpoint\b/u, 'script checkpoint facade must expose the program model');
    assert.doesNotMatch(executorCheckpoint, /\bisAutomaticRecoveryCheckpoint\b|\bCheckpointProvider\b/u, 'executor checkpoint facade must expose runtime behavior only');
    assert.doesNotMatch(executorLanguage, /\bCheckpointProvider\b/u, 'executor language facade must not own Checkpoint provider contract');
    assert.doesNotMatch(executorCheckpoint, /\bCheckpointRuntimeSnapshot\b/u, 'checkpoint facade must not own the DSL runtime closure');
    assert.match(executorLanguage, /\bCheckpointRuntimeSnapshot\b/u, 'language facade must own the DSL runtime closure');
});

test('Checkpoint core never depends on DSL implementation', () => {
    const checkpointRoot = path.join(packageDirectory('executor'), 'src', 'checkpoint');
    const dslRoot = path.join(packageDirectory('executor'), 'src', 'dsl');
    for (const filePath of walkSourceFiles(checkpointRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, dslRoot),
                false,
                `Checkpoint core must expose ports/contracts rather than import DSL implementation: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Checkpoint runtime never depends on Runner package', () => {
    const checkpointRoot = path.join(packageDirectory('executor'), 'src', 'checkpoint');
    for (const filePath of walkSourceFiles(checkpointRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            assert.equal(
                specifier.startsWith('@rpa/runner/'),
                false,
                `Checkpoint runtime must stay below Runner: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Checkpoint recovery service never depends on DSL runtime', () => {
    const recoveryRoot = path.join(packageDirectory('executor'), 'src', 'checkpoint', 'recovery');
    const dslRoot = path.join(packageDirectory('executor'), 'src', 'dsl');
    for (const filePath of walkSourceFiles(recoveryRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, dslRoot),
                false,
                `Checkpoint recovery must receive a body-execution port instead of importing DSL runtime: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Workspace execution ownership types are exposed only by the execution facade', () => {
    const executorRoot = path.join(packageDirectory('executor'), 'src');
    const contextFacade = readFileSync(path.join(executorRoot, 'public', 'context.ts'), 'utf8');
    const executionFacade = readFileSync(path.join(executorRoot, 'public', 'execution.ts'), 'utf8');
    for (const symbol of ['WorkspaceExecutionIntent', 'WorkspaceExecutionLease', 'WorkspaceExecutionOwnerKind']) {
        assert.doesNotMatch(contextFacade, new RegExp(`\\b${symbol}\\b`, 'u'));
        assert.match(executionFacade, new RegExp(`\\b${symbol}\\b`, 'u'));
    }
});

test('Executor runtime infrastructure never depends on Runner package', () => {
    const runtimeRoot = path.join(packageDirectory('executor'), 'src', 'runtime');
    for (const filePath of walkSourceFiles(runtimeRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            assert.equal(
                specifier.startsWith('@rpa/runner/'),
                false,
                `Executor runtime must stay below Runner: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Step resolve injection and operation classification are Script semantics', () => {
    const scriptSteps = readFileSync(path.join(packageDirectory('script'), 'src', 'public', 'steps.ts'), 'utf8');
    const scriptEffects = readFileSync(path.join(packageDirectory('script'), 'src', 'public', 'effects.ts'), 'utf8');
    const runnerRuntime = readFileSync(path.join(packageDirectory('runner'), 'src', 'public', 'runtime.ts'), 'utf8');
    const runnerSteps = readFileSync(path.join(packageDirectory('runner'), 'src', 'public', 'steps.ts'), 'utf8');
    assert.match(scriptSteps, /\binjectStepResolve\b/u);
    assert.match(scriptEffects, /\bclassifyBrowserOperation\b/u);
    assert.doesNotMatch(runnerRuntime, /\binjectStepResolve\b/u);
    assert.doesNotMatch(runnerSteps, /\bclassifyBrowserOperation\b|\bgetBrowserOperationStaticClassification\b/u);
});

test('DSL statement interpreter delegates runtime contracts and step execution bridge', () => {
    const runtimeRoot = path.join(packageDirectory('executor'), 'src', 'dsl', 'runtime');
    const interpreter = readFileSync(path.join(runtimeRoot, 'run_dsl.ts'), 'utf8');
    const contracts = readFileSync(path.join(runtimeRoot, 'contracts.ts'), 'utf8');
    const stepExecution = readFileSync(path.join(runtimeRoot, 'step_execution.ts'), 'utf8');
    const credentialPort = readFileSync(path.join(runtimeRoot, 'credentials', 'step_port.ts'), 'utf8');

    assert.match(contracts, /export type RunDslContext/u);
    assert.match(contracts, /export type StepExecutionPort/u);
    assert.match(contracts, /export type ExpectedWorldPrecondition/u);
    assert.match(stepExecution, /export const emitStepAndWait/u);
    assert.match(stepExecution, /export const observedRevisionFromMeta/u);
    assert.doesNotMatch(interpreter, /export type RunDslContext|export type StepExecutionPort|export type ExpectedWorldPrecondition/u);
    assert.doesNotMatch(interpreter, /classifyBrowserOperation|UNKNOWN_EFFECT_SEMANTICS|export const observedRevisionFromMeta/u);
    assert.match(interpreter, /from '\.\/contracts'/u);
    assert.match(interpreter, /from '\.\/step_execution'/u);
    assert.match(credentialPort, /from '\.\.\/contracts'/u);
    assert.doesNotMatch(credentialPort, /from '\.\.\/run_dsl'/u);
});

test('DSL debugger has one root source-line breakpoint identity', () => {
    const debugRoot = path.join(packageDirectory('executor'), 'src', 'dsl', 'debug');
    const breakpointSource = readFileSync(path.join(debugRoot, 'breakpoints.ts'), 'utf8');
    assert.match(breakpointSource, /event\.location\.programId !== 'main'/u);
    for (const filePath of walkSourceFiles(path.join(packageDirectory('executor'), 'src'))) {
        if (!filePath.endsWith('.ts')) {continue;}
        assert.doesNotMatch(
            readFileSync(filePath, 'utf8'),
            /\bbreakpointPaths\b/u,
            `Executor production code must use source-line DslBreakpoint only: ${path.relative(root, filePath)}`,
        );
    }
});


test('DSL core never depends on Executor integration runtime or Runner internals', () => {
    const executorRoot = path.join(packageDirectory('executor'), 'src');
    const dslRoot = path.join(packageDirectory('executor'), 'src', 'dsl');
    const runtimeRoot = path.join(executorRoot, 'runtime');
    for (const filePath of walkSourceFiles(dslRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (specifier.startsWith('@rpa/runner/')) {
                assert.fail(`DSL core must stay below Runner: ${path.relative(root, filePath)} -> ${specifier}`);
            }
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, runtimeRoot),
                false,
                `DSL core must expose language ports instead of importing integration runtime: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Runner ExecutorFn is exposed only by the Steps facade', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const runtimeFacade = readFileSync(path.join(runnerRoot, 'public', 'runtime.ts'), 'utf8');
    const stepsFacade = readFileSync(path.join(runnerRoot, 'public', 'steps.ts'), 'utf8');
    assert.doesNotMatch(runtimeFacade, /\bExecutorFn\b/u);
    assert.match(stepsFacade, /\bExecutorFn\b/u);
});

test('Runner owns Runner-backed DSL adapters, not the language facade', () => {
    const language = readFileSync(path.join(packageDirectory('executor'), 'src', 'public', 'language.ts'), 'utf8');
    const runnerDsl = readFileSync(path.join(packageDirectory('runner'), 'src', 'public', 'dsl.ts'), 'utf8');
    assert.doesNotMatch(language, /\bcreateDslTaskRunner\b|\brunDslSourceWithRunner\b|\brunDslWithRunner\b/u);
    assert.match(runnerDsl, /\bcreateRunnerDslStepExecutionPort\b/u);
    assert.match(runnerDsl, /\brunDslSourceWithRunner\b/u);
});


test('PageSession business Entity runtime has explicit view/query/target owners', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const sessionRoot = path.join(runnerRoot, 'session');
    const entityRoot = path.join(sessionRoot, 'entity');
    const publicSession = readFileSync(path.join(runnerRoot, 'public', 'session.ts'), 'utf8');
    const sessionIndex = readFileSync(path.join(sessionRoot, 'index.ts'), 'utf8');
    assert.equal(existsSync(path.join(sessionRoot, 'entity_view.ts')), false);
    assert.doesNotMatch(sessionIndex, /entity_view|\.\/entity/u);
    assert.match(publicSession, /\.\.\/session\/entity\/view/u);
    assert.match(publicSession, /\.\.\/session\/entity\/query/u);
    assert.match(publicSession, /\.\.\/session\/entity\/target/u);
    assert.match(publicSession, /\.\.\/session\/entity\/lookup/u);
    assertRelativeTypeScriptGraphIsAcyclic(entityRoot, 'Runner PageSession Entity');
});

test('Runner internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('runner'), 'src'),
        'Runner',
    );
});


test('Runner production subdomains follow runtime-session-recovery-task ownership', () => {
    const runnerRoot = path.join(packageDirectory('runner'), 'src');
    const allowed = Object.freeze({
        runtime: [],
        page: [],
        session: ['runtime'],
        recovery: ['page', 'runtime', 'session'],
        task: ['recovery', 'runtime', 'session'],
        steps: ['page', 'runtime', 'session', 'task'],
        dsl: ['runtime', 'task'],
        hotreload: ['runtime', 'steps'],
        public: ['dsl', 'hotreload', 'page', 'recovery', 'runtime', 'session', 'steps', 'task'],
    });
    const domainOf = (filePath) => path.relative(runnerRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(runnerRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(runnerRoot, filePath);
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Runner source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, runnerRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Runner domain dependency must follow runtime/session/recovery/task hierarchy: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('DSL internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('executor'), 'src', 'dsl'),
        'DSL',
    );
});

test('Executor internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('executor'), 'src'),
        'Executor',
    );
});

test('Executor production subdomains follow the declared internal DAG', () => {
    const executorRoot = path.join(packageDirectory('executor'), 'src');
    const allowed = Object.freeze({
        checkpoint: [],
        rules: [],
        dsl: ['checkpoint', 'rules'],
        snapshot: ['rules'],
        runtime: ['checkpoint', 'dsl', 'rules'],
        public: ['checkpoint', 'dsl', 'rules', 'runtime', 'snapshot'],
    });
    const domainOf = (filePath) => path.relative(executorRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(executorRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(executorRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Executor source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, executorRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Executor domain dependency must follow the internal DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('MCP workspace tool handlers are owned by capability modules and one factory', () => {
    const mcpRoot = path.join(packageDirectory('mcp'), 'src');
    const toolsRoot = path.join(mcpRoot, 'tools');
    const handlersRoot = path.join(toolsRoot, 'handlers');
    const runtimeFacade = readFileSync(path.join(mcpRoot, 'public', 'runtime.ts'), 'utf8');
    assert.equal(existsSync(path.join(toolsRoot, 'handlers.ts')), false);
    assert.equal(existsSync(path.join(handlersRoot, 'index.ts')), false);
    assert.match(runtimeFacade, /\.\.\/tools\/handlers\/factory/u);
    assert.match(runtimeFacade, /\.\.\/tools\/handlers\/contracts/u);
    assertRelativeTypeScriptGraphIsAcyclic(handlersRoot, 'MCP Workspace Tool Handlers');
});

test('MCP internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('mcp'), 'src'),
        'MCP',
    );
});


test('MCP production subdomains follow schema-tools-server-runtime ownership', () => {
    const mcpRoot = path.join(packageDirectory('mcp'), 'src');
    const allowed = Object.freeze({
        schema: [],
        tools: ['schema'],
        server: ['tools'],
        runtime: ['server', 'tools'],
        public: ['runtime', 'schema', 'server', 'tools'],
    });
    const domainOf = (filePath) => path.relative(mcpRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(mcpRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(mcpRoot, filePath);
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown MCP source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, mcpRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `MCP domain dependency must follow schema -> tools -> server -> runtime: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Workspace internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('workspace'), 'src'),
        'Workspace',
    );
});


test('Workspace production subdomains follow browser-aggregate ownership', () => {
    const workspaceRoot = path.join(packageDirectory('workspace'), 'src');
    const allowed = Object.freeze({
        browser: [],
        aggregate: ['browser'],
        public: ['aggregate', 'browser'],
    });
    const domainOf = (filePath) => path.relative(workspaceRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(workspaceRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(workspaceRoot, filePath);
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Workspace source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, workspaceRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Workspace domain dependency must follow aggregate -> browser: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Harness internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packageDirectory('harness'), 'src'),
        'Harness',
    );
});

test('Harness production domains follow world/knowledge -> agent -> execution -> session ownership', () => {
    const harnessRoot = path.join(packageDirectory('harness'), 'src');
    const allowed = Object.freeze({
        world: [],
        knowledge: [],
        agent: ['world'],
        execution: ['agent', 'knowledge', 'world'],
        session: ['agent', 'execution'],
        public: ['agent', 'execution', 'knowledge', 'session', 'world'],
    });
    const domainOf = (filePath) => path.relative(harnessRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(harnessRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(harnessRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Harness source domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, harnessRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Harness dependency must follow world/knowledge -> agent -> execution -> session: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Harness Knowledge subdomains follow their declared internal DAG', () => {
    const knowledgeRoot = path.join(packageDirectory('harness'), 'src', 'knowledge');
    const allowed = Object.freeze({
        library: [],
        guidance: ['library'],
        discovery: ['library'],
    });
    const domainOf = (filePath) => path.relative(knowledgeRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(knowledgeRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(knowledgeRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Harness Knowledge domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, knowledgeRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Harness Knowledge dependency must follow its internal DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Harness Agent subdomains follow their declared internal DAG', () => {
    const agentRoot = path.join(packageDirectory('harness'), 'src', 'agent');
    const allowed = Object.freeze({
        conversation: [],
        interaction: [],
        model: [],
        tools: [],
        trace: ['tools'],
        governance: ['trace'],
        loop: ['conversation', 'model'],
    });
    const domainOf = (filePath) => path.relative(agentRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(agentRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(agentRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Harness Agent domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, agentRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Harness Agent dependency must follow its internal DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Harness Execution subdomains follow runtime -> react/debug/program/continuation/evaluation/report ownership', () => {
    const executionRoot = path.join(packageDirectory('harness'), 'src', 'execution');
    const allowed = Object.freeze({
        runtime: [],
        react: ['runtime'],
        debug: ['react', 'runtime'],
        program: ['debug', 'react', 'runtime'],
        continuation: ['debug'],
        evaluation: ['runtime'],
        report: ['runtime'],
    });
    const domainOf = (filePath) => path.relative(executionRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(executionRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(executionRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Harness Execution domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, executionRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Harness Execution dependency must follow its internal DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Harness Evaluation subdomains follow their declared internal DAG', () => {
    const evaluationRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'evaluation');
    const allowed = Object.freeze({
        core: [],
        scenario: ['core'],
        run: ['core'],
        report: ['core', 'run'],
        corpus: ['core', 'report', 'run', 'scenario'],
        faults: ['core', 'corpus', 'run', 'scenario'],
        analysis: ['core', 'corpus', 'faults', 'run'],
    });
    const domainOf = (filePath) => path.relative(evaluationRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(evaluationRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(evaluationRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Harness Evaluation domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, evaluationRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Harness Evaluation dependency must follow its internal DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('Harness Debug subdomains follow their declared internal DAG', () => {
    const debugRoot = path.join(packageDirectory('harness'), 'src', 'execution', 'debug');
    const allowed = Object.freeze({
        effects: [],
        program: [],
        query: [],
        transaction: ['effects'],
        history: ['program'],
        provenance: ['query'],
        contracts: ['effects', 'history', 'program', 'provenance', 'query', 'transaction'],
        patching: ['contracts', 'history', 'program'],
        recovery: ['contracts', 'effects', 'transaction'],
        runtime: ['contracts', 'effects', 'history', 'patching', 'program', 'provenance', 'query', 'recovery', 'transaction'],
        tools: ['contracts', 'query'],
        agent: ['contracts', 'query', 'recovery', 'runtime', 'tools'],
    });
    const domainOf = (filePath) => path.relative(debugRoot, filePath).split(path.sep)[0];
    for (const filePath of walkSourceFiles(debugRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const relative = path.relative(debugRoot, filePath);
        if (relative.split(path.sep).includes('__tests__') || /\.test\.ts$/u.test(relative)) {continue;}
        const sourceDomain = domainOf(filePath);
        assert.ok(Object.hasOwn(allowed, sourceDomain), `unknown Harness Debug domain: ${relative}`);
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            if (!isInside(target, debugRoot)) {continue;}
            const targetDomain = domainOf(target);
            if (targetDomain === sourceDomain) {continue;}
            assert.equal(
                allowed[sourceDomain].includes(targetDomain),
                true,
                `Harness Debug dependency must follow its internal DAG: ${relative} -> ${specifier}`,
            );
        }
    }
});

test('RunSteps execution contract depends on executor registry port, not concrete hotreload host', () => {
    const source = readFileSync(path.join(packageDirectory('runner'), 'src', 'runtime', 'contracts.ts'), 'utf8');
    assert.match(source, /\bStepExecutorRegistryPort\b/u);
    assert.doesNotMatch(source, /\bRunnerPluginHost\b|hotreload\/plugin_host/u);
});
