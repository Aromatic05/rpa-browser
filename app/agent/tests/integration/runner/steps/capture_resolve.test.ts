import test from 'node:test';
import assert from 'node:assert/strict';
import {buildControlSnapshot} from '@rpa/snapshot/control';
import {buildFormSnapshot} from '@rpa/snapshot/form';
import {buildLocatorIndex} from '@rpa/snapshot/locator';
import {buildPageObservation, type RawCapturedNode, type RawPageCapture} from '@rpa/snapshot/model';
import {buildRelationIndex} from '@rpa/snapshot/relation';
import {buildTableSnapshot} from '@rpa/snapshot/table';
import {type SemanticBusinessBinding, type SemanticBindings} from '@rpa/script/binding';
import {type PageSnapshotCapture} from '@rpa/executor/session';
import {executeBrowserCaptureResolve} from '@rpa/runner/steps';
import type {Step} from '@rpa/script/steps';
import {completeRunStepsDeps} from '../../../helpers/run_steps_workspace';

const active = () => ({hiddenByStyle: false, inert: false, selfHasBox: true, rendered: true});

const node = (
    captureId: string,
    tag: string,
    parentCaptureId: string | undefined,
    childCaptureIds: string[],
    attributes: Record<string, string> = {},
    ownText?: string,
): RawCapturedNode => ({
    captureId,
    scopeId: 'main',
    parentCaptureId,
    childCaptureIds,
    tag,
    attributes,
    ownText,
    activity: active(),
});

const createCapture = (count = 1, repeatedText = 'Orders'): {
    capture: PageSnapshotCapture;
    nodeIds: string[];
} => {
    const completeness = {dom: 'complete', a11y: 'complete', runtime: 'complete', geometry: 'complete'} as const;
    const buttonIds = Array.from({length: count}, (_, index) => `button-${index + 1}`);
    const raw: RawPageCapture = {
        identity: {pageEpoch: 'capture-resolve', captureRevision: 1},
        metadata: {schemaVersion: 1, source: 'fixed-fixture', capturedAt: '2026-07-29T00:00:00.000Z'},
        completeness,
        scopes: [{id: 'main', kind: 'document', rootCaptureId: 'html', status: 'captured', completeness}],
        nodes: [
            node('html', 'html', undefined, ['body']),
            node('body', 'body', 'html', buttonIds),
            ...buttonIds.map((captureId, index) => node(
                captureId,
                'button',
                'body',
                [],
                {id: `target-${index + 1}`},
                repeatedText,
            )),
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
        nodeIds: buttonIds.map((captureId) => observation.captureIdToNodeId[captureId]),
    };
};

const createDeps = async (count = 1, repeatedText = 'Orders', semanticBusinessTag?: string) => {
    const page = {};
    const deps = completeRunStepsDeps({pluginHost: {} as never}, {
        workspaceName: 'ws-1',
        tabName: 'tk-1',
        page,
    });
    const fixture = createCapture(count, repeatedText);
    const capture = semanticBusinessTag
        ? withSemanticBinding(fixture.capture, fixture.nodeIds[0], semanticBusinessTag)
        : fixture.capture;
    await deps.pageSession.ensureFresh({
        pageKey: page as never,
        pageUrl: 'about:blank',
        capture: async () => capture,
    });
    return {deps, ...fixture};
};

const withSemanticBinding = (
    capture: PageSnapshotCapture,
    nodeId: string,
    businessTag: string,
): PageSnapshotCapture => {
    const binding: SemanticBusinessBinding = {
        id: 'orders:submit',
        profileName: 'orders',
        ruleId: 'submit',
        planStepId: 'orders:submit',
        domain: 'form',
        targetKind: 'node',
        origin: 'confirmed',
        disposition: 'active',
        status: 'active',
        annotation: {ruleId: 'submit', origin: 'confirmed', businessTag},
        target: {
            componentIds: [],
            nodeIds: [nodeId],
            fieldIds: [],
            actionIds: [],
            rowIds: [],
            columnIds: [],
        },
    };
    const semanticBindings: SemanticBindings = {
        byId: {[binding.id]: binding},
        forms: {},
        tables: {},
        nodes: {[nodeId]: [binding]},
        fields: {},
        actions: {},
        rows: {},
        columns: {},
        diagnostics: [],
    };
    return {
        ...capture,
        entityRules: {
            status: 'ready',
            selection: 'explicit',
            selectedProfiles: ['orders'],
            strict: true,
            profiles: {
                orders: {
                    profileName: 'orders',
                    domain: 'form',
                    bindings: {},
                    semanticBindings,
                    semanticSuggestions: {items: [], diagnostics: []},
                    diagnostics: [],
                    ok: true,
                },
            },
            diagnostics: [],
            ok: true,
        },
    };
};

test('capture_resolve rejects missing target inputs', async () => {
    const step: Step<'browser.capture_resolve'> = {
        id: 'capture-empty',
        name: 'browser.capture_resolve',
        args: {},
    };
    const {deps} = await createDeps();
    const result = await executeBrowserCaptureResolve(step, deps, 'ws-1');
    assert.equal(result.ok, false);
    if (result.ok) {return;}
    assert.equal(result.error?.code, 'ERR_BAD_ARGS');
});

test('capture_resolve returns a V2 canonical resolve draft for one selector hit', async () => {
    const step: Step<'browser.capture_resolve'> = {
        id: 'capture-selector',
        name: 'browser.capture_resolve',
        args: {selector: '#target-1'},
    };
    const {deps, nodeIds} = await createDeps();
    const result = await executeBrowserCaptureResolve(step, deps, 'ws-1');
    assert.equal(result.ok, true);
    if (!result.ok) {return;}
    const data = result.data as any;
    assert.equal(data.resolve?.hint?.target?.nodeId, nodeIds[0]);
    assert.equal(data.resolve?.hint?.locator?.direct?.query, '[id="target-1"]');
    assert.equal(data.confidence, 0.95);
});

test('capture_resolve exposes a runtime target envelope with the observed world revision for Program input', async () => {
    const step: Step<'browser.capture_resolve'> = {
        id: 'capture-envelope',
        name: 'browser.capture_resolve',
        args: {selector: '#target-1'},
    };
    const {deps, nodeIds} = await createDeps();
    const result = await executeBrowserCaptureResolve(step, deps, 'ws-1');
    assert.equal(result.ok, true);
    if (!result.ok) {return;}
    const data = result.data as any;
    assert.deepEqual(data.target, {
        nodeId: nodeIds[0],
        resolve: data.resolve,
        meta: {pageEpoch: 'capture-resolve', captureRevision: 1},
    });
    assert.equal(data.target.nodeId, data.candidates[0].nodeId);
    assert.equal(data.target.resolve.hint?.target?.nodeId, nodeIds[0]);
    assert.equal(data.resolve?.hint?.target?.nodeId, nodeIds[0], 'existing resolve compatibility is preserved');
    assert.equal(data.candidates[0].nodeId, nodeIds[0], 'existing candidates compatibility is preserved');
    assert.equal(data.confidence, 0.95, 'existing confidence compatibility is preserved');
    assert.deepEqual(data.warnings, [], 'existing warnings compatibility is preserved');
});

test('capture_resolve returns ambiguous V2 candidates for repeated text and uses default limit', async () => {
    const step: Step<'browser.capture_resolve'> = {
        id: 'capture-text',
        name: 'browser.capture_resolve',
        args: {text: 'Orders'},
    };
    const {deps} = await createDeps(6, 'Orders');
    const result = await executeBrowserCaptureResolve(step, deps, 'ws-1');
    assert.equal(result.ok, true);
    if (!result.ok) {return;}
    const data = result.data as any;
    assert.equal(data.candidates.length, 5);
    assert.equal(data.warnings.includes('AMBIGUOUS_TARGET'), true);
});

test('capture_resolve resolves entity hints from active SemanticBindings without overlays', async () => {
    const step: Step<'browser.capture_resolve'> = {
        id: 'capture-entity',
        name: 'browser.capture_resolve',
        args: {},
        resolve: {hint: {entity: {businessTag: 'orders.submit'}}},
    };
    const {deps, nodeIds} = await createDeps(1, 'Submit', 'orders.submit');
    const result = await executeBrowserCaptureResolve(step, deps, 'ws-1');
    assert.equal(result.ok, true);
    if (!result.ok) {return;}
    const data = result.data as any;
    assert.equal(data.resolve?.hint?.target?.nodeId, nodeIds[0]);
    assert.equal(data.candidates.length, 1);
});

test('capture_resolve returns ERR_NOT_FOUND when no canonical node matches', async () => {
    const step: Step<'browser.capture_resolve'> = {
        id: 'capture-none',
        name: 'browser.capture_resolve',
        args: {name: 'Missing target'},
    };
    const {deps} = await createDeps();
    const result = await executeBrowserCaptureResolve(step, deps, 'ws-1');
    assert.equal(result.ok, false);
    if (result.ok) {return;}
    assert.equal(result.error?.code, 'ERR_NOT_FOUND');
    assert.deepEqual(result.error?.details, {
        workspaceName: 'ws-1',
        pageEpoch: 'capture-resolve',
        captureRevision: 1,
        scopeIds: ['main'],
        activeNodeCount: 3,
        candidateCount: 0,
        query: {name: 'Missing target'},
    });
});



test('capture_resolve preserves the complete semantic resolve hint in not-found diagnostics', async () => {
    const step: Step<'browser.capture_resolve'> = {
        id: 'capture-semantic-none',
        name: 'browser.capture_resolve',
        args: {},
        resolve: {
            hint: {
                entity: {businessTag: 'orders.missing', actionIntent: 'approve'},
                target: {role: 'button', name: 'Approve'},
                locator: {direct: {kind: 'css', query: '#missing-approve'}},
            },
            policy: {preferDirect: true, requireVisible: true},
        },
    };
    const {deps} = await createDeps();
    const result = await executeBrowserCaptureResolve(step, deps, 'ws-1');
    assert.equal(result.ok, false);
    if (result.ok) {return;}
    assert.equal(result.error?.code, 'ERR_NOT_FOUND');
    assert.deepEqual((result.error?.details as {query?: unknown})?.query, {
        resolve: step.resolve,
    });
});

test('capture_resolve accepts limit up to 20 and rejects larger values', async () => {
    const withinLimit: Step<'browser.capture_resolve'> = {
        id: 'capture-limit-ok',
        name: 'browser.capture_resolve',
        args: {role: 'button', limit: 20},
    };
    const overLimit: Step<'browser.capture_resolve'> = {
        id: 'capture-limit-bad',
        name: 'browser.capture_resolve',
        args: {role: 'button', limit: 21},
    };
    const {deps} = await createDeps(25, 'Orders');
    const okResult = await executeBrowserCaptureResolve(withinLimit, deps, 'ws-1');
    assert.equal(okResult.ok, true);
    if (okResult.ok) {assert.equal(((okResult.data as any).candidates || []).length, 20);}

    const badResult = await executeBrowserCaptureResolve(overLimit, deps, 'ws-1');
    assert.equal(badResult.ok, false);
    if (badResult.ok) {return;}
    assert.equal(badResult.error?.code, 'ERR_BAD_ARGS');
});

const createHiddenInputDeps = async () => {
    const completeness = {dom: 'complete', a11y: 'complete', runtime: 'complete', geometry: 'complete'} as const;
    const zeroBox = {hiddenByStyle: false, inert: false, selfHasBox: false, rendered: true};
    const hiddenStyle = {hiddenByStyle: true, inert: false, selfHasBox: false, rendered: false};
    const withGeometry = (
        rawNode: RawCapturedNode,
        rect: {x: number; y: number; width: number; height: number},
    ): RawCapturedNode => ({
        ...rawNode,
        geometry: rect,
    });
    const raw: RawPageCapture = {
        identity: {pageEpoch: 'hidden-inputs', captureRevision: 1},
        metadata: {schemaVersion: 1, source: 'fixed-fixture', capturedAt: '2026-07-29T00:00:00.000Z'},
        completeness,
        scopes: [{id: 'main', kind: 'document', rootCaptureId: 'html', status: 'captured', completeness}],
        nodes: [
            node('html', 'html', undefined, ['body']),
            node('body', 'body', 'html', ['switch-wrap', 'checkbox-label', 'hidden-section']),
            withGeometry(
                node('switch-wrap', 'div', 'body', ['switch-input', 'switch-core'], {
                    id: 'delivery-switch',
                    class: 'el-switch',
                    role: 'switch',
                    'aria-checked': 'false',
                }),
                {x: 10, y: 20, width: 40, height: 20},
            ),
            withGeometry(
                {
                    ...node('switch-input', 'input', 'switch-wrap', [], {
                        id: 'delivery-switch-input',
                        class: 'el-switch__input',
                        type: 'checkbox',
                        role: 'switch',
                        'aria-label': 'Instant delivery',
                    }),
                    activity: zeroBox,
                },
                {x: 10, y: 20, width: 0, height: 0},
            ),
            withGeometry(
                node('switch-core', 'span', 'switch-wrap', [], {class: 'el-switch__core'}),
                {x: 10, y: 20, width: 40, height: 20},
            ),
            withGeometry(
                node('checkbox-label', 'label', 'body', ['checkbox-span', 'checkbox-text'], {
                    id: 'online-checkbox',
                    class: 'el-checkbox',
                }),
                {x: 10, y: 60, width: 140, height: 24},
            ),
            withGeometry(
                node('checkbox-span', 'span', 'checkbox-label', ['checkbox-input', 'checkbox-inner'], {
                    class: 'el-checkbox__input',
                }),
                {x: 10, y: 64, width: 14, height: 14},
            ),
            withGeometry(
                {
                    ...node('checkbox-input', 'input', 'checkbox-span', [], {
                        id: 'online-checkbox-original',
                        class: 'el-checkbox__original',
                        type: 'checkbox',
                        value: 'Online activities',
                    }),
                    activity: zeroBox,
                },
                {x: 10, y: 64, width: 0, height: 0},
            ),
            withGeometry(
                node('checkbox-inner', 'span', 'checkbox-span', [], {class: 'el-checkbox__inner'}),
                {x: 10, y: 64, width: 14, height: 14},
            ),
            withGeometry(
                node('checkbox-text', 'span', 'checkbox-label', [], {class: 'el-checkbox__label'}, 'Online activities'),
                {x: 30, y: 60, width: 120, height: 24},
            ),
            {
                ...node('hidden-section', 'div', 'body', ['hidden-checkbox']),
                activity: hiddenStyle,
            },
            {
                ...node('hidden-checkbox', 'input', 'hidden-section', [], {
                    id: 'truly-hidden-checkbox',
                    type: 'checkbox',
                }),
                activity: hiddenStyle,
            },
        ],
        accessibility: [],
        runtimeState: {},
        diagnostics: [],
    };
    const observation = buildPageObservation(raw);
    const relations = buildRelationIndex(observation);
    const locators = buildLocatorIndex(observation);
    const control = buildControlSnapshot({observation, relations, locators});
    const capture: PageSnapshotCapture = {
        control,
        form: buildFormSnapshot({observation, relations, locators, controls: control.controls}),
        table: buildTableSnapshot({observation, relations, locators, controls: control.controls}),
    };
    const page = {};
    const deps = completeRunStepsDeps({pluginHost: {} as never}, {
        workspaceName: 'ws-hidden',
        tabName: 'tk-hidden',
        page,
    });
    await deps.pageSession.ensureFresh({
        pageKey: page as never,
        pageUrl: 'about:blank',
        capture: async () => capture,
    });
    return {
        deps,
        ids: observation.captureIdToNodeId,
    };
};

test('capture_resolve resolves a 0x0 hidden switch input inside a visible wrapper without failing requireVisible', async () => {
    const {deps, ids} = await createHiddenInputDeps();

    const byNodeId = await executeBrowserCaptureResolve({
        id: 'cr-hidden-switch-node',
        name: 'browser.capture_resolve',
        args: {nodeId: ids['switch-input']},
    }, deps, 'ws-hidden');
    assert.equal(byNodeId.ok, true, JSON.stringify(byNodeId.error ?? null));
    if (!byNodeId.ok) {return;}
    const nodeData = byNodeId.data as any;
    assert.equal(nodeData.target.nodeId, ids['switch-wrap']);
    assert.equal(nodeData.resolve.hint.target.nodeId, ids['switch-wrap']);
    assert.equal(nodeData.resolve.policy.requireVisible, true);
    assert.deepEqual(nodeData.resolve.hint.target.bbox, {x: 10, y: 20, width: 40, height: 20});
    assert.equal(nodeData.warnings.includes('RESOLVED_HIDDEN_INPUT_TO_WRAPPER'), true);

    const bySelector = await executeBrowserCaptureResolve({
        id: 'cr-hidden-switch-selector',
        name: 'browser.capture_resolve',
        args: {selector: '#delivery-switch-input'},
    }, deps, 'ws-hidden');
    assert.equal(bySelector.ok, true, JSON.stringify(bySelector.error ?? null));
    if (!bySelector.ok) {return;}
    const selectorData = bySelector.data as any;
    assert.equal(selectorData.target.nodeId, ids['switch-wrap']);
    assert.equal(selectorData.resolve.hint.locator.direct.query, '[id="delivery-switch"]');
    assert.equal(selectorData.resolve.hint.raw.selector, '[id="delivery-switch"]');
    assert.equal(selectorData.warnings.includes('RESOLVED_HIDDEN_INPUT_TO_WRAPPER'), true);

    const byRoleName = await executeBrowserCaptureResolve({
        id: 'cr-hidden-switch-role',
        name: 'browser.capture_resolve',
        args: {role: 'switch', name: 'Instant delivery'},
    }, deps, 'ws-hidden');
    assert.equal(byRoleName.ok, true, JSON.stringify(byRoleName.error ?? null));
    if (!byRoleName.ok) {return;}
    const roleData = byRoleName.data as any;
    assert.equal(roleData.target.nodeId, ids['switch-wrap']);
    assert.equal(roleData.candidates.length, 1);
    assert.equal(roleData.warnings.includes('AMBIGUOUS_TARGET'), false);
    assert.equal(roleData.warnings.includes('RESOLVED_HIDDEN_INPUT_TO_WRAPPER'), true);
});

test('capture_resolve resolves a 0x0 hidden checkbox input to its visible label wrapper and still rejects truly hidden inputs', async () => {
    const {deps, ids} = await createHiddenInputDeps();

    const checkboxResult = await executeBrowserCaptureResolve({
        id: 'cr-hidden-checkbox',
        name: 'browser.capture_resolve',
        args: {selector: '#online-checkbox-original'},
    }, deps, 'ws-hidden');
    assert.equal(checkboxResult.ok, true, JSON.stringify(checkboxResult.error ?? null));
    if (!checkboxResult.ok) {return;}
    const checkboxData = checkboxResult.data as any;
    assert.equal(checkboxData.target.nodeId, ids['checkbox-label']);
    assert.equal(checkboxData.resolve.hint.target.tag, 'label');
    assert.equal(checkboxData.resolve.policy.requireVisible, true);
    assert.deepEqual(checkboxData.resolve.hint.target.bbox, {x: 10, y: 60, width: 140, height: 24});
    assert.equal(checkboxData.warnings.includes('RESOLVED_HIDDEN_INPUT_TO_WRAPPER'), true);

    const hiddenResult = await executeBrowserCaptureResolve({
        id: 'cr-truly-hidden-checkbox',
        name: 'browser.capture_resolve',
        args: {selector: '#truly-hidden-checkbox'},
    }, deps, 'ws-hidden');
    assert.equal(hiddenResult.ok, false);
    if (hiddenResult.ok) {return;}
    assert.equal(hiddenResult.error?.code, 'ERR_NOT_FOUND');
});
