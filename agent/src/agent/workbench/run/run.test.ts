import assert from 'node:assert/strict';
import test from 'node:test';
import {createAutomationRunCoordinator} from './service';
import {createDslRunDebugPort} from './projection';
import type {DslExecutionFrameSnapshot, DslStatementLocation} from '../../../automation/dsl/debug/contracts';

const location = (path: string, callStack: readonly string[] = []): DslStatementLocation => ({
    programId: callStack.length ? 'checkpoint:fulfil' : 'main',
    path,
    kind: 'act',
    loops: [],
    callStack,
});

const forFrame = (path: string, iteration: number, items: readonly unknown[], loops: readonly {path: string; iteration: number}[] = []): Extract<DslExecutionFrameSnapshot, {kind: 'for'}> => ({
    kind: 'for',
    statementPath: path,
    parentBlockPath: 'body',
    statementIndex: 0,
    parentScope: {input: {}, vars: {}, output: {}},
    item: 'order',
    items,
    iteration,
    loops,
});

const start = {id: 'orders', name: 'Orders', revision: 'sha256:source-v1'};

test('projects nested loop frames, current node and truthful cardinality', () => {
    const coordinator = createAutomationRunCoordinator({now: () => 100});
    coordinator.append({runId: 'run-1', kind: 'run_started', occurredAt: 100, automation: start, input: {region: 'apac'}, provenance: {
        closureId: 'closure-1',
        dependencies: [{kind: 'procedure', id: 'fulfil', revision: 'sha256:p1'}, {kind: 'page_knowledge', id: 'orders-page', revision: 'sha256:pk1'}],
    }});
    const frames: DslExecutionFrameSnapshot[] = [
        forFrame('body.0', 16, Array.from({length: 43}, (_, index) => index)),
        forFrame('body.0.body.1', 2, ['a', 'b', 'c'], [{path: 'body.0', iteration: 16}]),
    ];
    const run = coordinator.append({runId: 'run-1', kind: 'statement_started', occurredAt: 101, location: {...location('body.0.body.1.body.0', ['fulfil']), callStack: ['fulfil']}, frames});
    assert.equal(run.location?.path, 'body.0.body.1.body.0');
    assert.deepEqual(run.callStack, ['fulfil']);
    assert.deepEqual(run.loops, [
        {path: 'body.0', item: 'order', iteration: 16, total: 43},
        {path: 'body.0.body.1', item: 'order', iteration: 2, total: 3},
    ]);
    assert.deepEqual(run.progress, {completed: 3, total: 3});
    assert.equal(run.provenance.dependencies[0].revision, 'sha256:p1');
});

test('projection emits sanitized semantic actions and HITL/recovery state', async () => {
    const coordinator = createAutomationRunCoordinator();
    coordinator.append({runId: 'run-2', kind: 'run_started', occurredAt: 1, automation: start, input: {}});
    const port = createDslRunDebugPort({runId: 'run-2', emit: (event) => coordinator.append(event), semanticAction: () => ({verb: 'submit order', entity: {id: 'order:A19382', businessTag: 'Order', label: 'Order A19382'}})});
    const loc = location('body.0');
    await port.beforeEffect?.({location: loc, scope: {input: {}, vars: {}, output: {}}, effect: {
        stepId: 'effect-1', stepName: 'browser.click', args: {selector: '#secret'}, semantics: {reversibility: 'reversible', source: {kind: 'entity_rules', profileName: 'orders', entityKey: 'order', memberKind: 'action', member: 'submit'}},
    }});
    const after = coordinator.read('run-2');
    assert.ok(after);
    assert.ok(after.action);
    assert.equal(after.action.verb, 'submit order');
    assert.equal(after.entity?.businessTag, 'Order');
    assert.equal('args' in after.action, false);
    coordinator.append({runId: 'run-2', kind: 'interaction_requested', occurredAt: 2, interaction: {interactionId: 'i1', kind: 'approval', summary: 'Approve submit', risk: 'irreversible'}});
    assert.equal(coordinator.read('run-2')?.status, 'waiting_for_user');
    coordinator.append({runId: 'run-2', kind: 'interaction_resolved', occurredAt: 3, interactionId: 'i1', status: 'approved'});
    coordinator.append({runId: 'run-2', kind: 'recovery_started', occurredAt: 4, checkpointId: 'recover-login', name: 'Login recovery'});
    assert.equal(coordinator.read('run-2')?.recovery.attempts, 1);
    coordinator.append({runId: 'run-2', kind: 'recovery_finished', occurredAt: 5, outcome: 'recovered'});
    assert.equal(coordinator.read('run-2')?.recovery.lastOutcome, 'recovered');
});

test('terminal state and revision pinning are enforced', () => {
    const coordinator = createAutomationRunCoordinator();
    coordinator.append({runId: 'run-3', kind: 'run_started', occurredAt: 1, automation: start, input: {}});
    coordinator.append({runId: 'run-3', kind: 'run_completed', occurredAt: 2, output: {count: 43}});
    assert.equal(coordinator.read('run-3')?.status, 'completed');
    assert.throws(() => coordinator.append({runId: 'run-3', kind: 'run_resumed', occurredAt: 3}), /terminal/);
    const pinned = createAutomationRunCoordinator();
    pinned.append({runId: 'run-4', kind: 'run_started', occurredAt: 1, automation: start, input: {}});
    assert.throws(() => pinned.append({runId: 'run-4', kind: 'statement_finished', occurredAt: 2, automationRevision: 'sha256:source-v2', location: location('body.0')}), /pinned to revision/);
});

test('coordinator reports unsupported controls instead of pretending', async () => {
    const coordinator = createAutomationRunCoordinator();
    await coordinator.start({runId: 'run-5', automation: start});
    const result = await coordinator.pause('run-5');
    assert.equal(result.ok, false);
    assert.equal(result.run?.status, 'running');
});

test('supported controls reflect the live execution state', async () => {
    const calls: string[] = [];
    const coordinator = createAutomationRunCoordinator({execution: {
        pause: () => {calls.push('pause');},
        resume: () => {calls.push('resume');},
        stop: () => {calls.push('stop');},
    }});
    await coordinator.start({runId: 'run-6', automation: start});
    assert.equal(coordinator.read('run-6')?.controls.pause.supported, true);
    assert.equal(coordinator.read('run-6')?.controls.resume.supported, false);
    await coordinator.stop('run-6');
    assert.deepEqual(calls, ['stop']);
    assert.equal(coordinator.read('run-6')?.controls.stop.supported, false);
});
