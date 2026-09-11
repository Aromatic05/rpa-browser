import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {PausedDslDebugExecution} from '@rpa/harness/debug';
import type {DslDebugPort} from '@rpa/executor/debug';
import type {AgentProgram, AgentProgramExecutionStart} from '@rpa/harness/execution';
import type {AgentLoadedProgram} from '@rpa/harness/execution';
import type {RunExecutionPort} from '../contracts';
import {createAutomationRunCoordinator} from '../service';
import {createRunEventStorage} from '../storage';
import type {
    SavedAutomationExecutionStart,
    SavedAutomationObservedSessionPort,
    SavedAutomationRetainedSessionPort,
    SavedAutomationRunCoordinatorFactory,
} from './contracts';
import {createSavedAutomationRunService as createSavedAutomationRunServiceRaw} from './service';
import {createRunLaunchStorage} from './storage';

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

type SavedAutomationDebugSessionFixture = SavedAutomationObservedSessionPort & SavedAutomationRetainedSessionPort;

const debugSession = (
    overrides: Partial<SavedAutomationDebugSessionFixture> = {},
): SavedAutomationDebugSessionFixture => ({
    requestPause: () => undefined,
    requestAbort: () => undefined,
    advance: async () => {throw new Error('unexpected debug advance');},
    crossBarrier: async () => {throw new Error('unexpected barrier crossing');},
    ...overrides,
});

const afterCallbacks = async (): Promise<void> => {
    await new Promise<void>((resolve) => {setImmediate(resolve);});
};

type RunServiceOptions = Parameters<typeof createSavedAutomationRunServiceRaw>[0];
type TestExecutor = RunServiceOptions['executor'] | ((program: AgentProgram) => Promise<SavedAutomationExecutionStart>);
const createSavedAutomationRunService = (
    options: Omit<RunServiceOptions, 'executor'> & Readonly<{executor: TestExecutor}>,
) => {
    const executor = options.executor as RunServiceOptions['executor'];
    if (typeof executor.preflight !== 'function') {
        Object.assign(executor, {
            preflight: async () => ({executable: true, diagnostics: []}),
        });
    }
    return createSavedAutomationRunServiceRaw({...options, executor});
};

const sourceHash = (source: string): `sha256:${string}` =>
    `sha256:${crypto.createHash('sha256').update(source).digest('hex')}`;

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

test('startFrozen executes the exact unsaved source with a content-derived immutable revision', async () => {
    const executed: AgentProgram[] = [];
    const service = createSavedAutomationRunService({
        loader: {load: async () => {throw new Error('frozen run must not load a persisted automation');}},
        executor: async (program) => {
            executed.push(structuredClone(program));
            return completed(program);
        },
        createRunId: () => 'run-frozen',
        now: () => 25,
    });
    const source = 'output result = "unsaved"\n';
    const result = await service.startFrozen({source, sourceHash: sourceHash(source), automationName: 'invoice', input: {value: 7}});
    assert.equal(result.status, 'started');
    assert.equal(result.run.automation.name, 'invoice');
    assert.match(result.run.automation.revision, /^sha256:[0-9a-f]{64}$/u);
    await afterCallbacks();
    assert.deepEqual(executed, [{source, input: {value: 7}}]);
    assert.equal(service.get('run-frozen')?.automation.revision, result.run.automation.revision);
});

test('Run preflight rejects invalid input bindings before creating a Run', async () => {
    const source = 'output result = input.value\n';
    const coordinatorStarts: string[] = [];
    const executed: AgentProgram[] = [];
    const executor = Object.assign(
        async (program: AgentProgram) => {
            executed.push(program);
            return completed(program);
        },
        {
            preflight: async () => ({
                executable: false,
                diagnostics: [{
                    code: 'ERR_DSL_INPUT_REF_NOT_FOUND',
                    message: 'DSL input ref is not provided: input.value',
                    path: 'body.0.expr',
                }],
            }),
        },
    );
    const service = createSavedAutomationRunService({
        loader: {load: async () => {throw new Error('frozen run must not load a persisted automation');}},
        executor,
        coordinatorFactory: recordingCoordinator(coordinatorStarts, () => 25),
        createRunId: () => 'run-preflight-rejected',
        now: () => 25,
    });

    const result = await service.startFrozen({
        source,
        sourceHash: sourceHash(source),
        input: {},
    });

    assert.deepEqual(result, {
        status: 'preflight_rejected',
        sourceHash: sourceHash(source),
        diagnostics: [{
            code: 'ERR_DSL_INPUT_REF_NOT_FOUND',
            message: 'DSL input ref is not provided: input.value',
            path: 'body.0.expr',
        }],
    });
    assert.deepEqual(coordinatorStarts, [], 'preflight rejection happens before run_started');
    assert.deepEqual(executed, [], 'preflight rejection never enters Program execution');
    assert.equal(service.get('run-preflight-rejected'), null);
    assert.deepEqual(service.events('run-preflight-rejected'), []);
});

test('frozen Run rejects a stale source hash before preflight or run identity reservation', async () => {
    const source = 'output result = "current"\n';
    let preflightCalls = 0;
    const executor = Object.assign(
        async (program: AgentProgram) => completed(program),
        {preflight: async () => {preflightCalls += 1; return {executable: true, diagnostics: []};}},
    );
    const service = createSavedAutomationRunService({
        loader: {load: async () => {throw new Error('frozen run must not load a persisted automation');}},
        executor,
        createRunId: () => 'run-source-conflict',
    });

    const result = await service.startFrozen({
        source,
        sourceHash: `sha256:${'0'.repeat(64)}`,
        input: {},
    });

    assert.deepEqual(result, {
        status: 'source_conflict',
        expectedSourceHash: `sha256:${'0'.repeat(64)}`,
        actualSourceHash: sourceHash(source),
    });
    assert.equal(preflightCalls, 0);
    assert.equal(service.get('run-source-conflict'), null);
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
    const session = debugSession({
        advance: async () => ({status: 'completed' as const, output: {resumed: true}}),
    });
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

test('live observed runs expose cooperative Pause and retain the concrete debugger pause', async () => {
    const pending = deferred<SavedAutomationExecutionStart>();
    const pause = statementPause();
    let pauseRequests = 0;
    const session = debugSession({
        requestPause: () => {
            pauseRequests += 1;
            pending.resolve({
                summary: {source: loadedProgram().source, input: {}, status: 'paused', effects: []},
                debug: {session, pause},
            });
        },
        requestAbort: () => undefined,
    });
    const executor = Object.assign(
        async (program: AgentProgram) => completed(program),
        {
            executeObserved: async (
                _program: AgentProgram,
                _observer: DslDebugPort,
                onSession?: (value: SavedAutomationObservedSessionPort) => void,
            ) => {
                onSession?.(session);
                return await pending.promise;
            },
        },
    );
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor,
        createRunId: () => 'run-live-pause',
    });

    const started = await service.start({automationName: 'invoice', input: {}});
    assert.equal(started.status, 'started');
    assert.equal(started.run.controls.pause.supported, true);
    assert.equal(started.run.controls.stop.supported, true);
    const requested = await service.pause('run-live-pause');
    assert.equal(requested.ok, true);
    assert.equal(requested.run.status, 'running', 'Pause is not claimed until a concrete retained boundary exists');
    assert.equal(requested.run.controlRequest?.kind, 'pause', 'accepted cooperative Pause remains visible until the safe point');
    await afterCallbacks();

    assert.equal(pauseRequests, 1);
    const paused = service.get('run-live-pause');
    assert.ok(paused);
    assert.equal(paused.status, 'paused');
    assert.equal(paused.controlRequest, undefined, 'concrete pause clears the pending control request');
    assert.equal(paused.location?.path, pause.location.path);
    assert.equal(paused.controls.resume.supported, true);
    assert.equal(paused.controls.stop.supported, true);
});

test('live observed Stop aborts the retained execution and settles only after it quiesces', async () => {
    const pending = deferred<SavedAutomationExecutionStart>();
    let abortRequests = 0;
    const session = debugSession({
        requestPause: () => undefined,
        requestAbort: () => {
            abortRequests += 1;
        },
    });
    const executor = Object.assign(
        async (program: AgentProgram) => completed(program),
        {
            executeObserved: async (
                _program: AgentProgram,
                _observer: DslDebugPort,
                onSession?: (value: SavedAutomationObservedSessionPort) => void,
            ) => {
                onSession?.(session);
                return await pending.promise;
            },
        },
    );
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor,
        createRunId: () => 'run-live-stop',
    });

    await service.start({automationName: 'invoice', input: {}});
    const stopRequest = service.stop('run-live-stop', 'user stopped');
    await afterCallbacks();
    const stopping = service.get('run-live-stop');
    assert.ok(stopping);
    assert.equal(stopping.status, 'stopping');
    assert.equal(stopping.controlRequest?.kind, 'stop', 'Stop remains projected while the execution quiesces at a safe point');
    pending.resolve({
        summary: {
            source: loadedProgram().source,
            input: {},
            status: 'aborted',
            text: 'program execution was aborted',
            effects: [],
        },
    });
    const stopped = await stopRequest;
    assert.equal(stopped.ok, true);
    assert.equal(abortRequests, 1);
    assert.equal(stopped.run.status, 'stopped');
    const terminal = service.get('run-live-stop');
    assert.ok(terminal);
    assert.equal(terminal.status, 'stopped');
    assert.equal(terminal.controlRequest, undefined);
    assert.equal(service.events('run-live-stop').filter((event) => event.kind === 'run_stop_requested').length, 1);
    assert.equal(service.events('run-live-stop').filter((event) => event.kind === 'run_stopped').length, 1);
});

test('statement pauses expose Step Into, Step Over and Step Out through the retained session', async () => {
    const modes: string[] = [];
    let pauseIndex = 0;
    const makePause = (): PausedDslDebugExecution => ({
        ...statementPause(),
        continuationId: `continue-${String(++pauseIndex)}`,
    });
    const firstPause = makePause();
    const session = debugSession({
        advance: async (_continuationId: string, mode: string) => {
            modes.push(mode);
            return {status: 'paused' as const, pause: makePause()};
        },
    });
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
        executor: async (program) => ({
            summary: {source: program.source, input: program.input, status: 'paused', effects: []},
            debug: {session, pause: firstPause},
        }),
        createRunId: () => 'run-step-controls',
    });

    await service.start({automationName: 'invoice', input: {}});
    await afterCallbacks();
    const initial = service.get('run-step-controls');
    assert.ok(initial);
    assert.equal(initial.controls.stepInto.supported, true);
    assert.equal(initial.controls.stepOver.supported, true);
    assert.equal(initial.controls.stepOut.supported, true);

    for (const [action, expected] of [
        [service.stepInto, 'step'],
        [service.stepOver, 'step-over'],
        [service.stepOut, 'step-out'],
    ] as const) {
        const result = await action('run-step-controls');
        assert.equal(result.ok, true);
        assert.equal(result.run.status, 'running');
        await afterCallbacks();
        assert.equal(service.get('run-step-controls')?.status, 'paused');
        assert.equal(modes.at(-1), expected);
    }
});

test('Run start freezes requested breakpoints into the exact Program execution', async () => {
    const observed: AgentProgram[] = [];
    const service = createSavedAutomationRunService({
        loader: {load: async () => ({status: 'loaded', program: loadedProgram('output first = 1\noutput second = 2\n')})},
        executor: async (program) => {
            observed.push(structuredClone(program));
            return completed(program);
        },
        createRunId: () => 'run-breakpoints',
    });

    const started = await service.start({
        automationName: 'invoice',
        input: {},
        breakpoints: [{line: 2, condition: 'eq(input.ready, true)'}],
    });
    assert.equal(started.status, 'started');
    await afterCallbacks();
    assert.deepEqual(observed[0]?.debug, {breakpoints: [{line: 2, condition: 'eq(input.ready, true)'}]});
});

test('Restart clones the exact frozen launch spec without reloading a saved Automation', async () => {
    let persisted = loadedProgram('output result = input.value', 'sha256:v1');
    let loadCalls = 0;
    let nextRun = 0;
    const executed: AgentProgram[] = [];
    const service = createSavedAutomationRunService({
        loader: {load: async () => {
            loadCalls += 1;
            return {status: 'loaded', program: persisted};
        }},
        executor: async (program) => {
            executed.push(structuredClone(program));
            return completed(program, {value: program.input.value});
        },
        createRunId: () => `run-restart-terminal-${String(++nextRun)}`,
    });

    const first = await service.start({
        automationName: 'invoice',
        input: {value: 7},
        breakpoints: [{line: 2}, {line: 4, condition: 'exists(input.value)'}],
    });
    assert.equal(first.status, 'started');
    await afterCallbacks();
    const original = service.get('run-restart-terminal-1');
    assert.ok(original);
    assert.equal(original.status, 'completed');
    assert.equal(original.controls.restart.supported, true);

    persisted = loadedProgram('output result = "new saved source"', 'sha256:v2');
    const restarted = await service.restart('run-restart-terminal-1');
    assert.equal(restarted.ok, true);
    assert.ok(restarted.ok);
    assert.equal(restarted.previousRun.runId, 'run-restart-terminal-1');
    assert.equal(restarted.run.runId, 'run-restart-terminal-2');
    assert.equal(restarted.run.automation.revision, 'sha256:v1');
    await afterCallbacks();

    assert.equal(loadCalls, 1, 'Restart never reloads the potentially changed saved Automation');
    assert.deepEqual(executed, [
        {source: 'output result = input.value', input: {value: 7}, debug: {breakpoints: [{line: 2}, {line: 4, condition: 'exists(input.value)'}]}},
        {source: 'output result = input.value', input: {value: 7}, debug: {breakpoints: [{line: 2}, {line: 4, condition: 'exists(input.value)'}]}},
    ]);
});

test('Restart of a live observed Run stops the old execution before starting a new runId', async () => {
    let nextRun = 0;
    let loadCalls = 0;
    const observed: AgentProgram[] = [];
    const pending: Array<ReturnType<typeof deferred<SavedAutomationExecutionStart>>> = [];
    const executor = Object.assign(
        async (program: AgentProgram) => completed(program),
        {
            executeObserved: async (
                program: AgentProgram,
                _observer: DslDebugPort,
                onSession?: (value: SavedAutomationObservedSessionPort) => void,
            ) => {
                const current = deferred<SavedAutomationExecutionStart>();
                pending.push(current);
                observed.push(structuredClone(program));
                const session = debugSession({
                    requestPause: () => undefined,
                    requestAbort: () => {current.resolve({
                        summary: {source: program.source, input: program.input, status: 'aborted', effects: []},
                    });},
                });
                onSession?.(session);
                return await current.promise;
            },
        },
    );
    const service = createSavedAutomationRunService({
        loader: {load: async () => {
            loadCalls += 1;
            return {status: 'loaded', program: loadedProgram('output result = input.value', 'sha256:live')};
        }},
        executor,
        createRunId: () => `run-restart-live-${String(++nextRun)}`,
    });

    const first = await service.start({
        automationName: 'invoice',
        input: {value: 9},
        breakpoints: [{line: 1, condition: 'eq(input.value, 9)'}],
    });
    assert.equal(first.status, 'started');
    assert.equal(first.run.controls.restart.supported, true);
    await afterCallbacks();

    const restarted = await service.restart('run-restart-live-1');
    assert.equal(restarted.ok, true);
    assert.ok(restarted.ok);
    assert.equal(restarted.previousRun.status, 'stopped');
    assert.equal(restarted.run.runId, 'run-restart-live-2');
    assert.equal(restarted.run.status, 'running');
    await afterCallbacks();

    assert.equal(loadCalls, 1);
    assert.equal(service.get('run-restart-live-1')?.status, 'stopped');
    assert.equal(service.events('run-restart-live-1').filter((event) => event.kind === 'run_stopped').length, 1);
    assert.deepEqual(observed, [
        {source: 'output result = input.value', input: {value: 9}, debug: {breakpoints: [{line: 1, condition: 'eq(input.value, 9)'}]}},
        {source: 'output result = input.value', input: {value: 9}, debug: {breakpoints: [{line: 1, condition: 'eq(input.value, 9)'}]}},
    ]);
    pending[1]?.resolve(completed(observed[1], {done: true}));
    await afterCallbacks();
});

test('projects a governed effect barrier as a typed approval interaction, not a debugger pause', async () => {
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
    const session = debugSession();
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
        'interaction_requested',
    ]);
    assert.equal(service.get('run-effect')?.status, 'waiting_for_user');
    assert.equal(service.get('run-effect')?.controls.resume.supported, false);
    assert.equal(service.get('run-effect')?.hitl.pending?.kind, 'approval');
    assert.equal(service.get('run-effect')?.hitl.pending?.summary, 'Approve submit invoice');
    assert.equal(service.get('run-effect')?.hitl.pending?.risk, 'irreversible');
    assert.equal(service.get('run-effect')?.action, undefined, 'a pre-effect approval barrier must not claim that the browser action already started');
    assert.equal(service.get('run-effect')?.entity, undefined);
});

test('approval is durably recorded before crossing a retained commit barrier and Resume cannot authorize it', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-run-approval-'));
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
    try {
        const session = debugSession({
            advance: async () => {
                calls.push('advance');
                return {status: 'barrier' as const, pause};
            },
            crossBarrier: async () => {
                const durable = createRunEventStorage({workspace: 'ws-approval', dataDir}).load('run-barrier');
                const decision = durable.at(-1);
                assert.equal(decision?.kind, 'interaction_resolved', 'approval must be durable before runtime authorization');
                if (decision?.kind === 'interaction_resolved') {
                    assert.equal(decision.decision.kind, 'approved');
                    assert.equal(decision.decision.decidedBy, 'product-user');
                }
                calls.push('crossBarrier');
                return {status: 'completed' as const, output: {clicked: true}};
            },
        });
        const service = createSavedAutomationRunService({
            workspaceName: 'ws-approval',
            dataDir,
            loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
            executor: async (program) => ({
                summary: {source: program.source, input: program.input, status: 'paused', effects: []},
                debug: {session, pause},
            }),
            createRunId: () => 'run-barrier',
        });

        await service.start({automationName: 'invoice', input: {}});
        await afterCallbacks();
        const waiting = service.get('run-barrier');
        assert.equal(waiting?.status, 'waiting_for_user');
        assert.equal(waiting?.controls.resume.supported, false);
        const interactionId = waiting?.hitl.pending?.interactionId;
        assert.ok(interactionId);

        const resumed = await service.resume('run-barrier');
        assert.equal(resumed.ok, false);
        assert.deepEqual(calls, []);

        const approved = await service.approve('run-barrier', interactionId, 'product-user');
        assert.equal(approved.ok, true);
        assert.deepEqual(calls, ['crossBarrier']);
        assert.equal(service.get('run-barrier')?.status, 'completed');
        assert.deepEqual(service.get('run-barrier')?.output, {clicked: true});
        assert.deepEqual(service.events('run-barrier').map((event) => event.kind), [
            'run_started',
            'interaction_requested',
            'interaction_resolved',
            'run_completed',
        ]);
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('denial is durably recorded before abort and never crosses the retained barrier', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-run-denial-'));
    const pause: PausedDslDebugExecution = {
        ...statementPause(),
        reason: 'barrier',
        effect: {
            stepId: 'effect-deny',
            stepName: 'browser.click',
            args: {selector: '#private-selector'},
            semantics: {reversibility: 'irreversible'},
        },
    };
    let service: ReturnType<typeof createSavedAutomationRunService>;
    let crossed = false;
    try {
        const session = debugSession({
            advance: async (_continuationId, mode) => {
                assert.equal(mode, 'abort');
                const decision = createRunEventStorage({workspace: 'ws-denial', dataDir}).load('run-denial').at(-1);
                assert.equal(decision?.kind, 'interaction_resolved', 'denial must be durable before abort');
                if (decision?.kind === 'interaction_resolved') {
                    assert.equal(decision.decision.kind, 'denied');
                    assert.equal(decision.decision.decidedBy, 'product-user');
                    assert.equal(decision.decision.reason, 'not now');
                }
                return {status: 'aborted' as const, at: {reason: 'barrier' as const, location: pause.location}};
            },
            crossBarrier: async () => {
                crossed = true;
                throw new Error('denied interaction must never cross barrier');
            },
        });
        service = createSavedAutomationRunService({
            workspaceName: 'ws-denial',
            dataDir,
            loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
            executor: async (program) => ({
                summary: {source: program.source, input: program.input, status: 'paused', effects: []},
                debug: {session, pause},
            }),
            createRunId: () => 'run-denial',
        });
        await service.start({automationName: 'invoice', input: {}});
        await afterCallbacks();
        const interactionId = service.get('run-denial')?.hitl.pending?.interactionId;
        assert.ok(interactionId);
        const denied = await service.deny('run-denial', interactionId, 'product-user', 'not now');
        assert.equal(denied.ok, true);
        assert.equal(crossed, false);
        assert.equal(service.get('run-denial')?.status, 'stopped');
        assert.deepEqual(service.events('run-denial').map((event) => event.kind), [
            'run_started',
            'interaction_requested',
            'interaction_resolved',
            'run_stopped',
        ]);
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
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


test('Run history and frozen launch spec survive service restart and historical Restart never reloads the saved Automation', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-run-history-'));
    const firstExecuted: AgentProgram[] = [];
    try {
        const first = createSavedAutomationRunService({
            workspaceName: 'ws-history',
            dataDir,
            loader: {load: async () => ({status: 'loaded', program: loadedProgram('output result = input.value', 'sha256:v1')})},
            executor: async (program) => {
                firstExecuted.push(structuredClone(program));
                return completed(program, {result: program.input.value});
            },
            createRunId: () => 'run-history-1',
            now: () => 100,
        });
        const started = await first.start({
            automationName: 'invoice',
            input: {value: 9},
            breakpoints: [{line: 3, condition: 'eq(input.value, 9)'}],
        });
        assert.equal(started.status, 'started');
        await afterCallbacks();
        assert.equal(first.get('run-history-1')?.status, 'completed');

        let loadCalls = 0;
        const restartedExecutions: AgentProgram[] = [];
        const second = createSavedAutomationRunService({
            workspaceName: 'ws-history',
            dataDir,
            loader: {load: async () => {
                loadCalls += 1;
                return {status: 'loaded', program: loadedProgram('output result = "new"', 'sha256:v2')};
            }},
            executor: async (program) => {
                restartedExecutions.push(structuredClone(program));
                return completed(program, {result: program.input.value});
            },
            createRunId: () => 'run-history-2',
            now: () => 200,
        });

        const restored = second.get('run-history-1');
        assert.equal(restored?.status, 'completed');
        assert.equal(restored?.automation.revision, 'sha256:v1');
        assert.deepEqual(restored?.output, {result: 9});
        assert.equal(restored?.controls.restart.supported, true);
        assert.deepEqual(second.list().map((run) => run.runId), ['run-history-1']);

        const rerun = await second.restart('run-history-1');
        assert.equal(rerun.ok, true);
        assert.ok(rerun.ok);
        assert.equal(rerun.run.runId, 'run-history-2');
        assert.equal(rerun.run.automation.revision, 'sha256:v1');
        await afterCallbacks();
        assert.equal(loadCalls, 0, 'historical Restart must use the frozen launch spec, not the current saved Automation');
        assert.equal(restartedExecutions[0]?.source, 'output result = input.value');
        assert.deepEqual(restartedExecutions[0]?.input, {value: 9});
        assert.deepEqual(restartedExecutions[0]?.debug?.breakpoints, [{line: 3, condition: 'eq(input.value, 9)'}]);
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('service reconstruction removes a launch-only orphan and releases its runId', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-run-launch-orphan-'));
    try {
        const launchStorage = createRunLaunchStorage({workspace: 'ws-orphan', dataDir});
        launchStorage.save({
            schema: 'rpa.workbench.run-launch',
            version: 1,
            runId: 'run-orphan',
            automationName: 'invoice',
            automationRevision: 'sha256:orphan',
            source: 'output orphan = input.value',
            input: {value: 1},
            breakpoints: [],
        });
        assert.deepEqual(launchStorage.list(), ['run-orphan']);

        const service = createSavedAutomationRunService({
            workspaceName: 'ws-orphan',
            dataDir,
            loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
            executor: async (program) => completed(program),
            createRunId: () => 'run-orphan',
        });

        assert.deepEqual(launchStorage.list(), [], 'launch state without run_started history is unrecoverable orphan state');
        const started = await service.start({automationName: 'invoice', input: {value: 2}});
        assert.equal(started.status, 'started', 'orphan cleanup must also release the stale runId reservation');
        await afterCallbacks();
        assert.equal(service.get('run-orphan')?.status, 'completed');
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('service reconstruction preserves event-only history and disables Restart without a launch spec', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-run-event-only-'));
    try {
        const eventStorage = createRunEventStorage({workspace: 'ws-event-only', dataDir});
        const automation = {id: 'invoice', name: 'invoice', revision: 'sha256:event-only'};
        eventStorage.append({runId: 'run-event-only', sequence: 1, kind: 'run_started', occurredAt: 1, automation, input: {value: 1}});
        eventStorage.append({runId: 'run-event-only', sequence: 2, kind: 'run_completed', occurredAt: 2, output: {value: 1}});

        const service = createSavedAutomationRunService({
            workspaceName: 'ws-event-only',
            dataDir,
            loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
            executor: async (program) => completed(program),
        });

        const restored = service.get('run-event-only');
        assert.equal(restored?.status, 'completed');
        assert.deepEqual(restored?.output, {value: 1});
        assert.equal(restored?.controls.restart.supported, false);
        assert.equal(restored?.controls.restart.reason, 'frozen launch spec unavailable');
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('backend restart terminalizes a durable non-terminal Run instead of leaving history falsely running', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-run-interrupted-'));
    const pending = deferred<AgentProgramExecutionStart>();
    try {
        const first = createSavedAutomationRunService({
            workspaceName: 'ws-interrupted',
            dataDir,
            loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
            executor: async () => await pending.promise,
            createRunId: () => 'run-interrupted',
            now: () => 10,
        });
        const started = await first.start({automationName: 'invoice', input: {value: 1}});
        assert.equal(started.status, 'started');
        assert.equal(first.get('run-interrupted')?.status, 'running');

        const second = createSavedAutomationRunService({
            workspaceName: 'ws-interrupted',
            dataDir,
            loader: {load: async () => ({status: 'loaded', program: loadedProgram()})},
            executor: async (program) => completed(program),
            createRunId: () => 'run-interrupted-restart',
            now: () => 20,
        });
        const recovered = second.get('run-interrupted');
        assert.equal(recovered?.status, 'failed');
        assert.equal(recovered?.failure?.code, 'RUN_RUNTIME_INTERRUPTED');
        assert.deepEqual(second.events('run-interrupted').map((event) => event.kind), ['run_started', 'run_failed']);
        assert.equal(recovered?.controls.restart.supported, true);
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});
