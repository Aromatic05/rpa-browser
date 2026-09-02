import assert from 'node:assert/strict';
import test from 'node:test';
import type {DslDebugExecutionSession, PausedDslDebugExecution} from '../../../debug/execution/contracts';
import type {DslDebugPort} from '../../../../automation/dsl/debug/contracts';
import type {AgentProgram, AgentProgramExecutionStart} from '../../../execution/program/contracts';
import type {AgentLoadedProgram} from '../../../execution/program/library';
import type {RunExecutionPort} from '../contracts';
import {createAutomationRunCoordinator} from '../service';
import type {SavedAutomationRunCoordinatorFactory} from './contracts';
import {createSavedAutomationRunService} from './service';

const loadedProgram = (
    source = 'output result = input.value',
    artifactRevision = 'sha256:v1',
): AgentLoadedProgram => ({
    name: 'invoice',
    source,
    artifactRevision,
    resolveSymbols: [],
});

const completed = (
    program: AgentProgram,
    output: Readonly<Record<string, unknown>> = {ok: true},
): AgentProgramExecutionStart => ({
    summary: {
        source: program.source,
        input: program.input,
        status: 'completed',
        text: JSON.stringify(output),
        effects: [],
    },
});

const failed = (program: AgentProgram): AgentProgramExecutionStart => ({
    summary: {
        source: program.source,
        input: program.input,
        status: 'failed',
        text: 'selector disappeared',
        error: {code: 'ERR_STEP_FAILED', message: 'selector disappeared'},
        effects: [],
    },
});

const deferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((complete) => {resolve = complete;});
    return {promise, resolve};
};

const afterCallbacks = async (): Promise<void> => {
    await new Promise<void>((resolve) => {setImmediate(resolve);});
};

const recordingCoordinator = (
    starts: string[],
    now: () => number,
): SavedAutomationRunCoordinatorFactory => (execution: RunExecutionPort) => {
    const delegate = createAutomationRunCoordinator({execution, now});
    return {
        ...delegate,
        start: async (input) => {
            starts.push(input.runId ?? 'generated');
            return await delegate.start(input);
        },
    };
};

test('checks expected revision before coordinator start or Program execution', async () => {
    const executorCalls: AgentProgram[] = [];
    const coordinatorStarts: string[] = [];
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor: async (program) => {
            executorCalls.push(program);
            return completed(program);
        },
        coordinatorFactory: recordingCoordinator(coordinatorStarts, () => 10),
        createRunId: () => 'run-conflict',
        now: () => 10,
    });

    const result = await service.start({
        automationName: 'invoice',
        expectedRevision: 'sha256:stale',
        input: {value: 4},
    });

    assert.deepEqual(result, {
        status: 'conflict',
        automationName: 'invoice',
        expectedRevision: 'sha256:stale',
        actualRevision: 'sha256:v1',
    });
    assert.deepEqual(coordinatorStarts, []);
    assert.deepEqual(executorCalls, []);
    assert.deepEqual(service.events('run-conflict'), []);
});

test('pins source and identity to the observed revision across a later saved edit', async () => {
    let persisted = loadedProgram('output result = "v1"', 'sha256:v1');
    const pending = deferred<AgentProgramExecutionStart>();
    const executed: AgentProgram[] = [];
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: persisted})},
        executor: async (program) => {
            executed.push(structuredClone(program));
            return await pending.promise;
        },
        createRunId: () => 'run-pinned',
        now: () => 20,
    });

    const started = await service.start({automationName: 'invoice', input: {value: 1}});
    assert.equal(started.status, 'started');
    persisted = loadedProgram('output result = "v2"', 'sha256:v2');
    assert.equal(executed.length, 1);
    pending.resolve(completed(executed[0], {version: 1}));
    await afterCallbacks();

    assert.equal(executed[0].source, 'output result = "v1"');
    assert.equal(service.get('run-pinned')?.automation.revision, 'sha256:v1');
    assert.deepEqual(service.get('run-pinned')?.output, {version: 1});
    assert.ok(service.events('run-pinned').every((event) =>
        event.automationRevision === undefined || event.automationRevision === 'sha256:v1'));
});

test('projects Program completion and failure into terminal Run events', async () => {
    let nextRun = 0;
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor: async (program) => program.input.fail ? failed(program) : completed(program, {count: 3}),
        createRunId: () => `run-terminal-${nextRun += 1}`,
        now: () => 30,
    });

    await service.start({automationName: 'invoice', input: {}});
    await service.start({automationName: 'invoice', input: {fail: true}});
    await afterCallbacks();

    assert.equal(service.get('run-terminal-1')?.status, 'completed');
    assert.deepEqual(service.get('run-terminal-1')?.output, {count: 3});
    assert.equal(service.get('run-terminal-2')?.status, 'failed');
    assert.equal(service.get('run-terminal-2')?.failure?.code, 'ERR_STEP_FAILED');
});

test('rejects a concurrent duplicate run identity before loading or execution twice', async () => {
    const load = deferred<{status: 'loaded'; program: AgentLoadedProgram}>();
    let loadCalls = 0;
    let executorCalls = 0;
    const service = createSavedAutomationRunService({
        loader: {load: async () => {
            loadCalls += 1;
            return await load.promise;
        }},
        executor: async (program) => {
            executorCalls += 1;
            return completed(program);
        },
        createRunId: () => 'run-duplicate',
    });

    const first = service.start({automationName: 'invoice', input: {}});
    const duplicate = await service.start({automationName: 'invoice', input: {}});
    assert.deepEqual(duplicate, {status: 'duplicate', runId: 'run-duplicate'});
    assert.equal(loadCalls, 1);
    load.resolve({status: 'loaded', program: loadedProgram()});
    assert.equal((await first).status, 'started');
    await afterCallbacks();
    assert.equal(executorCalls, 1);
});

const statementPause = (): PausedDslDebugExecution => ({
    reason: 'statement',
    continuationId: 'continue-1',
    location: {
        programId: 'main',
        path: 'body.0.body.0',
        kind: 'act',
        loops: [{path: 'body.0', iteration: 6}],
        callStack: [],
    },
    scope: {input: {}, vars: {}, output: {}},
    world: {
        workspaceName: 'workspace',
        tabName: 'tab-1',
        pageUrl: 'https://example.test',
        revision: {pageEpoch: 'page-1', captureRevision: 1},
    },
    statement: {kind: 'act', action: 'snapshot'},
});

test('exposes only retained resume control and does not manufacture loop progress', async () => {
    const pause = statementPause();
    const session = {
        advance: async () => ({status: 'completed' as const, output: {resumed: true}}),
    } as unknown as DslDebugExecutionSession;
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor: async (program) => ({
            summary: {source: program.source, input: program.input, status: 'paused', effects: []},
            debug: {session, pause},
        }),
        createRunId: () => 'run-paused',
    });

    await service.start({automationName: 'invoice', input: {}});
    await afterCallbacks();
    const run = service.get('run-paused');
    assert.ok(run);
    assert.equal(run.status, 'paused');
    assert.equal(run.location?.path, 'body.0.body.0');
    assert.equal(run.progress, undefined);
    assert.deepEqual(run.loops, []);
    assert.equal(run.controls.pause.supported, false);
    assert.equal(run.controls.resume.supported, true);
    assert.equal(run.controls.stop.supported, false);
    assert.equal((await service.pause('run-paused')).ok, false);
    assert.equal((await service.stop('run-paused')).ok, false);
    const resumed = await service.resume('run-paused');
    assert.equal(resumed.ok, true);
    assert.ok(resumed.ok);
    assert.equal(resumed.run.status, 'running');
    await afterCallbacks();
    assert.equal(service.get('run-paused')?.status, 'completed');
    assert.deepEqual(service.get('run-paused')?.output, {resumed: true});
    assert.deepEqual(service.events('run-paused').map((event) => event.kind), [
        'run_started',
        'run_paused',
        'run_resumed',
        'run_completed',
    ]);
});

test('projects only the observable start of an effect pause', async () => {
    const pause: PausedDslDebugExecution = {
        ...statementPause(),
        reason: 'barrier',
        effect: {
            stepId: 'effect-7',
            stepName: 'browser.click',
            args: {selector: '#private-selector'},
            semantics: {
                reversibility: 'irreversible',
                source: {
                    kind: 'entity_rules',
                    profileName: 'invoice-page',
                    entityKey: 'invoice',
                    memberKind: 'action',
                    member: 'submit',
                },
            },
        },
    };
    const session = {} as DslDebugExecutionSession;
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor: async (program) => ({
            summary: {source: program.source, input: program.input, status: 'paused', effects: []},
            debug: {session, pause},
        }),
        semanticAction: () => ({
            verb: 'submit invoice',
            entity: {
                id: 'entity-invoice',
                kind: 'form',
                label: 'Invoice',
                pageOrTab: 'tab-invoice',
                revealTarget: 'reveal-invoice',
                resolvable: true,
            },
        }),
        createRunId: () => 'run-effect',
    });

    await service.start({automationName: 'invoice', input: {}});
    await afterCallbacks();

    assert.deepEqual(service.events('run-effect').map((event) => event.kind), [
        'run_started',
        'browser_action_started',
        'run_paused',
    ]);
    assert.equal(service.get('run-effect')?.action?.id, 'effect-7');
    assert.equal(service.get('run-effect')?.action?.verb, 'submit invoice');
    assert.equal(service.get('run-effect')?.action?.risk, 'irreversible');
    assert.equal(service.get('run-effect')?.action?.entity?.revealTarget, 'reveal-invoice');
    assert.equal(service.get('run-effect')?.entity?.resolvable, true);
    assert.equal('args' in (service.get('run-effect')?.action ?? {}), false);
});

test('resume explicitly crosses a retained commit barrier instead of looping on debug.continue', async () => {
    const pause: PausedDslDebugExecution = {
        ...statementPause(),
        reason: 'barrier',
        effect: {
            stepId: 'effect-commit',
            stepName: 'browser.click',
            args: {selector: '#private-selector'},
            semantics: {reversibility: 'unknown'},
        },
    };
    const calls: string[] = [];
    const session = {
        advance: async () => {
            calls.push('advance');
            return {status: 'barrier' as const, pause};
        },
        crossBarrier: async () => {
            calls.push('crossBarrier');
            return {status: 'completed' as const, output: {clicked: true}};
        },
    } as unknown as DslDebugExecutionSession;
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor: async (program) => ({
            summary: {source: program.source, input: program.input, status: 'paused', effects: []},
            debug: {session, pause},
        }),
        createRunId: () => 'run-barrier',
    });

    await service.start({automationName: 'invoice', input: {}});
    await afterCallbacks();
    assert.equal(service.get('run-barrier')?.status, 'paused');
    const resumed = await service.resume('run-barrier');
    assert.equal(resumed.ok, true);
    await afterCallbacks();
    assert.deepEqual(calls, ['crossBarrier']);
    assert.equal(service.get('run-barrier')?.status, 'completed');
    assert.deepEqual(service.get('run-barrier')?.output, {clicked: true});
});

test('streams truthful loop cardinality from an observed Program executor before completion', async () => {
    const pending = deferred<AgentProgramExecutionStart>();
    const execute = async (_program: AgentProgram): Promise<AgentProgramExecutionStart> => await pending.promise;
    const executor = Object.assign(execute, {
        executeObserved: async (program: AgentProgram, observer: DslDebugPort) => {
            await observer.beforeStatement({
                location: {programId: 'main', path: 'body.0.body.0', kind: 'output', loops: [{path: 'body.0', iteration: 2}], callStack: []},
                scope: {input: program.input, vars: {}, output: {}},
                statement: {kind: 'output', name: 'current', expr: {kind: 'ref', ref: 'input.value'}},
                frames: [{
                    kind: 'for',
                    statementPath: 'body.0',
                    parentBlockPath: 'body',
                    statementIndex: 0,
                    parentScope: {input: program.input, vars: {}, output: {}},
                    item: 'invoice',
                    items: ['a', 'b', 'c', 'd'],
                    iteration: 2,
                    loops: [],
                }],
            });
            return await pending.promise;
        },
    });
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor,
        createRunId: () => 'run-live-loop',
        now: () => 80,
    });

    const started = await service.start({automationName: 'invoice', input: {value: 3}});
    assert.equal(started.status, 'started');
    await afterCallbacks();
    const live = service.get('run-live-loop');
    assert.ok(live);
    assert.equal(live.status, 'running');
    assert.deepEqual(live.progress, {completed: 3, total: 4});
    assert.deepEqual(live.loops, [{path: 'body.0', item: 'invoice', iteration: 2, total: 4}]);

    pending.resolve(completed({source: loadedProgram().source, input: {value: 3}}, {count: 4}));
    await afterCallbacks();
    assert.equal(service.get('run-live-loop')?.status, 'completed');
});
