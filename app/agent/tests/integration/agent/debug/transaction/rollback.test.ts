import test from 'node:test';
import assert from 'node:assert/strict';
import {createDslDebugExecutionSession} from '@rpa/harness/debug';
import type {WorldView} from '@rpa/harness/observation';
import {PageSnapshotSessionStore} from '@rpa/executor/session';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import type {StepExecutionPort} from '@rpa/executor/language';
import {createV2BusinessPage} from '../../../../helpers/v2_business_page';

const createViews = async (): Promise<[WorldView, WorldView]> => {
    const store = new PageSnapshotSessionStore<object>();
    const pageKey = {};
    const fixture = createV2BusinessPage();
    const first = await store.ensureFresh({pageKey, pageUrl: '/orders', capture: async () => fixture.capture});
    const secondCapture = structuredClone(fixture.capture);
    secondCapture.control.observation.identity.captureRevision = 2;
    const second = await store.ensureFresh({
        pageKey,
        pageUrl: '/orders',
        reason: 'explicit',
        capture: async () => secondCapture,
    });
    const toView = (entry: typeof first): WorldView => Object.freeze({
        workspaceName: 'ws-rollback',
        tabName: 'main',
        pageUrl: entry.pageUrl,
        revision: Object.freeze({...entry.identity}),
        entry,
    });
    return [toView(first), toView(second)];
};

test('rollback is a no-op restore when savepoint World and effect position are unchanged', async () => {
    const [view] = await createViews();
    const execution = createDslDebugExecutionSession({
        source: 'output result = input.value',
        context: {
            workspaceName: 'ws-rollback',
            deps: {} as RunStepsDeps,
            input: {value: 1},
            stepExecutionPort: {execute: async (step) => ({stepId: step.id, ok: true, data: {}})},
        },
        worldViewSource: {pin: async () => view},
        debug: {initialMode: 'step'},
    });

    const paused = await execution.waitForPause();
    const savepoint = execution.savepoint(paused.continuationId, 'stable');
    const rollback = await execution.rollback(paused.continuationId, savepoint.id);

    assert.deepEqual(rollback, {
        status: 'restored',
        mode: 'noop',
        savepoint,
        world: paused.world,
    });
    assert.equal(execution.transaction(paused.continuationId).effectCount, 0);

    await execution.advance(paused.continuationId, 'continue');
});

test('rollback blocks instead of pretending to restore an executed World effect', async () => {
    const [first, second] = await createViews();
    let current = first;
    let clickCalls = 0;
    const execution = createDslDebugExecutionSession({
        source: `
            click input.target
            output done = input.done
        `,
        context: {
            workspaceName: 'ws-rollback',
            deps: {} as RunStepsDeps,
            input: {target: {nodeId: 'submit'}, done: true},
            stepExecutionPort: {
                execute: async (step) => {
                    clickCalls += 1;
                    current = second;
                    return {stepId: step.id, ok: true, data: {clicked: true}};
                },
            },
        },
        worldViewSource: {pin: async () => current},
        debug: {breakBeforeEffects: true, breakpoints: [{line: 3}]},
    });

    const beforeEffect = await execution.waitForPause();
    const savepoint = execution.savepoint(beforeEffect.continuationId, 'before-click');
    const next = await execution.advance(beforeEffect.continuationId, 'continue');
    assert.equal(next.status, 'paused');
    if (next.status !== 'paused') {throw new Error('expected pause after effect');}

    const rollback = await execution.rollback(next.pause.continuationId, savepoint.id);
    assert.equal(rollback.status, 'blocked');
    if (rollback.status !== 'blocked') {throw new Error('expected blocked rollback');}
    assert.equal(rollback.reason, 'effects_require_compensation');
    assert.equal(rollback.effects.length, 1);
    assert.equal(rollback.effects[0].effect.stepName, 'browser.click');
    assert.equal(rollback.diff.ok, true);
    if (rollback.diff.ok) {
        assert.deepEqual(rollback.diff.worldBefore.revision, first.revision);
        assert.deepEqual(rollback.diff.worldAfter.revision, second.revision);
    }
    assert.equal(clickCalls, 1);
    assert.equal(execution.transaction(next.pause.continuationId).effectCount, 1);

    await execution.advance(next.pause.continuationId, 'abort');
});

test('rollback treats a definitely-not-started failed effect as a semantic no-op across capture refresh', async () => {
    const [first, second] = await createViews();
    let current = first;
    const execution = createDslDebugExecutionSession({
        source: `
            click input.target
            output done = input.done
        `,
        context: {
            workspaceName: 'ws-rollback',
            deps: {} as RunStepsDeps,
            input: {target: {nodeId: 'not-clickable'}, done: true},
            stepExecutionPort: {
                execute: async (step) => {
                    current = second;
                    return {
                        stepId: step.id,
                        ok: false,
                        error: {
                            code: 'ERR_UNRESOLVED',
                            message: 'canonical node does not expose the required capability',
                            effectExecution: 'not_started',
                        },
                    } as Awaited<ReturnType<StepExecutionPort['execute']>>;
                },
            },
        },
        worldViewSource: {pin: async () => current},
        debug: {breakBeforeEffects: true, breakOnFailure: true},
    });

    const beforeEffect = await execution.waitForPause();
    const savepoint = execution.savepoint(beforeEffect.continuationId, 'before-unresolved-click');
    const failed = await execution.advance(beforeEffect.continuationId, 'continue');
    assert.equal(failed.status, 'paused');
    if (failed.status !== 'paused') {throw new Error('expected failure pause');}
    assert.equal(failed.pause.reason, 'failure');

    const rollback = await execution.rollback(failed.pause.continuationId, savepoint.id, {strategy: 'physical'});
    assert.equal(rollback.status, 'restored');
    if (rollback.status !== 'restored') {throw new Error('expected semantic no-op rollback');}
    assert.equal(rollback.mode, 'noop');
    assert.deepEqual(rollback.world.revision, second.revision);

    await execution.advance(failed.pause.continuationId, 'abort');
});

test('rollback returns not-found without changing the retained continuation', async () => {
    const [view] = await createViews();
    const execution = createDslDebugExecutionSession({
        source: 'output result = input.value',
        context: {
            workspaceName: 'ws-rollback',
            deps: {} as RunStepsDeps,
            input: {value: 1},
            stepExecutionPort: {execute: async (step) => ({stepId: step.id, ok: true, data: {}})},
        },
        worldViewSource: {pin: async () => view},
        debug: {initialMode: 'step'},
    });

    const paused = await execution.waitForPause();
    const rollback = await execution.rollback(paused.continuationId, 'missing');
    assert.deepEqual(rollback, {
        status: 'not_found',
        error: {code: 'ERR_NOT_FOUND', message: 'transaction savepoint not found: missing'},
    });
    assert.deepEqual(execution.transaction(paused.continuationId).current, paused.world);
    await execution.advance(paused.continuationId, 'abort');
});

test('physical rollback refuses unsupported click compensation before executing anything else', async () => {
    const [first, second] = await createViews();
    let current = first;
    let calls = 0;
    const port: StepExecutionPort = {
        execute: async (step) => {
            calls += 1;
            current = second;
            return {stepId: step.id, ok: true, data: {clicked: true}};
        },
    };
    const execution = createDslDebugExecutionSession({
        source: `
            click input.target
            output done = input.done
        `,
        context: {
            workspaceName: 'ws-rollback',
            deps: {} as RunStepsDeps,
            input: {target: {nodeId: 'submit'}, done: true},
            stepExecutionPort: port,
        },
        compensationPort: port,
        worldViewSource: {pin: async () => current},
        debug: {breakBeforeEffects: true, breakpoints: [{line: 3}]},
    });

    const beforeEffect = await execution.waitForPause();
    const savepoint = execution.savepoint(beforeEffect.continuationId, 'before-click');
    const next = await execution.advance(beforeEffect.continuationId, 'continue');
    assert.equal(next.status, 'paused');
    if (next.status !== 'paused') {throw new Error('expected pause after click');}

    const rollback = await execution.rollback(next.pause.continuationId, savepoint.id, {strategy: 'physical'});
    assert.equal(rollback.status, 'blocked');
    if (rollback.status !== 'blocked') {throw new Error('expected blocked rollback');}
    assert.equal(rollback.reason, 'compensation_unavailable');
    assert.equal(rollback.plans?.[0]?.status, 'unavailable');
    assert.equal(calls, 1);

    await execution.advance(next.pause.continuationId, 'abort');
});

const stampCaptureRevision = (
    capture: ReturnType<typeof createV2BusinessPage>['capture'],
    captureRevision: number,
): ReturnType<typeof createV2BusinessPage>['capture'] => {
    const cloned = structuredClone(capture);
    cloned.control.observation.identity.captureRevision = captureRevision;
    for (const records of Object.values(cloned.control.observation.geometry)) {
        for (const record of records) {record.captureRevision = captureRevision;}
    }
    for (const form of Object.values(cloned.form.forms.forms)) {
        for (const fragment of form.geometry) {
            for (const record of fragment.records) {record.captureRevision = captureRevision;}
        }
    }
    for (const table of Object.values(cloned.table.tables.tables)) {
        for (const fragment of table.geometry) {
            for (const record of fragment.records) {record.captureRevision = captureRevision;}
        }
    }
    return cloned;
};

const createGeometryViews = async (options: Readonly<{
    mutatePanelText?: string;
    secondPageUrl?: string;
}> = {}): Promise<[WorldView, WorldView]> => {
    const store = new PageSnapshotSessionStore<object>();
    const pageKey = {};
    const fixture = createV2BusinessPage({withGeometry: true});
    const firstCapture = stampCaptureRevision(fixture.capture, 4);
    const first = await store.ensureFresh({
        pageKey,
        pageUrl: '/orders',
        capture: async () => firstCapture,
    });
    const secondCapture = stampCaptureRevision(fixture.capture, 6);
    if (options.mutatePanelText !== undefined) {
        (secondCapture.control.observation.text as Record<string, string | undefined>)[fixture.nodeIds.panel] =
            options.mutatePanelText;
    }
    const second = await store.ensureFresh({
        pageKey,
        pageUrl: options.secondPageUrl ?? '/orders',
        reason: 'explicit',
        capture: async () => secondCapture,
    });
    const toView = (entry: typeof first): WorldView => Object.freeze({
        workspaceName: 'ws-rollback',
        tabName: 'main',
        pageUrl: entry.pageUrl,
        revision: Object.freeze({...entry.identity}),
        entry,
    });
    return [toView(first), toView(second)];
};

test('rewind succeeds after patching a not_started failed fill on select when captureRevision advances with zero semantic drift', async () => {
    const [rev4, rev6] = await createGeometryViews();
    let current = rev4;
    const executedSteps: string[] = [];
    const execution = createDslDebugExecutionSession({
        source: [
            'fill input.nameField with input.name',
            'fill input.choiceField with input.choice',
            'output done = input.done',
        ].join('\n'),
        context: {
            workspaceName: 'ws-rollback',
            deps: {} as RunStepsDeps,
            input: {
                nameField: {nodeId: 'name'},
                name: 'Alice',
                choiceField: {nodeId: 'country'},
                choice: 'US',
                done: true,
            },
            stepExecutionPort: {
                execute: async (step) => {
                    executedSteps.push(step.name);
                    if (step.name === 'browser.fill' && step.args.value === 'US') {
                        // Simulate read-only target resolution recapture incrementing captureRevision 4 -> 6
                        // before failing with effectExecution='not_started' on a <select> control.
                        current = rev6;
                        return {
                            stepId: step.id,
                            ok: false,
                            error: {
                                code: 'ERR_UNRESOLVED',
                                message: 'canonical node does not expose the required capability',
                                effectExecution: 'not_started',
                            },
                        } as Awaited<ReturnType<StepExecutionPort['execute']>>;
                    }
                    return {stepId: step.id, ok: true, data: {}};
                },
            },
        },
        worldViewSource: {pin: async () => current},
        debug: {breakOnFailure: true},
    });

    const failed = await execution.waitForPause();
    assert.equal(failed.reason, 'failure');
    assert.equal(failed.location.path, 'body.1');
    assert.equal(failed.world.revision.captureRevision, 6);

    const patched = execution.patchProgram(
        failed.continuationId,
        'main',
        'body.1',
        'select input.choiceField with input.choice',
    );
    assert.equal(patched.status, 'patched');

    const plan = execution.rewindPlan(failed.continuationId, {programId: 'main', path: 'body.1'});
    assert.equal(plan.status, 'ready');
    if (plan.status !== 'ready') {throw new Error('expected rewind candidate');}
    const candidate = plan.candidates[0];
    assert.equal(candidate.world.revision.captureRevision, 4);

    const rewound = await execution.rewind(failed.continuationId, candidate.savepointId);
    assert.equal(rewound.status, 'rewound');
    if (rewound.status !== 'rewound') {throw new Error('expected benign captureRevision bump to allow rewind');}
    assert.equal(rewound.pause.location.path, 'body.1');
    assert.equal(rewound.pause.world.revision.captureRevision, 6);

    const finished = await execution.advance(rewound.pause.continuationId, 'continue');
    assert.equal(finished.status, 'completed');
    if (finished.status !== 'completed') {throw new Error('expected patched program to complete');}
    assert.deepEqual(finished.output, {done: true});
    assert.deepEqual(executedSteps, ['browser.fill', 'browser.fill', 'browser.select_option']);
});

test('rewind still strictly blocks with world_drift when DOM semantics actually mutated across captureRevision bump', async () => {
    const [rev4, rev6Mutated] = await createGeometryViews({mutatePanelText: '已变更面板'});
    let current = rev4;
    const execution = createDslDebugExecutionSession({
        source: [
            'fill input.choiceField with input.choice',
            'output done = input.done',
        ].join('\n'),
        context: {
            workspaceName: 'ws-rollback',
            deps: {} as RunStepsDeps,
            input: {choiceField: {nodeId: 'country'}, choice: 'US', done: true},
            stepExecutionPort: {
                execute: async (step) => {
                    current = rev6Mutated;
                    return {
                        stepId: step.id,
                        ok: false,
                        error: {
                            code: 'ERR_UNRESOLVED',
                            message: 'canonical node does not expose the required capability',
                            effectExecution: 'not_started',
                        },
                    } as Awaited<ReturnType<StepExecutionPort['execute']>>;
                },
            },
        },
        worldViewSource: {pin: async () => current},
        debug: {breakOnFailure: true},
    });

    const failed = await execution.waitForPause();
    assert.equal(failed.reason, 'failure');
    const plan = execution.rewindPlan(failed.continuationId, {programId: 'main', path: 'body.0'});
    assert.equal(plan.status, 'ready');
    if (plan.status !== 'ready') {throw new Error('expected rewind candidate');}

    const rewound = await execution.rewind(failed.continuationId, plan.candidates[0].savepointId);
    assert.equal(rewound.status, 'blocked');
    if (rewound.status !== 'blocked') {throw new Error('expected blocked rewind on real DOM drift');}
    assert.equal(rewound.reason, 'world_not_restored');
    assert.equal(rewound.rollback.status, 'blocked');
    if (rewound.rollback.status !== 'blocked') {throw new Error('expected blocked rollback');}
    assert.equal(rewound.rollback.reason, 'world_drift');
    assert.equal(rewound.rollback.diff.ok, true);
    if (rewound.rollback.diff.ok) {
        assert.equal(rewound.rollback.diff.diff.projection.meta.changedNodeCount, 1);
    }

    await execution.advance(failed.continuationId, 'abort');
});

test('rewind still strictly blocks with world_drift when pageUrl changes under the same pageEpoch', async () => {
    const [rev4, rev6UrlChanged] = await createGeometryViews({secondPageUrl: '/orders?step=2'});
    let current = rev4;
    const execution = createDslDebugExecutionSession({
        source: [
            'fill input.choiceField with input.choice',
            'output done = input.done',
        ].join('\n'),
        context: {
            workspaceName: 'ws-rollback',
            deps: {} as RunStepsDeps,
            input: {choiceField: {nodeId: 'country'}, choice: 'US', done: true},
            stepExecutionPort: {
                execute: async (step) => {
                    current = rev6UrlChanged;
                    return {
                        stepId: step.id,
                        ok: false,
                        error: {
                            code: 'ERR_UNRESOLVED',
                            message: 'canonical node does not expose the required capability',
                            effectExecution: 'not_started',
                        },
                    } as Awaited<ReturnType<StepExecutionPort['execute']>>;
                },
            },
        },
        worldViewSource: {pin: async () => current},
        debug: {breakOnFailure: true},
    });

    const failed = await execution.waitForPause();
    assert.equal(failed.reason, 'failure');
    const plan = execution.rewindPlan(failed.continuationId, {programId: 'main', path: 'body.0'});
    assert.equal(plan.status, 'ready');
    if (plan.status !== 'ready') {throw new Error('expected rewind candidate');}

    const rewound = await execution.rewind(failed.continuationId, plan.candidates[0].savepointId);
    assert.equal(rewound.status, 'blocked');
    if (rewound.status !== 'blocked') {throw new Error('expected blocked rewind on URL drift');}
    assert.equal(rewound.reason, 'world_not_restored');
    assert.equal(rewound.rollback.status, 'blocked');
    if (rewound.rollback.status !== 'blocked') {throw new Error('expected blocked rollback');}
    assert.equal(rewound.rollback.reason, 'world_drift');

    await execution.advance(failed.continuationId, 'abort');
});
