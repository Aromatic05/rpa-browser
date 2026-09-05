import assert from 'node:assert/strict';
import test from 'node:test';
import {createActionReducer, applyIntent} from './reducer';
import {createEntityRef, sanitizeLabel, hashOpaqueId} from './entity';
import {presentValue} from './value';
import {resolveVerb, NEUTRAL_MUTATION_LABEL} from './verb';
import {prominenceOf, riskRank, requiresApproval, toChatBrowserAction, toRunAction, describeAction} from './helpers';
import type {SemanticActionIntent} from './contracts';

const effect = (overrides: Partial<SemanticActionIntent> = {}): SemanticActionIntent => ({
    presentationActionId: 'act-order-submit',
    classification: 'effect',
    status: 'started',
    ...overrides,
});

test('silent observations: read/probe activity yields no product action', () => {
    const reducer = createActionReducer({now: () => 100});
    const observed = reducer.apply({
        presentationActionId: 'observe-1',
        classification: 'read',
        status: 'started',
        toolName: 'browser.snapshot',
    });
    assert.equal(observed, null);
    assert.deepEqual(reducer.blocks(), []);
});

test('business semantics precedence over physical and never leaks raw tool name', () => {
    const business = resolveVerb({businessVerb: 'submit order', businessLabel: 'Order A19382', toolName: 'browser.click'});
    assert.equal(business.verb, 'submit order');
    assert.equal(business.label, 'Order A19382');
    assert.equal(business.confidence, 'business');

    const physical = resolveVerb({toolName: 'browser.fill'});
    assert.equal(physical.verb, 'fill');
    assert.equal(physical.confidence, 'physical');

    const runtimeVerb = resolveVerb({verb: 'open'});
    assert.equal(runtimeVerb.verb, 'open');

    const neutral = resolveVerb({toolName: 'custom.tool_234'});
    assert.equal(neutral.verb, NEUTRAL_MUTATION_LABEL);
    assert.equal(neutral.confidence, 'neutral');
    assert.ok(!neutral.verb.includes('tool_234'));
});

test('retry/coalescing: every physical attempt stays ONE action block', () => {
    const reducer = createActionReducer({now: () => 1});
    const started = reducer.apply(effect({status: 'started', toolName: 'browser.click', attempt: 1}));
    const retrying = reducer.apply(effect({status: 'retrying', toolName: 'browser.click', attempt: 2, error: {code: 'STALE', message: 'target moved'}}));
    const failed = reducer.apply(effect({status: 'failed', toolName: 'browser.click', attempt: 3, error: {code: 'TIMEOUT', message: 'gave up'}}));
    const succeeded = reducer.apply(effect({status: 'succeeded', toolName: 'browser.click', attempt: 4}));

    assert.ok(started && retrying && failed && succeeded);
    assert.equal(succeeded.presentationActionId, 'act-order-submit');
    assert.equal(succeeded.state, 'finished');
    assert.equal(succeeded.status, 'succeeded');
    assert.equal(succeeded.attempts, 4);
    assert.deepEqual(reducer.blocks().map((block) => block.presentationActionId), ['act-order-submit']);
    assert.equal(reducer.blocks().length, 1);
});

test('no duplicate failure rows for the same presentationActionId', () => {
    const reducer = createActionReducer({now: () => 1});
    reducer.apply(effect({status: 'started'}));
    reducer.apply(effect({status: 'failed', error: {code: 'E1', message: 'first'}}));
    reducer.apply(effect({status: 'started'}));
    reducer.apply(effect({status: 'failed', error: {code: 'E2', message: 'second'}}));
    const blocks = reducer.blocks();
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].state, 'failed');
    assert.equal(blocks[0].attempts, 4);
});

test('safe value masking: secret never renders, PII summarized, ordinary bounded', () => {
    assert.equal(presentValue('hunter2', 'secret'), undefined);
    assert.equal(presentValue('shipping-confirm', 'secret'), undefined);
    assert.equal(presentValue('john.smith@example.com', 'pii'), 'j••••m');
    assert.equal(presentValue('ab', 'pii'), '••••');
    assert.equal(presentValue('ordinary value', 'none'), 'ordinary value');
    const boundedValue = presentValue('x'.repeat(200), 'none', 64);
    assert.ok(boundedValue !== undefined);
    assert.equal(boundedValue.length <= 65, true);
    assert.equal(presentValue({selector: '#raw'}, 'none', 8), undefined);
});

test('entity sanitization: selectors, a11y ids and raw refs never enter the projection', () => {
    const sanitized = sanitizeLabel('配送地址 #addr-1 [data-testid=delivery]');
    assert.equal(sanitized, '配送地址');
    assert.equal(sanitizeLabel('#root > .list >> xpath=//div'), undefined);

    const ref = createEntityRef({label: 'Order form #password [name=pw]', kind: 'form', pageOrTab: 'tab-7', sensitivity: 'secret'});
    assert.equal(ref.label, 'Order form');
    assert.ok(!ref.label.includes('#password'));
    assert.ok(!ref.label.includes('name=pw'));
    assert.equal(ref.sensitivity, 'secret');
    assert.equal(ref.pageOrTab, 'tab-7');
    assert.equal(ref.entityId, hashOpaqueId('Order form|tab-7|'));
    assert.equal(ref.entityId.length, 8);
});

test('no raw tool/args leakage into projected actions', () => {
    const reducer = createActionReducer({now: () => 1});
    const action = reducer.apply(effect({
        toolName: 'browser.click',
        value: {selector: '#secret', payload: {a: 1}},
        businessVerb: 'submit order',
    }));
    assert.ok(action);
    assert.equal(action.verb, 'submit order');
    assert.ok(!JSON.stringify(action).includes('browser.click'));
    assert.ok(!JSON.stringify(action).includes('#secret'));
    assert.ok(!JSON.stringify(action).includes('payload'));
});

test('stable identity: entity/risk/source refine without changing the action id', () => {
    const reducer = createActionReducer({now: () => 1});
    reducer.apply(effect({status: 'started', toolName: 'browser.click'}));
    const refined = reducer.apply(effect({
        status: 'succeeded',
        businessVerb: 'submit order',
        entity: {label: '订单表单', kind: 'form'},
        risk: 'irreversible',
        source: {program: 'orders.dsl', nodeId: 'stmt-9', line: 12},
    }));
    assert.ok(refined);
    assert.equal(refined.presentationActionId, 'act-order-submit');
    assert.equal(refined.verb, 'submit order');
    assert.equal(refined.entity?.label, '订单表单');
    assert.equal(refined.risk, 'irreversible');
    assert.deepEqual(refined.source, {program: 'orders.dsl', nodeId: 'stmt-9', line: 12});
    assert.equal(reducer.blocks().length, 1);
});

test('semantic prominence/risk helpers', () => {
    assert.equal(prominenceOf('irreversible'), 'critical');
    assert.equal(prominenceOf('compensatable'), 'high');
    assert.equal(prominenceOf('reversible'), 'medium');
    assert.equal(prominenceOf('unknown'), 'low');
    assert.equal(riskRank('unknown') < riskRank('reversible'), true);
    assert.equal(riskRank('reversible') < riskRank('compensatable'), true);
    assert.equal(riskRank('compensatable') < riskRank('irreversible'), true);
    assert.equal(requiresApproval('irreversible'), true);
    assert.equal(requiresApproval('reversible'), false);
});

test('conversion helpers target the Chat and Run contracts without editing them', () => {
    const reducer = createActionReducer({now: () => 1});
    const action = reducer.apply(effect({
        status: 'succeeded',
        businessVerb: 'submit order',
        entity: {label: 'Orders', kind: 'table'},
        value: 'A19382',
        risk: 'irreversible',
        source: {program: 'orders.dsl', line: 5},
    }));
    assert.ok(action);

    const chat = toChatBrowserAction(action);
    assert.equal(chat.presentationActionId, 'act-order-submit');
    assert.equal(chat.verb, 'submit order');
    assert.equal(chat.entity, 'Orders');
    assert.equal(chat.valuePresentation, 'A19382');
    assert.equal(chat.effectSemantics, 'irreversible');
    assert.equal(chat.state, 'finished');
    assert.equal(chat.status, 'succeeded');
    assert.deepEqual(chat.sourceLocation, {source: 'orders.dsl', line: 5});

    const run = toRunAction(action, {
        programId: 'orders',
        path: 'body.0',
        kind: 'act',
        callStack: [],
    });
    assert.equal(run.id, 'act-order-submit');
    assert.equal(run.verb, 'submit order');
    assert.equal(run.state, 'succeeded');
    assert.equal(run.risk, 'irreversible');
    assert.deepEqual(run.entity, {id: action.entity?.entityId, kind: 'table', label: 'Orders'});
    assert.equal(run.location.path, 'body.0');

    assert.equal(describeAction(action), 'submit order [Orders] "A19382"');
});

test('applyIntent pure fold keeps blocks immutable and derives opaque ids', () => {
    const blocks = {};
    const first = applyIntent(blocks, effect({status: 'started'}));
    const second = applyIntent(first.blocks, effect({status: 'retrying', attempt: 2}));
    const third = applyIntent(second.blocks, effect({status: 'succeeded', attempt: 3}));
    assert.deepEqual(Object.keys(blocks), []);
    assert.notEqual(first.blocks, second.blocks);
    assert.equal(Object.keys(third.blocks).length, 1);
    assert.ok(third.action);
    assert.equal(third.action.attempts, 3);
    assert.equal(third.action.entity, undefined);
});