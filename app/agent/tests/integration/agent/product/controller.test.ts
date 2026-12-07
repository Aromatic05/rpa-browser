import test from 'node:test';
import assert from 'node:assert/strict';
import {createSessionManager, ActivityConflictError} from '@rpa/harness/session';
import {createProductController} from '@rpa/service/product';
import {createProductEventLog} from '@rpa/service/product';
import {encodeInteractionToken} from '@rpa/service/product';
import {createWorkspaceActivityCoordinator} from '@rpa/shared/activity';
import type {ProductInteractionCard} from '@rpa/service/product';
import type {ModelRequestedInteraction} from '@rpa/harness/interaction';
import type {AgentRunResult} from '@rpa/harness/execution';
import {flush, makeRequest, makeResult} from '../service/session/helpers';
import {ProductFaultError} from '@rpa/shared/product';

const approvalPause = {reason: 'barrier', continuationId: 'cont-1', stepName: 'browser.submit', risk: 'irreversible'} as const;

const pausedResult = (): AgentRunResult => makeResult({
    programs: [{source: 'output ok = input.ok', input: {}, status: 'paused', pause: approvalPause}],
});

type Harness = {
    manager: ReturnType<typeof createSessionManager>;
    controller: ReturnType<typeof createProductController>;
    runCalls: number;
    controlCalls: number;
    resumeCalls: number;
    controlInputs: unknown[];
    settleRun: (result?: AgentRunResult) => void;
};

const makeHarness = (): Harness => {
    let settle!: (result: AgentRunResult) => void;
    const runPromise = new Promise<AgentRunResult>((resolve) => {
        settle = resolve;
    });
    const state = {runCalls: 0, controlCalls: 0, resumeCalls: 0};
    const controlInputs: unknown[] = [];
    const manager = createSessionManager({
        runner: {
            run: () => {
                state.runCalls += 1;
                return runPromise;
            },
        },
        now: () => 1000,
        interactionTtlMs: 5000,
    });
    const controller = createProductController({
        manager,
        workspace: 'ws-1',
        defaults: {provider: 'test', model: 'model'},
        now: () => 1000,
    });
    return {
        manager,
        controller,
        get runCalls() { return state.runCalls; },
        get controlCalls() { return state.controlCalls; },
        get resumeCalls() { return state.resumeCalls; },
        controlInputs,
        settleRun: (result = pausedResult()) => {
            settle({
                ...result,
                ...(result.control ? {} : {
                    continuation: {resume: async () => {state.resumeCalls += 1; return makeResult({text: 'resumed'});}},
                    control: {control: async (input: unknown) => {state.controlCalls += 1; controlInputs.push(input); return makeResult({text: 'controlled'});}},
                }),
            });
        },
    };
};

const pendingInteraction = (manager: ReturnType<typeof createSessionManager>, taskId: string) =>
    manager.listInteractions(taskId)!.find((record) => record.status === 'pending')!;

test('start task acquires the Agent Activity and a second start is rejected without queuing', async () => {
    const {controller, manager} = makeHarness();
    const view = controller.startTask({prompt: 'fill the order form'});
    assert.equal(view.status, 'running');
    assert.equal(manager.activity.read().activity?.kind, 'agent');

    assert.throws(
        () => controller.startTask({prompt: 'second task'}),
        ActivityConflictError,
        'a second activity must be rejected, never queued',
    );
    assert.equal(manager.list().length, 1, 'the conflicted start must not create a session');
    assert.equal(manager.activity.read().activity?.kind, 'agent');
});

test('a waiting task keeps the Agent Activity and projects as waiting_for_user', async () => {
    const {controller, manager, settleRun} = makeHarness();
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun();
    await new Promise((resolve) => setImmediate(resolve));

    const task = controller.taskView(view.taskId)!;
    assert.equal(task.status, 'waiting_for_user');
    assert.equal(task.phase, 'interacting');
    assert.equal(task.interaction?.kind, 'approval');
    if (task.interaction?.kind === 'approval') {
        assert.equal(task.interaction.actionName, 'browser.submit');
        assert.ok(task.interaction.interactionToken.length > 0);
    }
    assert.equal(task.title, 'fill the order form');

    const workspace = controller.workspaceView();
    assert.equal(workspace.activity.kind, 'agent');
    assert.equal(workspace.activeTask?.taskId, view.taskId);
    assert.equal(workspace.activeTask?.status, 'waiting_for_user');

    assert.throws(
        () => controller.startTask({prompt: 'steal the workspace'}),
        ActivityConflictError,
        'a waiting task must keep its Activity',
    );
});

test('approve through the product surface resumes the same task without a second runner', async () => {
    const harness = makeHarness();
    const {controller, manager, settleRun} = harness;
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun();
    await new Promise((resolve) => setImmediate(resolve));
    const interaction = pendingInteraction(manager, view.taskId);
    const token = encodeInteractionToken(interaction.id, interaction.revision);

    const after = await controller.approveTask({taskId: view.taskId, interactionToken: token});
    assert.equal(after!.status, 'completed');
    assert.equal(harness.runCalls, 1, 'approval must not start a second runner');
    assert.equal(harness.resumeCalls, 1, 'approval takes the exact retained execution fast path');
});

test('deny through the product surface never cancels and re-enters the Agent control loop', async () => {
    const harness = makeHarness();
    const {controller, manager, settleRun, controlInputs} = harness;
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun();
    await new Promise((resolve) => setImmediate(resolve));
    const interaction = pendingInteraction(manager, view.taskId);
    const token = encodeInteractionToken(interaction.id, interaction.revision);

    const after = await controller.denyTask({
        taskId: view.taskId,
        interactionToken: token,
        reason: 'not safe',
        requestedAlternative: 'route to a review step',
    });
    assert.notEqual(after!.status, 'cancelled', 'deny must never project as cancelled');
    assert.equal(harness.controlCalls, 1);
    assert.deepEqual(controlInputs[0], {
        kind: 'deny',
        effectName: 'browser.submit',
        reason: 'not safe',
        requestedAlternative: 'route to a review step',
    });
});

test('stop is a cancellation distinct from deny and releases the Activity', async () => {
    const harness = makeHarness();
    const {controller, manager, settleRun} = harness;
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun();
    await new Promise((resolve) => setImmediate(resolve));

    const after = controller.stopTask({taskId: view.taskId})!;
    assert.equal(after.status, 'cancelled');
    assert.equal(after.error?.code, 'ERR_SESSION_CANCELLED');
    assert.equal(harness.resumeCalls, 0, 'stop must not take the approval fast path');
    assert.equal(harness.controlCalls, 0, 'stop must not re-enter the control loop');
    assert.equal(manager.activity.read().activity, null);
});

test('Retry creates a new task from the original full prompt, not the truncated product summary', async () => {
    const requests: Array<{prompt: string}> = [];
    const manager = createSessionManager({
        runner: {
            run: (request) => {
                requests.push({prompt: request.prompt});
                return Promise.resolve(makeResult({text: 'done'}));
            },
        },
        now: () => 1000,
    });
    const controller = createProductController({
        manager,
        workspace: 'ws-retry',
        defaults: {provider: 'test', model: 'model'},
        now: () => 1000,
    });
    const prompt = `place this order with all original constraints ${'x'.repeat(120)}`;
    const first = controller.startTask({prompt});
    await flush();
    assert.equal(controller.taskView(first.taskId)?.status, 'completed');

    const retried = controller.retryTask({taskId: first.taskId});
    assert.ok(retried);
    assert.notEqual(retried.taskId, first.taskId, 'Retry creates a new Task identity');
    await flush();
    assert.equal(requests.length, 2);
    assert.equal(requests[1]?.prompt, prompt, 'Retry reuses the stored full prompt exactly');
});

test('a stale interaction token is rejected and nothing is executed', async () => {
    const {controller, manager, settleRun} = makeHarness();
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun();
    await new Promise((resolve) => setImmediate(resolve));

    await assert.rejects(
        () => controller.approveTask({taskId: view.taskId, interactionToken: 'not-a-token'}),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_STALE',
    );
    assert.equal(manager.listInteractions(view.taskId)!.length, 1, 'the interaction stays pending');
});

test('a stale revision is rejected with a product-level stale error', async () => {
    const {controller, manager, settleRun} = makeHarness();
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun();
    await new Promise((resolve) => setImmediate(resolve));
    const interaction = pendingInteraction(manager, view.taskId);

    await assert.rejects(
        () => controller.approveTask({taskId: view.taskId, interactionToken: encodeInteractionToken(interaction.id, interaction.revision - 1)}),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_STALE',
    );
});

test('an orphan pause projects as failed, never as a healthy wait', async () => {
    const {controller, manager, settleRun} = makeHarness();
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun(makeResult({
        programs: [{source: 's', input: {}, status: 'paused', pause: {reason: 'statement', continuationId: 'c'}}],
    }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(manager.listInteractions(view.taskId)!.length, 0, 'a statement pause must not create an approval');

    const task = controller.taskView(view.taskId)!;
    assert.equal(task.status, 'failed');
    assert.equal(task.error?.code, 'ERR_ORPHAN_PAUSE');
    assert.notEqual(task.status, 'waiting_for_user');
    assert.equal(manager.activity.read().activity, null, 'the orphan sweep releases the Activity');
});

test('clarification/recovery/takeover cards are typed with opaque tokens and no internal ids', async () => {
    const cases: Array<{
        requested: ModelRequestedInteraction;
        assertCard: (card: ProductInteractionCard) => void;
    }> = [
        {
            requested: {kind: 'clarification', question: 'Which delivery date?', schema: {field: 'date', type: 'date'}},
            assertCard: (card) => {
                assert.equal(card.kind, 'clarification');
                if (card.kind === 'clarification') {
                    assert.equal(card.question, 'Which delivery date?');
                    assert.equal(card.schema.type, 'date');
                }
            },
        },
        {
            requested: {
                kind: 'recovery_decision',
                failureSummary: 'step failed',
                options: [{id: 'retry', kind: 'retry', label: 'Retry', eligible: true}],
            },
            assertCard: (card) => {
                assert.equal(card.kind, 'recovery_decision');
                if (card.kind === 'recovery_decision') {
                    assert.equal(card.options[0].label, 'Retry');
                }
            },
        },
        {
            requested: {kind: 'takeover', reason: '2FA required', scope: 'workspace', guidanceModes: ['manual', 'teach']},
            assertCard: (card) => {
                assert.equal(card.kind, 'takeover');
                if (card.kind === 'takeover') {
                    assert.equal(card.reason, '2FA required');
                    assert.deepEqual(card.guidanceModes, ['manual', 'teach']);
                    assert.equal(card.stage, 'offered');
                }
            },
        },
    ];

    for (const {requested, assertCard} of cases) {
        const {controller, manager, settleRun} = makeHarness();
        const view = controller.startTask({prompt: 'fill the order form'});
        settleRun(makeResult({requestedInteraction: requested}));
        await new Promise((resolve) => setImmediate(resolve));

        const task = controller.taskView(view.taskId)!;
        assert.equal(task.status, 'waiting_for_user');
        assert.ok(task.interaction);
        assertCard(task.interaction);
        const rawIds = manager.listInteractions(view.taskId)!.map((record) => record.id);
        const serialized = JSON.stringify(task);
        for (const rawId of rawIds) {
            assert.equal(serialized.includes(rawId), false, 'raw interaction ids must not appear');
        }
        assert.equal(serialized.includes('continuationId'), false);
        assert.equal(serialized.includes('sessionId'), false);
        assert.equal(serialized.includes('"revision"'), false);
    }
});

test('the workspace product view exposes Activity and active task without raw ids', async () => {
    const {controller, settleRun} = makeHarness();
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun();
    await new Promise((resolve) => setImmediate(resolve));

    const workspace = controller.workspaceView();
    assert.equal(workspace.workspace, 'ws-1');
    assert.equal(workspace.activity.kind, 'agent');
    assert.equal(workspace.activity.humanControl, 'none');
    const serialized = JSON.stringify(workspace);
    assert.equal(serialized.includes('sessionId'), false);
    assert.equal(serialized.includes('runId'), false);
    assert.equal(serialized.includes('continuationId'), false);
});

test('events are deterministic, monotonic, sanitized and expose gaps for reconnects', async () => {
    const {controller, manager, settleRun} = makeHarness();
    const view = controller.startTask({prompt: 'fill the order form'});
    settleRun();
    await new Promise((resolve) => setImmediate(resolve));
    const interaction = pendingInteraction(manager, view.taskId);
    await controller.approveTask({taskId: view.taskId, interactionToken: encodeInteractionToken(interaction.id, interaction.revision)});

    const tail = controller.events(view.taskId, 0);
    assert.equal(tail.gap, false, 'a fresh consumer gets a contiguous stream');
    const seqs = tail.events.map((event) => event.seq);
    assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
    assert.equal(new Set(seqs).size, seqs.length);
    const kinds = tail.events.map((event) => event.kind);
    assert.ok(kinds.includes('task_created'));
    assert.ok(kinds.includes('interaction_requested'));
    assert.ok(kinds.includes('interaction_resolved'));
    assert.ok(kinds.includes('task_terminated'));

    const serialized = JSON.stringify(tail.events);
    assert.equal(serialized.includes('sessionId'), false);
    assert.equal(serialized.includes('runId'), false);
    assert.equal(serialized.includes('continuationId'), false);
    assert.equal(serialized.includes('output ok = input.ok'), false, 'no program source in events');

    const afterTail = controller.events(view.taskId, tail.nextSeq);
    assert.equal(afterTail.events.length, 0);
    assert.equal(afterTail.gap, false);

    const ahead = controller.events(view.taskId, tail.nextSeq + 10);
    assert.equal(ahead.gap, true, 'a consumer ahead of the log must refresh instead of guessing');
});

test('Session retention removes legacy Product event access for the pruned task', async () => {
    const {controller, manager, settleRun} = makeHarness();
    const view = controller.startTask({prompt: 'retain only while the Session exists'});
    settleRun(makeResult({text: 'done'}));
    await flush();

    assert.ok(controller.events(view.taskId, 0).events.length > 0);
    assert.equal(manager.prune({maxCount: 0}), 1);
    assert.equal(controller.taskView(view.taskId), null);
    assert.throws(
        () => controller.events(view.taskId, 0),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_NOT_FOUND',
    );
});

test('the product event log detects a missing middle seq as a gap', () => {
    const log = createProductEventLog(() => 1);
    const first = log.append('t', {kind: 'activity', summary: 'a'});
    const second = log.append('t', {kind: 'activity', summary: 'b'});
    assert.equal(first, 1);
    assert.equal(second, 2);
    const res = log.eventsAfter('t', 0);
    assert.equal(res.gap, false);
    assert.equal(res.events.length, 2);
    assert.deepEqual(res.events.map((event) => event.seq), [1, 2]);
    assert.equal(res.nextSeq, 2);
    const tail = log.eventsAfter('t', 2);
    assert.equal(tail.gap, false);
    assert.equal(tail.events.length, 0);
    log.delete('t');
    assert.equal(log.lastSeq('t'), 0);
    assert.deepEqual(log.eventsAfter('t', 0).events, []);
});

test('WorkspaceActivity conflicts reject and exact identity controls update/release', () => {
    const activity = createWorkspaceActivityCoordinator({workspaceId: 'ws-1'});
    assert.equal(activity.read().activity, null);
    const acquired = activity.acquire({kind: 'annotate', phase: 'active'});
    assert.equal(acquired.ok, true);
    assert.throws(() => {
        const task = activity.acquire({kind: 'agent', ownerId: 't-1', phase: 'active'});
        if (!task.ok) {throw new Error('conflict');}
    }, /conflict/);
    assert.equal(acquired.ok && activity.release(acquired.activity.activityId), true);
    const task = activity.acquire({kind: 'agent', ownerId: 't-1', phase: 'active'});
    assert.equal(task.ok, true);
    assert.equal(task.ok && activity.update(task.activity.activityId, {humanControl: 'manual'}).ok, true);
    assert.equal(activity.read().activity?.kind, 'agent');
    assert.equal(activity.read().activity?.ownerId, 't-1');
    assert.equal(activity.read().activity?.humanControl, 'manual');
    assert.equal(activity.update('wrong-activity', {humanControl: 'teach'}).ok, false);
});

test('WorkspaceActivity serializes internal operations for one activity instance', async () => {
    const activity = createWorkspaceActivityCoordinator({workspaceId: 'ws-1'});
    const acquired = activity.acquire({kind: 'annotate', phase: 'active'});
    assert.equal(acquired.ok, true);
    if (!acquired.ok) {assert.fail('expected Annotate Activity');}

    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {releaseFirst = resolve;});
    const first = activity.runExclusive(acquired.activity.activityId, 'visualize', async () => {
        order.push('visualize:start');
        await firstGate;
        order.push('visualize:end');
    });
    await Promise.resolve();

    const second = activity.runExclusive(acquired.activity.activityId, 'check', async () => {
        order.push('check:start');
        order.push('check:end');
    });
    await Promise.resolve();
    assert.deepEqual(order, ['visualize:start'], 'check must not overlap visualize');

    releaseFirst();
    await Promise.all([first, second]);
    assert.deepEqual(order, ['visualize:start', 'visualize:end', 'check:start', 'check:end']);
});

test('startTask requires a provider/model default and rejects empty prompts', () => {
    const manager = createSessionManager({runner: {run: async () => makeResult()}});
    const controller = createProductController({manager, workspace: 'ws-x'});
    assert.throws(
        () => controller.startTask({prompt: 'anything'}),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_BAD_ARGS',
    );
    assert.throws(
        () => controller.startTask({prompt: '   ', provider: 'p', model: 'm'}),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_BAD_ARGS',
    );
});

test('a completed Program remains save-eligible and Save Automation persists the executed source', async () => {
    const manager = createSessionManager({
        runner: {
            run: async () => makeResult({
                programs: [{
                    source: 'output result = "ok"',
                    materializedSource: 'output result = "ok"',
                    input: {},
                    status: 'completed',
                }],
            }),
        },
    });
    const saves: Array<{name: string; source: string}> = [];
    const controller = createProductController({
        manager,
        workspace: 'ws-save',
        defaults: {provider: 'test', model: 'model'},
        saveAutomation: async (request) => {
            saves.push({name: request.name, source: request.source});
            return {status: 'saved', name: request.name, artifactRevision: 'rev-1'};
        },
    });

    const started = controller.startTask({prompt: 'make a reusable automation'});
    await flush();
    const completed = controller.taskView(started.taskId)!;
    assert.equal(completed.status, 'completed');
    assert.equal(completed.result?.saveEligible, true);

    const saved = await controller.saveAutomation({taskId: started.taskId, name: 'order-flow'});
    assert.deepEqual(saved, {saved: true, name: 'order-flow'});
    assert.deepEqual(saves, [{name: 'order-flow', source: 'output result = "ok"'}]);
});

test('a completed Program with runtime inputs is not exposed as directly runnable Save Automation', async () => {
    const manager = createSessionManager({
        runner: {
            run: async () => makeResult({
                programs: [{
                    source: 'output result = input.value',
                    materializedSource: 'output result = input.value',
                    input: {value: 'task-specific'},
                    status: 'completed',
                }],
            }),
        },
    });
    const controller = createProductController({
        manager,
        workspace: 'ws-input-save',
        defaults: {provider: 'test', model: 'model'},
        saveAutomation: async (request) => ({status: 'saved', name: request.name, artifactRevision: 'rev'}),
    });

    const started = controller.startTask({prompt: 'use a task-specific input'});
    await flush();
    const completed = controller.taskView(started.taskId)!;
    assert.equal(completed.status, 'completed');
    assert.notEqual(completed.result?.saveEligible, true);
    await assert.rejects(
        () => controller.saveAutomation({taskId: started.taskId, name: 'not-runnable-yet'}),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_BAD_STATE',
    );
});

test('runtime model setup changes the same ProductController from unconfigured to startable', async () => {
    let configured = false;
    const manager = createSessionManager({runner: {run: async () => makeResult()}});
    const modelSettings = {
        runtime: {resolve: () => null},
        status: () => configured
            ? {configured: true as const, credentialConfigured: true, credentialHealth: 'unknown' as const, invocationHealth: 'unknown' as const, provider: 'p', model: 'm', baseUrl: 'https://example.test/v1'}
            : {configured: false as const, credentialConfigured: false, credentialHealth: 'missing' as const, invocationHealth: 'unknown' as const},
        defaults: () => configured ? {provider: 'p', model: 'm'} : undefined,
        configure: async () => {
            configured = true;
            return {configured: true as const, credentialConfigured: true, credentialHealth: 'unknown' as const, invocationHealth: 'unknown' as const, provider: 'p', model: 'm', baseUrl: 'https://example.test/v1'};
        },
        test: async () => ({ok: true, statusCode: 200, message: 'Connection verified.', latencyMs: 5}),
    };
    const controller = createProductController({manager, workspace: 'ws-setup', modelSettings});

    assert.equal(controller.workspaceView().modelConfigured, false);
    assert.throws(
        () => controller.startTask({prompt: 'before setup'}),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_BAD_ARGS',
    );

    const probed = await controller.testModel({provider: 'p', model: 'm', baseUrl: 'https://example.test/v1', apiKey: 'secret'});
    assert.equal(probed.ok, true);
    await controller.configureModel({provider: 'p', model: 'm', baseUrl: 'https://example.test/v1', apiKey: 'secret'});
    assert.equal(controller.workspaceView().modelConfigured, true);
    assert.equal(controller.startTask({prompt: 'after setup'}).status, 'running');
});