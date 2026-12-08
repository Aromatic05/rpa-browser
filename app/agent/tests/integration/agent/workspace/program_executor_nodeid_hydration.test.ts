import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceProgramExecutor} from '@rpa/service/binding';
import type {WorldView} from '@rpa/harness/observation';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import type {StepUnion} from '@rpa/script/steps';
import {buildControlSnapshot} from '@rpa/snapshot/control';
import {buildFormSnapshot} from '@rpa/snapshot/form';
import {buildLocatorIndex} from '@rpa/snapshot/locator';
import {buildPageObservation, type RawCapturedNode, type RawPageCapture} from '@rpa/snapshot/model';
import {buildRelationIndex} from '@rpa/snapshot/relation';
import {buildTableSnapshot} from '@rpa/snapshot/table';
import {PageSnapshotSessionStore, type PageSnapshotCapture} from '@rpa/executor/session';
import {completeRunStepsDeps} from '../../../helpers/run_steps_workspace';

type StubCall = {
    name: string;
    args: Record<string, unknown>;
};

const active = () => ({hiddenByStyle: false, inert: false, selfHasBox: true, rendered: true});
const zeroBox = () => ({hiddenByStyle: false, inert: false, selfHasBox: false, rendered: true});

const rawNode = (
    captureId: string,
    tag: string,
    parentCaptureId: string | undefined,
    childCaptureIds: string[],
    attributes: Record<string, string> = {},
    ownText?: string,
    geometry?: {x: number; y: number; width: number; height: number},
    activity = active(),
): RawCapturedNode => ({
    captureId,
    scopeId: 'main',
    parentCaptureId,
    childCaptureIds,
    tag,
    attributes,
    ownText,
    ...(geometry ? {geometry} : {}),
    activity,
});

const buildFormFixture = (revision: {pageEpoch: string; captureRevision: number}): {
    capture: PageSnapshotCapture;
    ids: Record<string, string>;
} => {
    const completeness = {dom: 'complete', a11y: 'complete', runtime: 'complete', geometry: 'complete'} as const;
    const raw: RawPageCapture = {
        identity: {...revision},
        metadata: {schemaVersion: 1, source: 'fixed-fixture', capturedAt: '2026-07-29T00:00:00.000Z'},
        completeness,
        scopes: [{id: 'main', kind: 'document', rootCaptureId: 'html', status: 'captured', completeness}],
        nodes: [
            rawNode('html', 'html', undefined, ['body']),
            rawNode('body', 'body', 'html', ['form']),
            rawNode('form', 'form', 'body', ['name-input', 'zone-wrap', 'country-select', 'switch-wrap', 'submit-btn']),
            rawNode('name-input', 'input', 'form', [], {id: 'activity-name', type: 'text'}, undefined, {x: 10, y: 10, width: 200, height: 32}),
            rawNode('zone-wrap', 'div', 'form', ['zone-combobox'], {id: 'zone-select-wrap', class: 'el-select'}, undefined, {x: 10, y: 50, width: 200, height: 32}),
            rawNode(
                'zone-combobox',
                'input',
                'zone-wrap',
                [],
                {id: 'zone-combobox', role: 'combobox', 'aria-label': 'Activity zone', 'aria-expanded': 'false', readonly: ''},
                undefined,
                {x: 10, y: 50, width: 200, height: 32},
            ),
            rawNode('country-select', 'select', 'form', ['country-opt-1'], {id: 'country-select'}, undefined, {x: 10, y: 90, width: 200, height: 32}),
            rawNode('country-opt-1', 'option', 'country-select', [], {value: 'us'}, 'United States'),
            rawNode(
                'switch-wrap',
                'div',
                'form',
                ['switch-input', 'switch-core'],
                {id: 'delivery-switch', class: 'el-switch', role: 'switch', 'aria-checked': 'false'},
                undefined,
                {x: 10, y: 130, width: 40, height: 20},
            ),
            rawNode(
                'switch-input',
                'input',
                'switch-wrap',
                [],
                {id: 'delivery-switch-input', class: 'el-switch__input', type: 'checkbox', role: 'switch', 'aria-label': 'Instant delivery'},
                undefined,
                {x: 10, y: 130, width: 0, height: 0},
                zeroBox(),
            ),
            rawNode('switch-core', 'span', 'switch-wrap', [], {class: 'el-switch__core'}, undefined, {x: 10, y: 130, width: 40, height: 20}),
            rawNode('submit-btn', 'button', 'form', [], {id: 'submit-btn'}, 'Create', {x: 10, y: 170, width: 100, height: 32}),
        ],
        accessibility: [],
        runtimeState: {},
        diagnostics: [],
    };
    const observation = buildPageObservation(raw);
    const relations = buildRelationIndex(observation);
    const locators = buildLocatorIndex(observation);
    const control = buildControlSnapshot({observation, relations, locators});
    return {
        capture: {
            control,
            form: buildFormSnapshot({observation, relations, locators, controls: control.controls}),
            table: buildTableSnapshot({observation, relations, locators, controls: control.controls}),
        },
        ids: observation.captureIdToNodeId,
    };
};

const createHydrationHarness = async (options: {
    bumpRevisionOnMutation?: boolean;
} = {}) => {
    const calls: StubCall[] = [];
    const page = {url: () => '/form', isClosed: () => false};
    let currentRevision = 1;
    const initialFixture = buildFormFixture({pageEpoch: 'epoch-form', captureRevision: currentRevision});
    const sessionStore = new PageSnapshotSessionStore<object>();
    const initialEntry = await sessionStore.ensureFresh({
        pageKey: page,
        pageUrl: '/form',
        capture: async () => initialFixture.capture,
    });

    const buildWorldView = async (revisionNumber: number): Promise<WorldView> => {
        const fixture = buildFormFixture({pageEpoch: 'epoch-form', captureRevision: revisionNumber});
        const store = new PageSnapshotSessionStore<object>();
        const entry = await store.ensureFresh({
            pageKey: {},
            pageUrl: '/form',
            capture: async () => fixture.capture,
        });
        return Object.freeze({
            workspaceName: 'ws-hydrate',
            tabName: 'main',
            pageUrl: entry.pageUrl,
            revision: Object.freeze({pageEpoch: 'epoch-form', captureRevision: revisionNumber}),
            entry,
        });
    };

    const recordAndBump = (step: StepUnion, data: Record<string, unknown>) => {
        calls.push({name: step.name, args: structuredClone(step.args) as Record<string, unknown>});
        if (options.bumpRevisionOnMutation) {
            currentRevision += 1;
        }
        return {stepId: step.id, ok: true, data};
    };

    const pluginHost = {
        getExecutors: () => ({
            'browser.fill': async (step: StepUnion) => recordAndBump(step, {filled: true}),
            'browser.select_option': async (step: StepUnion) => recordAndBump(step, {selected: true}),
            'browser.click': async (step: StepUnion) => recordAndBump(step, {clicked: true}),
        }) as unknown as RunStepsDeps['pluginHost']['getExecutors'],
    };

    const deps = completeRunStepsDeps({pluginHost, pageSession: sessionStore as never} as never, {
        workspaceName: 'ws-hydrate',
        tabName: 'tab-1',
        page,
    });
    const emptyProvider = {
        getCheckpoint: () => null,
        getCheckpointResolves: () => null,
        getCheckpointBody: () => null,
        listCheckpoints: () => [],
    };
    deps.workspace = () => ({
        name: 'ws-hydrate',
        workflow: {name: 'ws-hydrate'},
        checkpoint: {getProvider: () => emptyProvider},
        entityRules: {getProvider: () => null},
        tabs: {
            getActiveTab: () => ({runtimeTabId: 'tab-1', page}),
            listTabs: () => [{runtimeTabId: 'tab-1', page}],
        },
        browserSession: {pageRegistry: {}},
    }) as unknown as ReturnType<RunStepsDeps['workspace']>;

    const executor = createWorkspaceProgramExecutor({
        workspaceName: 'ws-hydrate',
        deps,
        runWorkspaceExecution: async (_actionType, run) => await run(),
        barrierOn: [],
        worldViewSource: {
            pin: async () => await buildWorldView(currentRevision),
        },
    });

    return {
        executor,
        calls,
        ids: initialFixture.ids,
        initialEntry,
    };
};

test('program_executor implicitly hydrates bare obs nodeIds for custom_select, native_select, and hidden 0x0 wrapper without mutating caller input', async () => {
    const {executor, calls, ids} = await createHydrationHarness();
    const rawInput = {
        nameField: ids['name-input'],
        zoneField: ids['zone-combobox'],
        countryField: ids['country-select'],
        deliverySwitch: ids['switch-input'],
        wrappedSwitchObj: {nodeId: ids['switch-input']},
        submitBtn: ids['submit-btn'],
        nameValue: 'Spring Launch',
        zoneValue: 'Zone two',
        countryValue: 'United States',
    };
    const inputBefore = structuredClone(rawInput);

    const start = await executor({
        source: [
            'fill input.nameField with input.nameValue',
            'select input.zoneField with input.zoneValue',
            'select input.countryField with input.countryValue',
            'click input.deliverySwitch',
            'click input.wrappedSwitchObj',
            'click input.submitBtn',
        ].join('\n'),
        input: rawInput,
    });

    assert.equal(start.summary.status, 'completed', JSON.stringify(start.summary.error ?? null));
    assert.deepEqual(rawInput, inputBefore, 'caller program.input must not be mutated');
    assert.deepEqual(calls, [
        {name: 'browser.fill', args: {nodeId: ids['name-input'], value: 'Spring Launch'}},
        {name: 'browser.select_option', args: {nodeId: ids['zone-combobox'], kind: 'custom_select', values: ['Zone two']}},
        {name: 'browser.select_option', args: {nodeId: ids['country-select'], kind: 'native_select', values: ['United States']}},
        {name: 'browser.click', args: {nodeId: ids['switch-wrap']}},
        {name: 'browser.click', args: {nodeId: ids['switch-wrap']}},
        {name: 'browser.click', args: {nodeId: ids['submit-btn']}},
    ]);
});

test('program_executor does NOT inject meta onto bare nodeId targets so multi-step programs succeed across captureRevision bumps', async () => {
    const {executor, calls, ids} = await createHydrationHarness({bumpRevisionOnMutation: true});

    const start = await executor({
        source: [
            'fill input.nameField with input.nameValue',
            'select input.zoneField with input.zoneValue',
            'click input.deliverySwitch',
            'click input.submitBtn',
        ].join('\n'),
        input: {
            nameField: ids['name-input'],
            zoneField: ids['zone-combobox'],
            deliverySwitch: {nodeId: ids['switch-input']},
            submitBtn: ids['submit-btn'],
            nameValue: 'Multi-step',
            zoneValue: 'Zone two',
        },
    });

    assert.equal(
        start.summary.status,
        'completed',
        `bare nodeId multi-step program must not drift with ERR_AGENT_WORLD_CONFLICT: ${JSON.stringify(start.summary.error ?? null)}`,
    );
    assert.equal(calls.length, 4);
    assert.deepEqual(calls[1], {
        name: 'browser.select_option',
        args: {nodeId: ids['zone-combobox'], kind: 'custom_select', values: ['Zone two']},
    });
    assert.deepEqual(calls[2], {
        name: 'browser.click',
        args: {nodeId: ids['switch-wrap']},
    });
});

test('program_executor hydrates missing controlKind on explicit TargetEnvelope while preserving meta and resolve untouched', async () => {
    const {executor, calls, ids} = await createHydrationHarness();

    const start = await executor({
        source: 'select input.zoneEnvelope with input.zoneValue',
        input: {
            zoneEnvelope: {
                nodeId: ids['zone-combobox'],
                resolve: {hint: {target: {nodeId: ids['zone-combobox']}}},
                meta: {pageEpoch: 'epoch-form', captureRevision: 1},
            },
            zoneValue: 'Zone two',
        },
    });

    assert.equal(start.summary.status, 'completed', JSON.stringify(start.summary.error ?? null));
    assert.deepEqual(calls, [
        {name: 'browser.select_option', args: {nodeId: ids['zone-combobox'], kind: 'custom_select', values: ['Zone two']}},
    ]);
});
