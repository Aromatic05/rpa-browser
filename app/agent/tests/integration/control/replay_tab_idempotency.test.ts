import test from 'node:test';
import assert from 'node:assert/strict';
import type {StepUnion} from '@rpa/script/steps';
import {replayRecording, type ReplayTopology} from '@rpa/authoring/recording';
import {createWorkspaceTabs} from '@rpa/workspace/tabs';
import {getRunnerConfig} from '@rpa/shared/config';
import type {RecordedTabRef} from '@rpa/workflow/artifact';

type FakePage = {
    url: () => string;
    isClosed: () => boolean;
    close: () => Promise<void>;
    on: () => void;
    context: () => unknown;
};

const makePage = (url: string): FakePage => ({
    url: () => url,
    isClosed: () => false,
    close: async () => undefined,
    on: () => undefined,
    context: () => ({}),
});

const ref = (value: string): RecordedTabRef => value as RecordedTabRef;

const step = <T extends StepUnion['name']>(
    id: string,
    name: T,
    args: Extract<StepUnion, {name: T}>['args'],
): Extract<StepUnion, {name: T}> => ({id, name, args} as unknown as Extract<StepUnion, {name: T}>);

const topology = (
    entryTabRef: RecordedTabRef,
    initialTabs: ReplayTopology['initialTabs'],
    stepTabRefs: ReplayTopology['stepTabRefs'],
): ReplayTopology => ({
    entryTabRef,
    initialTabs,
    tabs: initialTabs.map((tab) => ({tabRef: tab.tabRef, ...(tab.url ? {url: tab.url} : {})})),
    stepTabRefs,
});

const createHarness = () => {
    const tabs = createWorkspaceTabs({
        awaitPageBinding: async () => makePage('about:blank') as any,
        createPageBinding: async (_tabName, input) => makePage(input?.startUrl || 'about:blank') as any,
    });

    tabs.createTab({tabName: 'tab-main'});
    tabs.setActiveTab('tab-main');

    const createdByExecutor: string[] = [];
    const switchedTabs: string[] = [];
    const closedTabs: string[] = [];
    const executionTargets: Array<{
        stepId: string;
        name: string;
        runtimeTabId?: string;
        argsTabName?: string;
    }> = [];
    let seq = 0;

    const workspace: any = {name: 'ws-test', tabs};
    const runtime: any = {
        createExecutableTab: async ({tabName, startUrl}: {tabName: string; startUrl?: string}) => {
            if (!tabs.hasTab(tabName)) {tabs.createTab({tabName});}
            tabs.updateTab(tabName, {url: startUrl || 'about:blank'});
            return {workspaceName: workspace.name, tabName, page: makePage(startUrl || 'about:blank')};
        },
    };

    const deps: any = {
        runtime: {},
        pageRegistry: {},
        config: getRunnerConfig(),
        workspace: () => workspace,
        pluginHost: {
            getExecutors: () => ({
                'browser.create_tab': async (s: Extract<StepUnion, {name: 'browser.create_tab'}>) => {
                    const runtimeTabName = `rt-${++seq}`;
                    tabs.createTab({tabName: runtimeTabName});
                    createdByExecutor.push(runtimeTabName);
                    return {stepId: s.id, ok: true, data: {tabName: runtimeTabName}};
                },
                'browser.switch_tab': async (s: Extract<StepUnion, {name: 'browser.switch_tab'}>) => {
                    switchedTabs.push(s.args.tabName);
                    tabs.setActiveTab(s.args.tabName);
                    return {stepId: s.id, ok: true};
                },
                'browser.close_tab': async (s: Extract<StepUnion, {name: 'browser.close_tab'}>) => {
                    closedTabs.push(s.args.tabName);
                    await tabs.closeTab(s.args.tabName);
                    return {stepId: s.id, ok: true};
                },
                'browser.click': async (
                    s: Extract<StepUnion, {name: 'browser.click'}>,
                    _deps: unknown,
                    _workspaceName: string,
                    context?: {runtimeTabId?: string},
                ) => {
                    executionTargets.push({
                        stepId: s.id,
                        name: s.name,
                        runtimeTabId: context?.runtimeTabId,
                        argsTabName: (s.args as {tabName?: string}).tabName,
                    });
                    if (s.args.selector === '#popup') {tabs.createTab({tabName: 'popup-runtime'});}
                    if (s.args.selector === '#close-side') {await tabs.closeTab('popup-runtime');}
                    if (s.args.selector === '#self-close') {
                        const runtimeTabName = String(context?.runtimeTabId || '');
                        await tabs.closeTab(runtimeTabName);
                        return {
                            stepId: s.id,
                            ok: false,
                            error: {
                                code: 'ERR_RUNNER_UNEXPECTED',
                                message: 'page.waitForTimeout: Target page, context or browser has been closed',
                            },
                        };
                    }
                    return {stepId: s.id, ok: true};
                },
                'browser.goto': async (
                    s: Extract<StepUnion, {name: 'browser.goto'}>,
                    _deps: unknown,
                    _workspaceName: string,
                    context?: {runtimeTabId?: string},
                ) => {
                    executionTargets.push({
                        stepId: s.id,
                        name: s.name,
                        runtimeTabId: context?.runtimeTabId,
                        argsTabName: (s.args as {tabName?: string}).tabName,
                    });
                    return {stepId: s.id, ok: true, data: s.args.url};
                },
            }),
        },
    };

    return {workspace, runtime, deps, tabs, createdByExecutor, switchedTabs, closedTabs, executionTargets};
};

test('entry RecordedTabRef binds explicitly while same-URL side tabs are never guessed as runtime identity', async () => {
    const h = createHarness();
    h.tabs.createTab({tabName: 'tab-existing'});
    h.tabs.updateTab('tab-existing', {url: 'https://b.test', title: 'B'});
    const entry = ref('recorded-entry');
    const side = ref('recorded-side');
    const steps: StepUnion[] = [
        step('s1', 'browser.switch_tab', {tabName: entry}),
        step('s2', 'browser.switch_tab', {tabName: side}),
    ];

    const result = await replayRecording({
        workspaceName: h.workspace.name,
        initialTabName: 'tab-main',
        steps,
        stopOnError: true,
        workspace: h.workspace,
        runtime: h.runtime,
        pageRegistry: {} as any,
        deps: h.deps,
        recordingTopology: topology(entry, [
            {tabRef: entry, url: 'https://a.test', title: 'A', active: true},
            {tabRef: side, url: 'https://b.test', title: 'B', active: false},
        ], {s1: entry, s2: side}),
    });

    assert.equal(result.ok, true);
    assert.equal(h.switchedTabs[0], 'tab-main');
    assert.match(h.switchedTabs[1] ?? '', /^replay-tab:/);
    assert.notEqual(h.switchedTabs[1], 'tab-existing', 'URL/title similarity must never create a replay binding');
    assert.equal(h.tabs.hasTab('tab-existing'), true, 'an unrelated same-URL runtime tab is left untouched');
    assert.equal(h.tabs.hasTab(entry), false, 'recorded entry ref must never be installed as a runtime tab id');
    assert.equal(h.tabs.hasTab(side), false, 'recorded side ref must never be installed as a runtime tab id');
});

test('side-effect tab creation binds its RecordedTabRef to the observed runtime tab', async () => {
    const h = createHarness();
    const entry = ref('recorded-entry');
    const popup = ref('recorded-popup');
    const activeCreated = ref('recorded-active-create');
    const steps: StepUnion[] = [
        step('c1', 'browser.click', {selector: '#popup'}),
        step('c2', 'browser.create_tab', {tabName: popup}),
        step('c3', 'browser.switch_tab', {tabName: popup}),
        step('c4', 'browser.create_tab', {tabName: activeCreated}),
        step('c5', 'browser.switch_tab', {tabName: activeCreated}),
    ];

    const result = await replayRecording({
        workspaceName: h.workspace.name,
        initialTabName: 'tab-main',
        steps,
        stopOnError: true,
        workspace: h.workspace,
        runtime: h.runtime,
        pageRegistry: {} as any,
        deps: h.deps,
        recordingTopology: topology(entry, [
            {tabRef: entry, url: '', title: '', active: true},
        ], {c1: entry, c2: popup, c3: popup, c4: activeCreated, c5: activeCreated}),
    });

    assert.equal(result.ok, true);
    assert.deepEqual(h.switchedTabs, ['popup-runtime', 'rt-1']);
    assert.deepEqual(h.createdByExecutor, ['rt-1']);
    assert.equal(h.tabs.hasTab(popup), false);
    assert.equal(h.tabs.hasTab(activeCreated), false);
});

test('ordinary replay steps use the RecordedTabRef binding as execution context without mutating Step args', async () => {
    const h = createHarness();
    const entry = ref('recorded-entry');
    const details = ref('recorded-details');
    const steps: StepUnion[] = [
        step('m1', 'browser.click', {selector: '#popup'}),
        step('m2', 'browser.create_tab', {tabName: details}),
        step('m3', 'browser.goto', {url: 'https://details.test'}),
        step('m4', 'browser.click', {selector: '#approve'}),
    ];

    const result = await replayRecording({
        workspaceName: h.workspace.name,
        initialTabName: 'tab-main',
        steps,
        stopOnError: true,
        workspace: h.workspace,
        runtime: h.runtime,
        pageRegistry: {} as any,
        deps: h.deps,
        recordingTopology: topology(entry, [
            {tabRef: entry, url: 'https://main.test', title: 'Main', active: true},
        ], {m1: entry, m2: details, m3: details, m4: details}),
    });

    assert.equal(result.ok, true);
    assert.equal(h.tabs.getActiveTab()?.runtimeTabId, 'tab-main',
        'targeted execution must not depend on or rewrite user-visible active tab');
    assert.deepEqual(
        h.executionTargets.map(({stepId, runtimeTabId, argsTabName}) => ({stepId, runtimeTabId, argsTabName})),
        [
            {stepId: 'm1', runtimeTabId: 'tab-main', argsTabName: undefined},
            {stepId: 'm3', runtimeTabId: 'popup-runtime', argsTabName: undefined},
            {stepId: 'm4', runtimeTabId: 'popup-runtime', argsTabName: undefined},
        ],
    );
});

test('missing, mismatched and closed runtime bindings fail closed', async () => {
    const entry = ref('recorded-entry');
    const missing = ref('recorded-missing');
    const h1 = createHarness();
    const missingSwitch = await replayRecording({
        workspaceName: h1.workspace.name,
        initialTabName: 'tab-main',
        steps: [step('x1', 'browser.switch_tab', {tabName: missing})],
        stopOnError: true,
        workspace: h1.workspace,
        runtime: h1.runtime,
        pageRegistry: {} as any,
        deps: h1.deps,
        recordingTopology: topology(entry, [{tabRef: entry, url: '', title: '', active: true}], {x1: missing}),
    });
    assert.equal(missingSwitch.ok, false);
    assert.equal(missingSwitch.error?.code, 'ERR_REPLAY_TAB_NOT_BOUND');

    const h2 = createHarness();
    h2.tabs.createTab({tabName: 'popup-runtime'});
    const mismatchClose = await replayRecording({
        workspaceName: h2.workspace.name,
        initialTabName: 'tab-main',
        steps: [
            step('y1', 'browser.click', {selector: '#close-side'}),
            step('y2', 'browser.close_tab', {tabName: entry}),
        ],
        stopOnError: true,
        workspace: h2.workspace,
        runtime: h2.runtime,
        pageRegistry: {} as any,
        deps: h2.deps,
        recordingTopology: topology(entry, [{tabRef: entry, url: '', title: '', active: true}], {y1: entry, y2: entry}),
    });
    assert.equal(mismatchClose.ok, false);
    assert.equal(mismatchClose.error?.code, 'ERR_REPLAY_TAB_EFFECT_MISMATCH');

    const h3 = createHarness();
    h3.tabs.createTab({tabName: 'tab-side'});
    h3.tabs.updateTab('tab-side', {url: 'https://side.test', title: 'Side'});
    const side = ref('recorded-side');
    const closedSwitch = await replayRecording({
        workspaceName: h3.workspace.name,
        initialTabName: 'tab-main',
        steps: [
            step('z1', 'browser.close_tab', {tabName: side}),
            step('z2', 'browser.switch_tab', {tabName: side}),
        ],
        stopOnError: true,
        workspace: h3.workspace,
        runtime: h3.runtime,
        pageRegistry: {} as any,
        deps: h3.deps,
        recordingTopology: topology(entry, [
            {tabRef: entry, url: '', title: '', active: true},
            {tabRef: side, url: 'https://side.test', title: 'Side', active: false},
        ], {z1: side, z2: side}),
    });
    assert.equal(closedSwitch.ok, false);
    assert.equal(closedSwitch.error?.code, 'ERR_REPLAY_TAB_NOT_BOUND');
});

test('multiple matching runtime tabs are ignored instead of being treated as recorded identity', async () => {
    const h = createHarness();
    h.tabs.createTab({tabName: 'tab-b1'});
    h.tabs.createTab({tabName: 'tab-b2'});
    h.tabs.updateTab('tab-b1', {url: 'https://b.test', title: 'B'});
    h.tabs.updateTab('tab-b2', {url: 'https://b.test', title: 'B'});
    const entry = ref('recorded-entry');
    const side = ref('recorded-side');

    const result = await replayRecording({
        workspaceName: h.workspace.name,
        initialTabName: 'tab-main',
        steps: [step('s1', 'browser.switch_tab', {tabName: side})],
        stopOnError: true,
        workspace: h.workspace,
        runtime: h.runtime,
        pageRegistry: {} as any,
        deps: h.deps,
        recordingTopology: topology(entry, [
            {tabRef: entry, url: '', title: '', active: true},
            {tabRef: side, url: 'https://b.test', title: 'B', active: false},
        ], {s1: side}),
    });

    assert.equal(result.ok, true);
    assert.equal(h.switchedTabs.length, 1);
    assert.match(h.switchedTabs[0] ?? '', /^replay-tab:/);
    assert.notEqual(h.switchedTabs[0], 'tab-b1');
    assert.notEqual(h.switchedTabs[0], 'tab-b2');
    assert.equal(h.tabs.hasTab('tab-b1'), true);
    assert.equal(h.tabs.hasTab('tab-b2'), true);
});

test('unused initial RecordedTabRefs stay topology-only and do not create runtime tabs', async () => {
    const h = createHarness();
    const entry = ref('recorded-entry');
    const unused = ref('recorded-unused');
    const before = h.tabs.listTabs().map((tab) => tab.runtimeTabId);

    const result = await replayRecording({
        workspaceName: h.workspace.name,
        initialTabName: 'tab-main',
        steps: [step('s1', 'browser.switch_tab', {tabName: entry})],
        stopOnError: true,
        workspace: h.workspace,
        runtime: h.runtime,
        pageRegistry: {} as any,
        deps: h.deps,
        recordingTopology: topology(entry, [
            {tabRef: entry, url: 'https://a.test', title: 'A', active: true},
            {tabRef: unused, url: 'https://unused.test', title: 'Unused', active: false},
        ], {s1: entry}),
    });

    assert.equal(result.ok, true);
    assert.deepEqual(h.tabs.listTabs().map((tab) => tab.runtimeTabId), before);
    assert.equal(h.tabs.hasTab(unused), false);
});

test('a self-closing action is accepted only when the next lifecycle step closes the same RecordedTabRef', async () => {
    const entry = ref('recorded-entry');
    const side = ref('recorded-side');
    const h = createHarness();
    h.tabs.createTab({tabName: 'tab-side'});
    h.tabs.updateTab('tab-side', {url: 'https://side.test', title: 'Side'});
    const steps: StepUnion[] = [
        step('q1', 'browser.switch_tab', {tabName: side}),
        step('q2', 'browser.click', {selector: '#self-close'}),
        step('q3', 'browser.switch_tab', {tabName: entry}),
        step('q4', 'browser.close_tab', {tabName: side}),
    ];
    const result = await replayRecording({
        workspaceName: h.workspace.name,
        initialTabName: 'tab-main',
        steps,
        stopOnError: true,
        workspace: h.workspace,
        runtime: h.runtime,
        pageRegistry: {} as any,
        deps: h.deps,
        recordingTopology: topology(entry, [
            {tabRef: entry, url: '', title: '', active: true},
            {tabRef: side, url: 'https://side.test', title: 'Side', active: false},
        ], {q1: side, q2: side, q3: entry, q4: side}),
    });

    assert.equal(result.ok, true);
    assert.equal(result.results.every((item) => item.ok), true);
    assert.equal(h.switchedTabs.length, 2);
    assert.match(h.switchedTabs[0] ?? '', /^replay-tab:/);
    assert.equal(h.switchedTabs[1], 'tab-main');
    assert.equal(h.tabs.hasTab('tab-side'), true, 'same-URL runtime tab must not be adopted or closed by replay');
    assert.deepEqual(h.closedTabs, [], 'the recorded close is consumed from the observed self-close effect');

    const withoutLifecycle = createHarness();
    withoutLifecycle.tabs.createTab({tabName: 'tab-side'});
    withoutLifecycle.tabs.updateTab('tab-side', {url: 'https://side.test', title: 'Side'});
    const rejected = await replayRecording({
        workspaceName: withoutLifecycle.workspace.name,
        initialTabName: 'tab-main',
        steps: [
            step('r1', 'browser.switch_tab', {tabName: side}),
            step('r2', 'browser.click', {selector: '#self-close'}),
            step('r3', 'browser.switch_tab', {tabName: entry}),
        ],
        stopOnError: true,
        workspace: withoutLifecycle.workspace,
        runtime: withoutLifecycle.runtime,
        pageRegistry: {} as any,
        deps: withoutLifecycle.deps,
        recordingTopology: topology(entry, [
            {tabRef: entry, url: '', title: '', active: true},
            {tabRef: side, url: 'https://side.test', title: 'Side', active: false},
        ], {r1: side, r2: side, r3: entry}),
    });

    assert.equal(rejected.ok, false, 'target-closed without the matching recorded close must stay fatal');
    assert.equal(rejected.results.at(-1)?.ok, false);
});
