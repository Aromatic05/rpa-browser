import test from 'node:test';
import assert from 'node:assert/strict';
import { runDslSource } from '../../../../src/automation/dsl/runtime';
import {createDslDebugController} from '../../../../src/automation/dsl/debug/controller';
import { DslValidationError } from '../../../../src/program/dsl/diagnostics/errors';
import type { DslCheckpointProvider } from '../../../../src/automation/dsl/emit';
import type { RunStepsDeps } from '../../../../src/automation/runner/run_steps';
import type { Checkpoint } from '../../../../src/automation/runner/checkpoint';
import type { StepUnion } from '../../../../src/automation/runner/steps/types';
import { completeRunStepsDeps } from '../../../helpers/run_steps_workspace';

const createDeps = (calls: Array<Record<string, unknown>>): RunStepsDeps =>
    completeRunStepsDeps({
        runtime: {
            ensureActivePage: async () => ({
                workspaceName: 'ws-dsl-source',
                tabName: 'tk-dsl-source',
                traceCtx: { cache: {} },
            }),
        },
        config: {} as any,
        pluginHost: {
            getExecutors: () =>
                ({
                    'browser.query': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args });
                        return {
                            stepId: step.id,
                            ok: true,
                            data: { kind: 'nodeId', nodeId: 'buyer-input' },
                        };
                    },
                    'browser.fill': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args });
                        return { stepId: step.id, ok: true, data: { filled: true } };
                    },
                }) as any,
        } as any,
    });

test('runDslSource executes parse normalize validate and run', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const checkpoint: Checkpoint = {
        id: 'ensure_logged_in',
        kind: 'procedure',
        output: {
            loginState: { ref: 'input.username' },
        },
    };
    const checkpointProvider: DslCheckpointProvider = {
        getCheckpoint: (id) => (id === checkpoint.id ? checkpoint : null),
    };

    const result = await runDslSource(
        `
use checkpoint "ensure_logged_in" with {
  username: input.username
}

let buyer = query entity.target "order.form" {
  kind: "form.field"
  fieldKey: "buyer"
}

for user in input.users:
  if user.enabled:
    fill buyer with user.name
        `,
        {
            workspaceName: 'ws-dsl-source',
            deps: createDeps(calls),
            checkpointProvider,
            input: {
                username: 'root',
                users: [
                    { name: 'alice', enabled: true },
                    { name: 'bob', enabled: false },
                ],
            },
        },
    );

    assert.deepEqual(result.diagnostics, []);
    assert.deepEqual(result.scope.output, {});
    assert.equal(calls.length, 2);
});

test('runDslSource throws DslValidationError with diagnostics', async () => {
    await assert.rejects(
        () =>
            runDslSource(
                `
click buyer
                `,
                {
                    workspaceName: 'ws-dsl-source',
                    deps: createDeps([]),
                    input: {},
                },
            ),
        (error: unknown) =>
            error instanceof DslValidationError &&
            error.diagnostics.length > 0 &&
            error.diagnostics[0].code === 'ERR_DSL_VAR_NOT_DEFINED',
    );
});

test('runDslSource rejects missing runtime input refs before an earlier browser effect can execute', async () => {
    let clickCalls = 0;
    await assert.rejects(
        () => runDslSource(
            'click input.target\noutput ok = input.ok',
            {
                workspaceName: 'ws-input-preflight',
                deps: {} as RunStepsDeps,
                input: {target: {nodeId: 'sync', ok: 'nested-wrongly'}},
                stepExecutionPort: {
                    execute: async (step) => {
                        if (step.name === 'browser.click') {clickCalls += 1;}
                        return {stepId: step.id, ok: true, data: {}};
                    },
                },
            },
        ),
        (error: unknown) => error instanceof DslValidationError
            && error.diagnostics.some((diagnostic) =>
                diagnostic.code === 'ERR_DSL_INPUT_REF_NOT_FOUND'
                && diagnostic.message === 'DSL input ref is not provided: input.ok'),
    );
    assert.equal(clickCalls, 0, 'input-shape errors must fail before browser effects');
});

test('runDslSource accepts present top-level and nested runtime input refs', async () => {
    let clickCalls = 0;
    const result = await runDslSource(
        'click input.target\noutput ok = input.ok\noutput name = input.user.name',
        {
            workspaceName: 'ws-input-preflight',
            deps: {} as RunStepsDeps,
            input: {target: {nodeId: 'sync'}, ok: true, user: {name: 'alice'}},
            stepExecutionPort: {
                execute: async (step) => {
                    if (step.name === 'browser.click') {clickCalls += 1;}
                    return {stepId: step.id, ok: true, data: {}};
                },
            },
        },
    );
    assert.equal(clickCalls, 1);
    assert.deepEqual(result.scope.output, {ok: true, name: 'alice'});
});

test('runDslSource unwraps production browser.query envelopes before using query values and targets', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const result = await runDslSource(
        `
let buyer = query entity.target "order.form" {
  kind: "form.field"
  fieldKey: "buyer"
}
let rows = query table "order.list" currentRows
fill buyer with rows.0.name
        `,
        {
            workspaceName: 'ws-dsl-source',
            deps: completeRunStepsDeps({
                runtime: {
                    ensureActivePage: async () => ({
                        workspaceName: 'ws-dsl-source', tabName: 'tk-dsl-source', traceCtx: { cache: {} },
                    }),
                },
                config: {} as any,
                pluginHost: {
                    getExecutors: () => ({
                        'browser.query': async (step: StepUnion) => {
                            calls.push({ name: step.name, args: step.args });
                            return (step.args as { op: string }).op === 'entity.target'
                                ? { stepId: step.id, ok: true, data: { kind: 'nodeId', nodeId: 'buyer-input' } }
                                : { stepId: step.id, ok: true, data: { kind: 'value', value: [{ name: 'alice' }] } };
                        },
                        'browser.fill': async (step: StepUnion) => {
                            calls.push({ name: step.name, args: step.args });
                            return { stepId: step.id, ok: true, data: { filled: true } };
                        },
                    }) as any,
                } as any,
            }),
            input: {},
        },
    );

    assert.deepEqual(result.scope.vars.rows, [{ name: 'alice' }]);
    assert.deepEqual(calls.at(-1)?.args, { nodeId: 'buyer-input', value: 'alice' });
});

test('runDslSource resumes from a saved top-level scope without replaying earlier statements', async () => {
    let clickCalls = 0;
    const controller = createDslDebugController({initialMode: 'step'});
    const running = runDslSource(`
        click input.target
        let value = compute first(input.next)
        output result = vars.value
    `, {
        workspaceName: 'ws-dsl-resume',
        deps: {} as RunStepsDeps,
        input: {target: {nodeId: 'should-not-run'}, next: [2]},
        stepExecutionPort: {
            execute: async (step) => {
                clickCalls += 1;
                return {stepId: step.id, ok: true, data: {clicked: true}};
            },
        },
        debugPort: controller.port,
        resume: {
            startIndex: 1,
            scope: {
                input: {target: {nodeId: 'should-not-run'}, next: [2]},
                vars: {},
                output: {},
            },
        },
    });

    const pause = await controller.waitForPause();
    assert.equal(pause.reason, 'statement');
    assert.equal(pause.location.path, 'body.1');
    assert.equal(clickCalls, 0);
    controller.continue(pause.continuationId);

    const result = await running;
    assert.equal(clickCalls, 0);
    assert.deepEqual(result.scope.vars, {value: 2});
    assert.deepEqual(result.scope.output, {result: 2});
});
