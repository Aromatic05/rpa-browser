import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSelectOption} from '@rpa/authoring/capture';
import type {NormalizeContext} from '@rpa/authoring/capture';
import {createTestRecordingState} from '../../helpers/recording_state';
import type {RecorderEvent} from '@rpa/authoring/capture';

const triggerEvent: RecorderEvent = {
    tabName: 'tab-1',
    ts: 1,
    type: 'click',
    selector: '#status-trigger',
    a11yHint: {role: 'combobox', name: 'Status'},
};

const optionEvent: RecorderEvent = {
    tabName: 'tab-1',
    ts: 2,
    type: 'click',
    selector: '#open-option',
    a11yHint: {role: 'option', name: 'Open', text: 'Open'},
};

test('one recorder event resolves its canonical snapshot at most once', async () => {
    const state = createTestRecordingState();
    state.pendingChoiceEvents.set('recording-1', new Map([[
        'pending-select',
        {
            kind: 'custom_select',
            source: 'bound_trigger',
            sessionKey: 'pending-select',
            controlRootNodeId: 'control:status',
            controlRef: 'control:status',
            workspaceName: 'ws-1',
            tabName: 'tab-1',
            selector: '#status-trigger',
            triggerEvent,
            recordSeq: 1,
            ts: 1,
        },
    ]]));
    let snapshotResolutionCount = 0;
    const resolveSnapshot = async () => {
        snapshotResolutionCount += 1;
        return undefined;
    };
        const context: NormalizeContext = {
            state,
            recordingToken: 'recording-1',
            workspaceName: 'ws-1',
            tabName: 'tab-1',
            recordSeq: 2,
            createStep: ((name, args, ts, metaExtra, resolve) => ({
                id: `step-${ts}`,
                name,
                args,
                resolve,
                meta: {source: 'record', ts, ...metaExtra},
            })) as NormalizeContext['createStep'],
            buildResolveFromEvent: () => undefined,
            resolveSnapshot,
        };
        const result = await normalizeSelectOption(context, optionEvent);
        assert.equal(result.status, 'handled');
        assert.equal(snapshotResolutionCount, 1);
});

test('a delayed custom-select trigger keeps its own causal sequence when released by a later click', async () => {
    const state = createTestRecordingState();
    state.pendingChoiceEvents.set('recording-1', new Map([[
        'pending-select',
        {
            kind: 'custom_select',
            source: 'bound_trigger',
            sessionKey: 'pending-select',
            controlRootNodeId: 'control:status',
            controlRef: 'control:status',
            workspaceName: 'ws-1',
            tabName: 'tab-1',
            selector: '#status-trigger',
            triggerEvent,
            ts: 1,
            recordSeq: 1,
        },
    ]]));
    const context = {
        state,
        recordingToken: 'recording-1',
        workspaceName: 'ws-1',
        tabName: 'tab-1',
        recordSeq: 3,
        createStep: ((name, args, ts, metaExtra, resolve) => ({
            id: `step-${ts}`,
            name,
            args,
            resolve,
            meta: {source: 'record', ts, ...metaExtra},
        })) as NormalizeContext['createStep'],
        buildResolveFromEvent: () => undefined,
        resolveSnapshot: async () => undefined,
    } satisfies NormalizeContext;
    const outsideClick: RecorderEvent = {
        tabName: 'tab-1',
        ts: 3,
        type: 'click',
        selector: '#submit',
        a11yHint: {role: 'button', name: 'Submit'},
    };

    const result = await normalizeSelectOption(context, outsideClick);
    assert.equal(result.status, 'handled');
    if (result.status !== 'handled') {return;}
    assert.equal(result.step.name, 'browser.click');
    assert.equal(result.step.meta?.recordSeq, 1, 'the released trigger must not borrow the later click sequence');
    assert.equal(result.continueCurrentEvent, true);
});
