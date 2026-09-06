import {runDslWithRunner} from '@rpa/executor/runner';
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDsl, parseDsl} from '@rpa/executor/language';
import { DslRuntimeError } from '@rpa/script/syntax';
import type {RunStepsDeps} from '@rpa/executor/runner';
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
                workspaceName: 'ws-dsl-cf',
                tabName: 'tk-dsl-cf',
                traceCtx: { cache: {} },
            }),
        },
        config: {} as any,
        pluginHost: {
            getExecutors: () =>
                ({
                    'browser.query': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args as Record<string, unknown> });
                        const args = step.args as { op?: string; businessTag?: string; query?: string; target?: { fieldKey?: string } };
                        if (args.op === 'entity') {
                            return {
                                stepId: step.id,
                                ok: true,
                                data: { kind: 'value', value: true },
                            };
                        }
                        return {
                            stepId: step.id,
                            ok: true,
                            data: { kind: 'nodeId', nodeId: `${args.target?.fieldKey || 'buyer'}-input` },
                        };
                    },
                    'browser.fill': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args as Record<string, unknown> });
                        return { stepId: step.id, ok: true, data: { filled: true } };
                    },
                    'browser.click': async (step: StepUnion) => {
                        calls.push({ name: step.name, args: step.args as Record<string, unknown> });
                        return { stepId: step.id, ok: true, data: { clicked: true } };
                    },
                }) as any,
        } as any,
    }, {workspaceName: 'ws-dsl-cf'});

test('runDsl executes for body over input users and uses row.name', async () => {
    const calls: StubCall[] = [];
    const program = normalizeDsl(
        parseDsl(`
let buyer = query entity.target "order.form" {
  kind: "form.field"
  fieldKey: "buyer"
}

for user in input.users:
  fill buyer with user.name
        `),
    );

    const result = await runDslWithRunner(program, {
        workspaceName: 'ws-dsl-cf',
        deps: createDeps(calls),
        input: {
            users: [{ name: 'alice' }, { name: 'bob' }],
        },
    });

    assert.deepEqual(
        calls.filter((item) => item.name === 'browser.fill').map((item) => item.args.value),
        ['alice', 'bob'],
    );
    assert.equal(Object.hasOwn(result.scope.vars, 'user'), false);
});

test('runDsl throws when for iterable is not an array', async () => {
    await assert.rejects(
        () =>
            runDslWithRunner(
                normalizeDsl(
                    parseDsl(`
for user in input.user:
  click submit
                    `),
                ),
                {
                    workspaceName: 'ws-dsl-cf',
                    deps: createDeps([]),
                    input: { user: { name: 'alice' } },
                },
            ),
        (error: unknown) => error instanceof DslRuntimeError && error.code === 'ERR_DSL_BAD_ITERABLE',
    );
});

test('runDsl executes if then and else branches dynamically', async () => {
    const trueCalls: StubCall[] = [];
    const falseCalls: StubCall[] = [];
    const program = normalizeDsl(
        parseDsl(`
if input.enabled:
  click input.submit
else:
  click input.cancel
        `),
    );

    await runDslWithRunner(program, {
        workspaceName: 'ws-dsl-cf',
        deps: createDeps(trueCalls),
        input: { enabled: true, submit: 'submit-btn', cancel: 'cancel-btn' },
    });
    await runDslWithRunner(program, {
        workspaceName: 'ws-dsl-cf',
        deps: createDeps(falseCalls),
        input: { enabled: false, submit: 'submit-btn', cancel: 'cancel-btn' },
    });

    assert.deepEqual(trueCalls[0].args, { nodeId: 'submit-btn' });
    assert.deepEqual(falseCalls[0].args, { nodeId: 'cancel-btn' });
});

test('runDsl promotes a variable assigned by both branches', async () => {
    const trueCalls: StubCall[] = [];
    const falseCalls: StubCall[] = [];
    const program = normalizeDsl({
        body: [
            {
                kind: 'if',
                condition: { kind: 'ref', ref: 'input.enabled' },
                then: [{ kind: 'let', name: 'selected', expr: { kind: 'ref', ref: 'input.primary' } }],
                else: [{ kind: 'let', name: 'selected', expr: { kind: 'ref', ref: 'input.fallback' } }],
            },
            { kind: 'act', action: 'click', target: { kind: 'ref', ref: 'selected' } },
        ],
    });

    const trueResult = await runDslWithRunner(program, {
        workspaceName: 'ws-dsl-cf',
        deps: createDeps(trueCalls),
        input: { enabled: true, primary: 'primary-btn', fallback: 'fallback-btn' },
    });
    const falseResult = await runDslWithRunner(program, {
        workspaceName: 'ws-dsl-cf',
        deps: createDeps(falseCalls),
        input: { enabled: false, primary: 'primary-btn', fallback: 'fallback-btn' },
    });

    assert.deepEqual(trueCalls[0].args, { nodeId: 'primary-btn' });
    assert.deepEqual(falseCalls[0].args, { nodeId: 'fallback-btn' });
    assert.equal(trueResult.scope.vars.selected, 'primary-btn');
    assert.equal(falseResult.scope.vars.selected, 'fallback-btn');
});

test('runDsl promotes a checkpoint result bound by both branches', async () => {
    const calls: StubCall[] = [];
    const program = normalizeDsl(parseDsl(`
if input.enabled:
  let selected = use checkpoint "primary" with {
    target: input.primary
  }
else:
  let selected = use checkpoint "fallback" with {
    target: input.fallback
  }
click selected.target
    `));
    const checkpointProvider = {
        getCheckpoint: (id: string) => ({
            id,
            kind: 'procedure' as const,
            body: {language: 'dsl' as const, source: 'body.dsl' as const},
        }),
        getCheckpointResolves: () => ({}),
        getCheckpointBody: () => ({
            source: 'output target = input.target',
            stepResolves: {},
        }),
    };

    const result = await runDslWithRunner(program, {
        workspaceName: 'ws-dsl-cf',
        deps: createDeps(calls),
        input: {enabled: true, primary: 'primary-btn', fallback: 'fallback-btn'},
        checkpointProvider,
    });

    assert.deepEqual(calls.at(-1), {name: 'browser.click', args: {nodeId: 'primary-btn'}});
    assert.deepEqual(result.scope.vars.selected, {target: 'primary-btn'});
});

test('runDsl can branch on query results and handle nested for/if', async () => {
    const calls: StubCall[] = [];
    const program = normalizeDsl({
        body: [
            {
                kind: 'let',
                name: 'buyer',
                expr: {
                    kind: 'query',
                    op: 'entity.target',
                    businessTag: 'order.form',
                    payload: { kind: 'form.field', fieldKey: 'buyer' },
                },
            },
            {
                kind: 'let',
                name: 'enabled',
                expr: {
                    kind: 'query',
                    op: 'entity',
                    businessTag: 'order.form',
                    payload: 'form.fields',
                },
            },
            {
                kind: 'for',
                item: 'user',
                iterable: { kind: 'ref', ref: 'input.users' },
                body: [
                    {
                        kind: 'if',
                        condition: { kind: 'ref', ref: 'user.enabled' },
                        then: [
                            {
                                kind: 'if',
                                condition: { kind: 'ref', ref: 'enabled' },
                                then: [
                                    {
                                        kind: 'act',
                                        action: 'fill',
                                        target: { kind: 'ref', ref: 'buyer' },
                                        value: { kind: 'ref', ref: 'user.name' },
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    });

    await runDslWithRunner(program, {
        workspaceName: 'ws-dsl-cf',
        deps: createDeps(calls),
        input: {
            users: [
                { name: 'alice', enabled: true },
                { name: 'bob', enabled: false },
                { name: 'cara', enabled: true },
            ],
        },
    });

    assert.deepEqual(
        calls.filter((item) => item.name === 'browser.fill').map((item) => item.args.value),
        ['alice', 'cara'],
    );
});
