import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestProcedureMappings} from '@rpa/authoring/checkpoint';
import type {StepUnion} from '@rpa/script/steps';

const option: Parameters<typeof suggestProcedureMappings>[2] = {
    profileName: 'page-localhost',
    businessTag: 'form.main',
    entityKind: 'form',
    label: 'Order form',
    fields: [{fieldKey: 'customer', label: 'Customer name', targetKind: 'form.field'}],
    actions: [{actionIntent: 'submit', label: 'Submit order', targetKind: 'form.action'}],
    rowActions: [],
    outputs: [{kind: 'none', label: 'None'}],
};

const click = (id: string, selector: string): StepUnion => ({
    id,
    name: 'browser.click',
    args: {selector},
}) as StepUnion;

const fill = (id: string, selector: string): StepUnion => ({
    id,
    name: 'browser.fill',
    args: {selector, value: 'A5-order'},
}) as StepUnion;

test('canonical procedure mapping proposals require exact compatible semantic evidence', () => {
    const steps = [
        click('focus-customer', '#customer'),
        fill('fill-customer', '#customer'),
        click('submit', '#submit'),
        click('foreign-submit', '#submit'),
    ];
    const enrichments = {
        'focus-customer': {
            version: 1,
            eventType: 'click',
            semanticHints: {
                profileName: 'page-localhost',
                businessTag: 'form.main',
                fieldKey: 'customer',
            },
        },
        'fill-customer': {
            version: 1,
            eventType: 'input',
            semanticHints: {
                profileName: 'page-localhost',
                businessTag: 'form.main',
                fieldKey: 'customer',
            },
        },
        submit: {
            version: 1,
            eventType: 'click',
            semanticHints: {
                profileName: 'page-localhost',
                businessTag: 'form.main',
                actionIntent: 'submit',
            },
        },
        'foreign-submit': {
            version: 1,
            eventType: 'click',
            semanticHints: {
                profileName: 'other-page',
                businessTag: 'form.main',
                actionIntent: 'submit',
            },
        },
    } as Parameters<typeof suggestProcedureMappings>[1];

    assert.deepEqual(suggestProcedureMappings(steps, enrichments, option), [
        {stepId: 'fill-customer', kind: 'input', fieldKey: 'customer'},
        {stepId: 'submit', kind: 'action', actionIntent: 'submit'},
    ]);
});
