import test from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import {executeBrowserCreateTab} from '@rpa/runner/steps';
import {executeBrowserGoto} from '@rpa/runner/steps';
import {runStepList} from '@rpa/runner/runtime';
import {createWorkspaceTabs} from '@rpa/workspace/tabs';
import type {ExecutorWorkspaceContext as RuntimeWorkspace} from '@rpa/executor/context';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import { completeRunStepsDeps } from '../../../helpers/run_steps_workspace';
import {asRuntimeTabId} from '@rpa/shared/tab';

const createPage = (): Page => ({
    url: () => 'chrome-extension://start/newtab.html',
    title: async () => 'Start',
    isClosed: () => false,
    bringToFront: async () => undefined,
    on: () => undefined,
    context: () => ({}),
} as unknown as Page);

const createHarness = () => {
    const page = createPage();
    const tabs = createWorkspaceTabs({
        awaitPageBinding: async () => page,
        createPageBinding: async () => page,
    });
    let createExecutableCalls = 0;
    let starts = 0;
    const workspace = {
        name: 'bootstrap-ws',
        tabs,
        browserSession: {
            pageRegistry: {} as any,
            start: async () => {
                starts += 1;
                if (!tabs.hasTab('startup-tab')) {
                    tabs.createTab({ tabName: 'startup-tab' });
                    tabs.bindPage('startup-tab', page);
                }
            },
        },
    } as unknown as RuntimeWorkspace;
    const binding = {
        workspaceName: workspace.name,
        tabName: 'startup-tab',
        pageRegistry: workspace.browserSession.pageRegistry,
        page,
        traceCtx: { cache: {} },
        traceTools: {
            'trace.page.goto': async () => ({ ok: true, data: undefined }),
        },
    } as any;
    const deps = completeRunStepsDeps({
        workspace: () => workspace,
        runtime: {
            createExecutableTab: async () => {
                createExecutableCalls += 1;
                return binding;
            },
            awaitExecutableTab: async () => binding,
            resolveBinding: async () => binding,
        },
    }) as RunStepsDeps;
    return { workspace, deps, getStarts: () => starts, getCreateExecutableCalls: () => createExecutableCalls };
};

test('browser.create_tab reuses the browser startup tab when the workspace is empty', async () => {
    const harness = createHarness();
    const result = await executeBrowserCreateTab(
        { id: 'create', name: 'browser.create_tab', args: {}, meta: { source: 'mcp' } },
        harness.deps,
        harness.workspace.name,
    );
    assert.equal(result.ok, true);
    assert.deepEqual(result.data, { tabName: 'startup-tab' });
    assert.equal(harness.workspace.tabs.listTabs().length, 1);
    assert.equal(harness.getStarts(), 1);
    assert.equal(harness.getCreateExecutableCalls(), 0);
});

test('browser.goto can bootstrap and reuse the first browser tab without create_tab', async () => {
    const harness = createHarness();
    const result = await executeBrowserGoto(
        { id: 'goto', name: 'browser.goto', args: { url: 'https://example.test' }, meta: { source: 'mcp' } },
        harness.deps,
        harness.workspace.name,
    );
    assert.equal(result.ok, true);
    assert.equal(harness.workspace.tabs.getActiveTab()?.runtimeTabId, 'startup-tab');
    assert.equal(harness.getStarts(), 1);
    assert.equal(harness.getCreateExecutableCalls(), 0);
});

test('browser.goto honors an explicit runtime tab target without changing workspace active tab', async () => {
    const harness = createHarness();
    await harness.workspace.browserSession.start();
    const targetPage = createPage();
    harness.workspace.tabs.createTab({tabName: 'target-tab'});
    harness.workspace.tabs.bindPage('target-tab', targetPage);
    harness.workspace.tabs.setActiveTab('startup-tab');

    const resolved: string[] = [];
    harness.deps.runtime.awaitExecutableTab = async ({tabName}: {tabName: string}) => {
        resolved.push(tabName);
        return {
            workspaceName: harness.workspace.name,
            tabName,
            pageRegistry: harness.workspace.browserSession.pageRegistry,
            page: tabName === 'target-tab' ? targetPage : createPage(),
            traceCtx: {cache: {}},
            traceTools: {
                'trace.page.goto': async () => ({ok: true, data: undefined}),
            },
        } as any;
    };
    harness.deps.runtime.resolveBinding = async (_workspaceName: string, tabName?: string) =>
        await harness.deps.runtime.awaitExecutableTab!({
            workspace: harness.workspace,
            pageRegistry: harness.workspace.browserSession.pageRegistry,
            tabName: tabName ?? 'startup-tab',
            timeoutMs: 100,
        } as any);

    const result = await executeBrowserGoto(
        {id: 'target-goto', name: 'browser.goto', args: {url: 'https://target.test'}, meta: {source: 'mcp'}},
        harness.deps,
        harness.workspace.name,
        {runtimeTabId: asRuntimeTabId('target-tab')},
    );

    assert.equal(result.ok, true);
    assert.ok(resolved.length >= 1, 'the target binding must be resolved');
    assert.deepEqual([...new Set(resolved)], ['target-tab'], 'every binding resolution must use the explicit target');
    assert.equal(harness.workspace.tabs.getActiveTab()?.runtimeTabId, 'startup-tab',
        'execution targeting must not mutate user-visible active-tab state');
});

test('runStepList preserves the explicit runtime tab target in executor context', async () => {
    const harness = createHarness();
    const target = asRuntimeTabId('target-tab');
    let observed: string | undefined;
    harness.deps.pluginHost = {
        getExecutors: () => ({
            'browser.goto': async (step, _deps, _workspaceName, context) => {
                observed = context?.runtimeTabId;
                return {stepId: step.id, ok: true};
            },
        }),
    };

    const run = await runStepList(
        harness.workspace.name,
        [{id: 'context-goto', name: 'browser.goto', args: {url: 'https://target.test'}}],
        harness.deps,
        {runtimeTabId: target},
    );

    assert.equal(run.checkpoint.status, 'completed');
    assert.equal(observed, target);
});
