import {runDslWithRunner} from '@rpa/runner/dsl';
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDsl, parseDsl} from '@rpa/executor/language';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import type {StepUnion} from '@rpa/script/steps';
import { completeRunStepsDeps } from '../../../helpers/run_steps_workspace';

type StubCall = {
    name: string;
    args: Record<string, unknown>;
};

const createDeps = (calls: StubCall[]): RunStepsDeps =>
    completeRunStepsDeps({
        runtime: {
            ensureActivePage: async () => ({
                workspaceName: 'ws-dsl',
                tabName: 'tk-dsl',
                traceCtx: { cache: {} },
            }),
        },
        config: {} as any,
        pluginHost: {
            getExecutors: () =>
                ({
                    'browser.query': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args as Record<string, unknown> });
                        return {
                            stepId: step.id,
                            ok: true,
                            data: {
                                kind: 'nodeId',
                                nodeId: 'buyer-input',
                                meta: {controlKind: 'custom_select'},
                            },
                        };
                    },
                    'browser.type': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args as Record<string, unknown> });
                        return { stepId: step.id, ok: true, data: { typed: true } };
                    },
                    'browser.select_option': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args as Record<string, unknown> });
                        return { stepId: step.id, ok: true, data: { selected: true } };
                    },
                    'browser.set_checked': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args as Record<string, unknown> });
                        return { stepId: step.id, ok: true, data: { checked: true } };
                    },
                    'browser.snapshot': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args as Record<string, unknown> });
                        return { stepId: step.id, ok: true, data: { snapshot: true } };
                    },
                }) as any,
        } as any,
    }, {workspaceName: 'ws-dsl'});

test('runDsl executes type/select/set_checked/snapshot as browser steps', async () => {
    const calls: StubCall[] = [];
    const program = normalizeDsl(
        parseDsl(`
            let buyer = query entity.target "order.form" {
              kind: "form.field"
              fieldKey: "buyer"
            }

            type buyer with input.text
            select buyer with input.value
            set_checked buyer with input.checked
            snapshot
        `),
    );

    await runDslWithRunner(program, {
        workspaceName: 'ws-dsl',
        deps: createDeps(calls),
        input: { text: 'alice', value: 'approved', checked: true },
    });

    assert.deepEqual(
        calls.map((item) => item.name),
        ['browser.query', 'browser.type', 'browser.select_option', 'browser.set_checked', 'browser.snapshot'],
    );
    assert.deepEqual(calls[1].args, { nodeId: 'buyer-input', text: 'alice' });
    assert.deepEqual(calls[2].args, { nodeId: 'buyer-input', kind: 'custom_select', values: ['approved'] });
    assert.deepEqual(calls[3].args, { nodeId: 'buyer-input', checked: true });
    assert.deepEqual(calls[4].args, {});
});

test('runDsl wait delays execution and does not emit a step', async () => {
    const calls: StubCall[] = [];
    const program = normalizeDsl(
        parseDsl(`
            wait 60
            snapshot
        `),
    );

    const startedAt = Date.now();
    await runDslWithRunner(program, {
        workspaceName: 'ws-dsl',
        deps: createDeps(calls),
    });
    const elapsed = Date.now() - startedAt;

    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, 'browser.snapshot');
    assert.equal(elapsed >= 40, true);
});
