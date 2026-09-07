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
    control: ['shared', 'workspace'],
    script: ['snapshot'],
    snapshot: [],
    workflow: ['script', 'shared'],
    executor: ['script', 'shared', 'snapshot', 'workflow'],
    annotator: ['executor', 'script', 'shared', 'snapshot', 'workflow'],
    recording: ['executor', 'script', 'shared', 'snapshot', 'workflow'],
    mcp: ['executor', 'script', 'shared'],
    workspace: ['annotator', 'executor', 'mcp', 'recording', 'shared', 'workflow'],
    harness: ['executor', 'mcp', 'script', 'shared', 'snapshot', 'workflow', 'workspace'],
    workbench: [],
});

const readJson = (filePath) => JSON.parse(readFileSync(filePath, 'utf8'));
const packageDirectories = readdirSync(packagesRoot, {withFileTypes: true})
    .filter((entry) => entry.isDirectory() && existsSync(path.join(packagesRoot, entry.name, 'package.json')))
    .map((entry) => entry.name)
    .sort();

const packages = new Map(packageDirectories.map((name) => {
    const directory = path.join(packagesRoot, name);
    return [name, {name, directory, manifest: readJson(path.join(directory, 'package.json'))}];
}));

const workspaceDependencies = (manifest) => {
    const names = new Set();
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const name of Object.keys(manifest[field] ?? {})) {
            if (name.startsWith('@rpa/')) {names.add(name.slice('@rpa/'.length));}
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

test('package names are single words and match their @rpa scope names', () => {
    assert.deepEqual(packageDirectories, Object.keys(allowedPackageDependencies).sort());
    for (const [name, pkg] of packages) {
        assert.match(name, /^[a-z][a-z0-9]*$/u, `package directory must be one lowercase word: ${name}`);
        assert.equal(pkg.manifest.name, `@rpa/${name}`);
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

test('production sources use only declared package facades and never deep-import sibling packages', () => {
    for (const workspace of workspaceRoots) {
        const declared = declaredRpaDependencies.get(workspace.directory);
        for (const file of walkSourceFiles(path.join(workspace.directory, 'src'))) {
            const source = readFileSync(file, 'utf8');
            for (const specifier of moduleSpecifiers(source)) {
                const scoped = /^@rpa\/([a-z][a-z0-9]*)(\/[^/]+)?$/u.exec(specifier);
                if (scoped) {
                    const [, dependency, suffix = ''] = scoped;
                    const target = packages.get(dependency);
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

test('Workbench internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'workbench', 'src'),
        'Workbench',
    );
});

test('Workbench production subdomains follow the declared internal DAG', () => {
    const workbenchRoot = path.join(packagesRoot, 'workbench', 'src');
    const allowed = Object.freeze({
        contracts: [],
        ui: ['contracts'],
        shell: ['contracts', 'ui'],
        editor: ['contracts', 'shell', 'ui'],
        pages: ['contracts', 'shell', 'ui'],
        public: ['contracts', 'editor', 'pages', 'shell', 'ui'],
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

test('harness orchestration never owns Playwright runtime objects', () => {
    const harnessManifest = readJson(path.join(packagesRoot, 'harness', 'package.json'));
    assert.equal(harnessManifest.dependencies?.playwright, undefined, 'harness must not depend directly on playwright');
    for (const filePath of walkSourceFiles(path.join(packagesRoot, 'harness', 'src'))) {
        if (!filePath.endsWith('.ts')) {continue;}
        const source = readFileSync(filePath, 'utf8');
        assert.equal(
            /from\s+['"]playwright['"]|import\(\s*['"]playwright['"]\s*\)/.test(source),
            false,
            `harness must not import playwright directly: ${path.relative(root, filePath)}`,
        );
    }
});

test('Harness Trace substrate never depends on Execution or Report, and Tools never depend on Trace', () => {
    const harnessRoot = path.join(packagesRoot, 'harness', 'src');
    const traceRoot = path.join(harnessRoot, 'trace');
    const toolsRoot = path.join(harnessRoot, 'tools');
    const forbiddenFromTrace = [
        path.join(harnessRoot, 'execution'),
        path.join(harnessRoot, 'report'),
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

test('Workspace activity reservation is owned by Harness Governance', () => {
    const harnessRoot = path.join(packagesRoot, 'harness', 'src');
    const governanceReservation = path.join(harnessRoot, 'governance', 'reservation.ts');
    const productReservation = path.join(harnessRoot, 'product', 'reservation.ts');
    const sessionTypes = readFileSync(path.join(harnessRoot, 'session', 'types.ts'), 'utf8');
    const sessionManager = readFileSync(path.join(harnessRoot, 'session', 'manager.ts'), 'utf8');
    assert.equal(existsSync(governanceReservation), true, 'Governance must own workspace activity reservation');
    assert.equal(existsSync(productReservation), false, 'Product must not own workspace activity reservation');
    assert.doesNotMatch(sessionTypes, /\bActivityReservationPort\b|\bActivityOwnerKind\b/u);
    assert.match(sessionManager, /\.\.\/governance\/reservation/u);
});

test('Harness Session lifecycle has its own facade and Service does not re-export it', () => {
    const harnessRoot = path.join(packagesRoot, 'harness', 'src');
    const serviceFacade = readFileSync(path.join(harnessRoot, 'public', 'service.ts'), 'utf8');
    const sessionFacade = readFileSync(path.join(harnessRoot, 'public', 'session.ts'), 'utf8');
    assert.match(sessionFacade, /\bcreateSessionManager\b/u);
    assert.match(sessionFacade, /\bcreateSessionStore\b/u);
    assert.match(sessionFacade, /\bSessionSnapshot\b/u);
    assert.doesNotMatch(serviceFacade, /\bcreateSessionManager\b|\bcreateSessionStore\b|\bSessionSnapshot\b|\bSessionManagerOptions\b/u);
});

test('Session activity buffering is owned by the activity relay, not SessionManager', () => {
    const sessionRoot = path.join(packagesRoot, 'harness', 'src', 'session');
    const manager = readFileSync(path.join(sessionRoot, 'manager.ts'), 'utf8');
    const activity = readFileSync(path.join(sessionRoot, 'activity.ts'), 'utf8');
    assert.match(manager, /createSessionActivityRelay/u);
    assert.doesNotMatch(manager, /textBuffers|thinkingBuffers|FlushTimers|setTimeout\s*\(/u);
    assert.match(activity, /textBuffers/u);
    assert.match(activity, /thinkingBuffers/u);
    assert.match(activity, /setTimeout\s*\(/u);
});

test('Session interaction lifecycle is owned by the interaction coordinator', () => {
    const sessionRoot = path.join(packagesRoot, 'harness', 'src', 'session');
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
    const sessionRoot = path.join(packagesRoot, 'harness', 'src', 'session');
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
    const harnessRoot = path.join(packagesRoot, 'harness', 'src');
    const debugRoot = path.join(harnessRoot, 'debug');
    const continuationRoot = path.join(harnessRoot, 'continuation');
    const executionRoot = path.join(harnessRoot, 'execution');
    for (const filePath of walkSourceFiles(debugRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, continuationRoot) || isInside(target, executionRoot),
                false,
                `Debug core must stay below Continuation/Execution adapters: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('durable Debug image and paused-Debug Agent adapter are owned by their implementation domains', () => {
    const harnessRoot = path.join(packagesRoot, 'harness', 'src');
    assert.equal(existsSync(path.join(harnessRoot, 'debug', 'execution', 'image_contracts.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'debug', 'execution', 'image.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'execution', 'debug_agent_runner.ts')), true);
    assert.equal(existsSync(path.join(harnessRoot, 'continuation', 'contracts.ts')), false);
    assert.equal(existsSync(path.join(harnessRoot, 'continuation', 'image.ts')), false);
    assert.equal(existsSync(path.join(harnessRoot, 'debug', 'execution', 'agent_runner.ts')), false);
});

test('Program runner composition delegates retained AgentSession lifecycle', () => {
    const programRoot = path.join(packagesRoot, 'harness', 'src', 'execution', 'program');
    const runner = readFileSync(path.join(programRoot, 'runner.ts'), 'utf8');
    const controlLoop = readFileSync(path.join(programRoot, 'control_loop.ts'), 'utf8');
    const interactionTool = readFileSync(path.join(programRoot, 'interaction_tool.ts'), 'utf8');
    assert.doesNotMatch(
        runner,
        /createPiAgentSession|createAgentTraceCollector|createAgentContextAccountant|validateModelRequestedInteraction/u,
        'Program runner must remain composition-only',
    );
    assert.match(controlLoop, /createPiAgentSession/u);
    assert.match(controlLoop, /createAgentTraceCollector/u);
    assert.match(controlLoop, /createAgentContextAccountant/u);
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

test('Step protocol is owned by script rather than executor implementation facade', () => {
    const scriptSteps = readFileSync(path.join(packagesRoot, 'script', 'src', 'public', 'steps.ts'), 'utf8');
    const executorSteps = readFileSync(path.join(packagesRoot, 'executor', 'src', 'public', 'steps.ts'), 'utf8');
    const executorManifest = readJson(path.join(packagesRoot, 'executor', 'package.json'));
    assert.match(scriptSteps, /\bStepUnion\b/u, 'script steps facade must expose the Step protocol');
    assert.doesNotMatch(executorSteps, /@rpa\/script\/steps/u, 'executor steps facade must not re-export the Script Step protocol');
    assert.equal(executorManifest.exports?.['./serialization'], undefined, 'executor must not restore a generic serialization facade');
});

test('Workflow package never depends on Executor runtime ownership', () => {
    const workflowRoot = path.join(packagesRoot, 'workflow');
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

test('Executor snapshot adapters depend only on the stable Entity Rules contract', () => {
    const executorRoot = path.join(packagesRoot, 'executor', 'src');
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
    const executorRoot = path.join(packagesRoot, 'executor', 'src');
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
    const runnerRoot = path.join(packagesRoot, 'executor', 'src', 'runner');
    const runSteps = readFileSync(path.join(runnerRoot, 'run_steps.ts'), 'utf8');
    const channels = readFileSync(path.join(runnerRoot, 'run_channels.ts'), 'utf8');
    const control = readFileSync(path.join(runnerRoot, 'control.ts'), 'utf8');
    const taskRunner = readFileSync(path.join(runnerRoot, 'dsl', 'task_runner.ts'), 'utf8');
    assert.match(runSteps, /\.\/run_channels/u);
    assert.doesNotMatch(
        runSteps,
        /queueWaiters|signalWaiters|createResultPipe\s*=|createSignalChannel\s*=|sendSignal\s*=/u,
    );
    assert.match(channels, /createStepsQueue/u);
    assert.match(channels, /createResultPipe/u);
    assert.match(channels, /createSignalChannel/u);
    assert.match(channels, /sendSignal/u);
    assert.match(control, /\.\/run_channels/u);
    assert.match(taskRunner, /\.\.\/run_channels/u);
});

test('Runner step executors depend on run contracts instead of using run_steps as a type barrel', () => {
    const executorsRoot = path.join(packagesRoot, 'executor', 'src', 'runner', 'steps', 'executors');
    for (const filePath of walkSourceFiles(executorsRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        const source = readFileSync(filePath, 'utf8');
        const relative = path.relative(executorsRoot, filePath);
        const runStepsImports = moduleSpecifiers(source).filter((specifier) => /run_steps$/u.test(specifier));
        if (relative === 'checkpoint.ts') {
            assert.deepEqual(runStepsImports, ['../../run_steps']);
            assert.match(source, /executeStepWithRuntimeContracts/u);
            continue;
        }
        assert.deepEqual(
            runStepsImports,
            [],
            `step executor must import Runner contracts from run_steps_types.ts: ${path.relative(root, filePath)}`,
        );
    }
});

test('Runner execution closure owns Workflow and DSL asset freezing outside run_steps', () => {
    const runnerRoot = path.join(packagesRoot, 'executor', 'src', 'runner');
    const runSteps = readFileSync(path.join(runnerRoot, 'run_steps.ts'), 'utf8');
    const closure = readFileSync(path.join(runnerRoot, 'run_closure.ts'), 'utf8');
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
    const runnerRoot = path.join(packagesRoot, 'executor', 'src', 'runner');
    const control = readFileSync(path.join(runnerRoot, 'control.ts'), 'utf8');
    const state = readFileSync(path.join(runnerRoot, 'run_state.ts'), 'utf8');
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
    const runnerRoot = path.join(packagesRoot, 'executor', 'src', 'runner');
    const control = readFileSync(path.join(runnerRoot, 'control.ts'), 'utf8');
    const launch = readFileSync(path.join(runnerRoot, 'run_launch.ts'), 'utf8');
    assert.match(control, /\.\/run_launch/u);
    assert.match(control, /launchTaskRun/u);
    assert.doesNotMatch(control, /\brunSteps\s*\(/u);
    assert.match(launch, /\brunSteps\s*\(/u);
    assert.match(launch, /persistFailedCheckpoint/u);
    assert.match(launch, /settleExecution/u);
});

test('RunnerControl delegates checkpoint store mechanics to run_persistence', () => {
    const runnerRoot = path.join(packagesRoot, 'executor', 'src', 'runner');
    const control = readFileSync(path.join(runnerRoot, 'control.ts'), 'utf8');
    const persistence = readFileSync(path.join(runnerRoot, 'run_persistence.ts'), 'utf8');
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

test('Annotator internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'annotator', 'src'),
        'Annotator',
    );
});

test('Recording internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'recording', 'src'),
        'Recording',
    );
});

test('RecordingControl delegates browser capture lifecycle to capture/lifecycle', () => {
    const recordingRoot = path.join(packagesRoot, 'recording', 'src');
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
    const recordingRoot = path.join(packagesRoot, 'recording', 'src');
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
    const recordingRoot = path.join(packagesRoot, 'recording', 'src');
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
    const recordingRoot = path.join(packagesRoot, 'recording', 'src');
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
    const scriptCheckpoint = readFileSync(path.join(packagesRoot, 'script', 'src', 'public', 'checkpoint.ts'), 'utf8');
    const executorCheckpoint = readFileSync(path.join(packagesRoot, 'executor', 'src', 'public', 'checkpoint.ts'), 'utf8');
    const executorLanguage = readFileSync(path.join(packagesRoot, 'executor', 'src', 'public', 'language.ts'), 'utf8');
    assert.match(scriptCheckpoint, /\bCheckpointProvider\b/u, 'script checkpoint facade must expose the provider contract');
    assert.match(scriptCheckpoint, /\bCheckpoint\b/u, 'script checkpoint facade must expose the program model');
    assert.doesNotMatch(executorCheckpoint, /\bisAutomaticRecoveryCheckpoint\b|\bCheckpointProvider\b/u, 'executor checkpoint facade must expose runtime behavior only');
    assert.doesNotMatch(executorLanguage, /\bCheckpointProvider\b/u, 'executor language facade must not own Checkpoint provider contract');
    assert.doesNotMatch(executorCheckpoint, /\bCheckpointRuntimeSnapshot\b/u, 'checkpoint facade must not own the DSL runtime closure');
    assert.match(executorLanguage, /\bCheckpointRuntimeSnapshot\b/u, 'language facade must own the DSL runtime closure');
});

test('Checkpoint core never depends on DSL implementation', () => {
    const checkpointRoot = path.join(packagesRoot, 'executor', 'src', 'checkpoint');
    const dslRoot = path.join(packagesRoot, 'executor', 'src', 'dsl');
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

test('Checkpoint runtime never depends on Runner internals', () => {
    const checkpointRoot = path.join(packagesRoot, 'executor', 'src', 'checkpoint');
    const runnerRoot = path.join(packagesRoot, 'executor', 'src', 'runner');
    for (const filePath of walkSourceFiles(checkpointRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, runnerRoot),
                false,
                `Checkpoint runtime must consume ports rather than Runner internals: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Checkpoint recovery service never depends on DSL runtime', () => {
    const recoveryRoot = path.join(packagesRoot, 'executor', 'src', 'checkpoint', 'recovery');
    const dslRoot = path.join(packagesRoot, 'executor', 'src', 'dsl');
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

test('Executor runtime infrastructure never depends on Runner internals', () => {
    const runtimeRoot = path.join(packagesRoot, 'executor', 'src', 'runtime');
    const runnerRoot = path.join(packagesRoot, 'executor', 'src', 'runner');
    for (const filePath of walkSourceFiles(runtimeRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, runnerRoot),
                false,
                `Executor runtime must stay below Runner: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Step resolve injection and operation classification are Script semantics', () => {
    const scriptSteps = readFileSync(path.join(packagesRoot, 'script', 'src', 'public', 'steps.ts'), 'utf8');
    const scriptEffects = readFileSync(path.join(packagesRoot, 'script', 'src', 'public', 'effects.ts'), 'utf8');
    const executorRunner = readFileSync(path.join(packagesRoot, 'executor', 'src', 'public', 'runner.ts'), 'utf8');
    const executorSteps = readFileSync(path.join(packagesRoot, 'executor', 'src', 'public', 'steps.ts'), 'utf8');
    assert.match(scriptSteps, /\binjectStepResolve\b/u);
    assert.match(scriptEffects, /\bclassifyBrowserOperation\b/u);
    assert.doesNotMatch(executorRunner, /\binjectStepResolve\b/u);
    assert.doesNotMatch(executorSteps, /\bclassifyBrowserOperation\b|\bgetBrowserOperationStaticClassification\b/u);
});

test('DSL core never depends on Executor integration runtime or Runner internals', () => {
    const executorRoot = path.join(packagesRoot, 'executor', 'src');
    const dslRoot = path.join(packagesRoot, 'executor', 'src', 'dsl');
    const runtimeRoot = path.join(executorRoot, 'runtime');
    const runnerRoot = path.join(packagesRoot, 'executor', 'src', 'runner');
    for (const filePath of walkSourceFiles(dslRoot)) {
        if (!filePath.endsWith('.ts')) {continue;}
        for (const specifier of moduleSpecifiers(readFileSync(filePath, 'utf8'))) {
            if (!specifier.startsWith('.')) {continue;}
            const target = path.resolve(path.dirname(filePath), specifier);
            assert.equal(
                isInside(target, runtimeRoot) || isInside(target, runnerRoot),
                false,
                `DSL core must expose language ports instead of importing integration runtime/Runner internals: ${path.relative(root, filePath)} -> ${specifier}`,
            );
        }
    }
});

test('Runner owns Runner-backed DSL adapters, not the language facade', () => {
    const language = readFileSync(path.join(packagesRoot, 'executor', 'src', 'public', 'language.ts'), 'utf8');
    const runner = readFileSync(path.join(packagesRoot, 'executor', 'src', 'public', 'runner.ts'), 'utf8');
    assert.doesNotMatch(language, /\bcreateDslTaskRunner\b|\brunDslSourceWithRunner\b|\brunDslWithRunner\b/u);
    assert.match(runner, /\bcreateRunnerDslStepExecutionPort\b/u);
    assert.match(runner, /\brunDslSourceWithRunner\b/u);
});


test('Runner internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'executor', 'src', 'runner'),
        'Runner',
    );
});

test('DSL internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'executor', 'src', 'dsl'),
        'DSL',
    );
});

test('Executor internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'executor', 'src'),
        'Executor',
    );
});

test('Executor production subdomains follow the declared internal DAG', () => {
    const executorRoot = path.join(packagesRoot, 'executor', 'src');
    const allowed = Object.freeze({
        checkpoint: [],
        rules: [],
        dsl: ['checkpoint', 'rules'],
        snapshot: ['rules'],
        runtime: ['checkpoint', 'dsl', 'rules'],
        runner: ['checkpoint', 'dsl', 'rules', 'runtime', 'snapshot'],
        public: ['checkpoint', 'dsl', 'rules', 'runner', 'runtime', 'snapshot'],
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

test('MCP internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'mcp', 'src'),
        'MCP',
    );
});

test('Workspace internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'workspace', 'src'),
        'Workspace',
    );
});

test('Harness internal source graph is acyclic', () => {
    assertRelativeTypeScriptGraphIsAcyclic(
        path.join(packagesRoot, 'harness', 'src'),
        'Harness',
    );
});

test('RunSteps execution contract depends on executor registry port, not concrete hotreload host', () => {
    const source = readFileSync(path.join(packagesRoot, 'executor', 'src', 'runner', 'run_steps_types.ts'), 'utf8');
    assert.match(source, /\bStepExecutorRegistryPort\b/u);
    assert.doesNotMatch(source, /\bRunnerPluginHost\b|hotreload\/plugin_host/u);
});
