import assert from 'node:assert/strict';
import test from 'node:test';
import {createAutomationRunCoordinator} from './service';
import {createDslRunDebugPort} from './projection';
import type {DslExecutionFrameSnapshot, DslStatementLocation} from '@rpa/executor/debug';
import type {DslProgramEvent} from '@rpa/executor/debug';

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

test('projects compiled Program hierarchy and runtime node lifecycle without synthetic progress', () => {
    const coordinator = createAutomationRunCoordinator();
    coordinator.append({runId: 'run-program', kind: 'run_started', occurredAt: 1, automation: start, input: {}});
    const program: DslProgramEvent = {
        programId: 'main',
        source: 'let orders = input.orders\nfor order in orders {\n  output current = order\n}',
        program: {
            body: [
                {kind: 'let', name: 'orders', expr: {kind: 'ref', ref: 'input.orders'}},
                {kind: 'for', item: 'order', iterable: {kind: 'ref', ref: 'orders'}, body: [
                    {kind: 'output', name: 'current', expr: {kind: 'ref', ref: 'order'}},
                ]},
            ],
        },
        sourceMap: {
            'body.0': {line: 1, column: 1, endLine: 1, endColumn: 27},
            'body.1': {line: 2, column: 1, endLine: 4, endColumn: 2},
            'body.1.body.0': {line: 3, column: 3, endLine: 3, endColumn: 25},
        },
    };
    coordinator.append({runId: 'run-program', kind: 'program_observed', occurredAt: 2, program});
    const initial = coordinator.read('run-program');
    assert.ok(initial?.program);
    assert.deepEqual(initial.program.nodes.map((node) => [node.path, node.kind, node.parentId]), [
        ['', 'sequence', undefined],
        ['body.0', 'statement', 'main:root'],
        ['body.1', 'loop', 'main:root'],
        ['body.1.body.0', 'output', 'main:body.1'],
    ]);
    assert.equal(initial.program.nodes.every((node) => node.lifecycle === 'pending'), true);
    assert.equal(initial.progress, undefined);

    const frames = [forFrame('body.1', 1, ['first', 'second', 'third'])];
    const running = coordinator.append({runId: 'run-program', kind: 'statement_started', occurredAt: 3,
        location: {...location('body.1.body.0'), source: program.sourceMap['body.1.body.0']}, frames});
    assert.equal(running.currentNode?.id, 'main:body.1.body.0');
    assert.equal(running.currentNode.lifecycle, 'running');
    assert.deepEqual(running.progress, {completed: 2, total: 3});
    assert.equal(running.program?.nodes.find((node) => node.path === 'body.1')?.lifecycle, 'pending');

    const finished = coordinator.append({runId: 'run-program', kind: 'statement_finished', occurredAt: 4,
        location: {...location('body.1.body.0'), source: program.sourceMap['body.1.body.0']}});
    assert.equal(finished.currentNode?.lifecycle, 'completed');
    assert.equal(finished.program?.nodes.find((node) => node.path === 'body.1.body.0')?.source?.line, 3);
});

test('successful completion marks never-entered Program nodes as skipped instead of leaving fake pending work', () => {
    const coordinator = createAutomationRunCoordinator();
    coordinator.append({runId: 'run-skipped', kind: 'run_started', occurredAt: 1, automation: start, input: {}});
    const program: DslProgramEvent = {
        programId: 'main',
        source: 'if input.ok { output yes = input.ok } else { output no = input.ok }',
        program: {body: [{kind: 'if', condition: {kind: 'ref', ref: 'input.ok'}, then: [{kind: 'output', name: 'yes', expr: {kind: 'ref', ref: 'input.ok'}}], else: [{kind: 'output', name: 'no', expr: {kind: 'ref', ref: 'input.ok'}}]}]},
        sourceMap: {
            'body.0': {line: 1, column: 1, endLine: 1, endColumn: 68},
            'body.0.then.0': {line: 1, column: 15, endLine: 1, endColumn: 39},
            'body.0.else.0': {line: 1, column: 48, endLine: 1, endColumn: 67},
        },
    };
    coordinator.append({runId: 'run-skipped', kind: 'program_observed', occurredAt: 2, program});
    coordinator.append({runId: 'run-skipped', kind: 'statement_started', occurredAt: 3, location: {...location('body.0'), kind: 'if'}, frames: []});
    coordinator.append({runId: 'run-skipped', kind: 'statement_started', occurredAt: 4, location: {...location('body.0.then.0'), kind: 'output'}, frames: []});
    coordinator.append({runId: 'run-skipped', kind: 'statement_finished', occurredAt: 5, location: {...location('body.0.then.0'), kind: 'output'}});
    coordinator.append({runId: 'run-skipped', kind: 'statement_finished', occurredAt: 6, location: {...location('body.0'), kind: 'if'}});
    const completed = coordinator.append({runId: 'run-skipped', kind: 'run_completed', occurredAt: 7, output: {yes: true}});
    assert.ok(completed.program);
    assert.equal(completed.program.nodes.find((node) => node.path === 'body.0.then.0')?.lifecycle, 'completed');
    assert.equal(completed.program.nodes.find((node) => node.path === 'body.0.else.0')?.lifecycle, 'skipped');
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
    assert.equal(coordinator.read('run-2')?.controls.resume.supported, false);
    coordinator.append({runId: 'run-2', kind: 'interaction_resolved', occurredAt: 3, interactionId: 'i1', decision: {kind: 'approved', decidedBy: 'product-user'}});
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
