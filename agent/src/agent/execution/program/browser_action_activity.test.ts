import assert from 'node:assert/strict';
import test from 'node:test';
import type {DslAfterEffectEvent, DslBeforeEffectEvent} from '../../../automation/dsl/debug/contracts';
import type {AgentRunActivityEvent} from '../types';
import {createAgentBrowserActionObserver, projectBrowserEffectPresentation} from './browser_action_activity';

const beforeEvent = (): DslBeforeEffectEvent => ({
    location: {
        programId: 'invoice',
        path: 'body.2',
        kind: 'act',
        loops: [],
        callStack: [],
        source: {line: 7, column: 1, endLine: 7, endColumn: 20},
    },
    scope: {input: {}, vars: {}, output: {}},
    effect: {
        stepId: 'step-submit',
        stepName: 'browser.click',
        args: {selector: '#must-never-leak'},
        semantics: {
            reversibility: 'irreversible',
            source: {
                kind: 'entity_rules',
                profileName: 'checkout',
                entityKey: 'OrderForm',
                memberKind: 'action',
                member: 'submit_order',
            },
        },
        logicalTarget: {
            kind: 'query',
            query: {
                op: 'entity.target',
                businessTag: 'order.form',
                target: {kind: 'form.action', actionIntent: 'submit_order'},
            },
        },
    },
});

test('projects Entity Rules effect semantics without leaking raw args', async () => {
    const events: AgentRunActivityEvent[] = [];
    const observer = createAgentBrowserActionObserver((event) => {events.push(event);});
    const before = beforeEvent();
    await observer.beforeEffect?.(before);
    const after: DslAfterEffectEvent = {
        location: before.location,
        effect: before.effect,
        outcome: {status: 'succeeded'},
    };
    await observer.afterEffect?.(after);

    assert.equal(events.length, 2);
    const started = events[0];
    assert.equal(started.kind, 'browser_action');
    assert.deepEqual(started.action, {
        presentationActionId: 'step-submit',
        verb: 'submit order',
        entity: 'Order Form',
        entityBinding: {
            label: 'Order Form',
            profileName: 'checkout',
            entityKey: 'OrderForm',
            businessTag: 'order.form',
        },
        effectSemantics: 'irreversible',
        state: 'started',
        sourceLocation: {source: 'invoice', line: 7},
    });
    assert.equal(JSON.stringify(started).includes('#must-never-leak'), false);
    assert.equal(JSON.stringify(started.action.entityBinding).includes('form.action'), false);
    assert.equal(JSON.stringify(started.action.entityBinding).includes('submit_order'), false);

    const finished = events[1];
    assert.equal(finished.kind, 'browser_action');
    assert.equal(finished.action.state, 'finished');
    assert.equal(finished.action.status, 'succeeded');
});

test('falls back to a safe physical verb and neutral mutation label', async () => {
    const events: AgentRunActivityEvent[] = [];
    const observer = createAgentBrowserActionObserver((event) => {events.push(event);});
    const known = beforeEvent();
    await observer.beforeEffect?.({
        ...known,
        effect: {...known.effect, stepId: 'fill', stepName: 'browser.fill', semantics: {reversibility: 'reversible'}},
    });
    await observer.beforeEffect?.({
        ...known,
        effect: {...known.effect, stepId: 'custom', stepName: 'browser.checkpoint', semantics: {reversibility: 'unknown'}},
    });
    assert.equal(events[0]?.kind === 'browser_action' ? events[0].action.verb : '', 'fill');
    assert.equal(events[1]?.kind === 'browser_action' ? events[1].action.verb : '', 'update');
});

test('projects the Entity root binding without exposing the member target or physical args', () => {
    const base = beforeEvent().effect;
    const presentation = projectBrowserEffectPresentation({
        ...base,
        semantics: {
            ...base.semantics,
            source: base.semantics.source ? {...base.semantics.source, entityLabel: 'Order form'} : undefined,
        },
        logicalTarget: {
            kind: 'query',
            query: {
                op: 'entity.target',
                businessTag: 'order.form',
                target: {kind: 'form.action', actionIntent: 'submit'},
            },
        },
    });
    assert.equal(presentation.verb, 'submit order');
    assert.deepEqual(presentation.entityBinding, {
        label: 'Order form',
        profileName: 'checkout',
        entityKey: 'OrderForm',
        businessTag: 'order.form',
    });
    assert.equal(JSON.stringify(presentation.entityBinding).includes('form.action'), false);
    assert.equal(JSON.stringify(presentation.entityBinding).includes('submit'), false);
    assert.equal(JSON.stringify(presentation).includes('#must-never-leak'), false);
});
