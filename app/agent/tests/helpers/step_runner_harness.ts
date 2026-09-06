import crypto from 'crypto';
import type {Page } from '@playwright/test';
import path from 'node:path';
import { createPageRegistry } from '@rpa/workspace/browser';
import { createWorkspaceHarness } from './workspace_harness';
import {toExecutorWorkspaceContext} from '@rpa/workspace/runtime';
import {createWorkflowOnFs} from '@rpa/executor/workflow';
import {createExecutionBindings} from '@rpa/executor/execution';
import {createNoopHooks} from '@rpa/executor/trace';
import {runStepList} from '@rpa/executor/runner';
import { getRunnerConfig } from '@rpa/shared/config';
import type {StepArgsMap} from '@rpa/script/steps';
import type {StepName, StepUnion} from '@rpa/script/steps';
import {RunnerPluginHost} from '@rpa/executor/plugin';
import {PageSnapshotSessionStore} from '@rpa/executor/session';
import {SnapshotProjectionBaselineStore} from '@rpa/executor/session';

export const createStep = <TName extends StepName>(name: TName, args: StepArgsMap[TName]): StepUnion => ({
    id: crypto.randomUUID(),
    name,
    args,
} as StepUnion);

export const createTestPluginHost = async () => {
    const entryFile = path.resolve(process.cwd(), '../../packages/executor/src/runner/plugin_entry.ts');
    const host = new RunnerPluginHost(entryFile);
    await host.load();
    return host;
};

export const createStepExecutionHarness = async (page: Page, tabName = `test-${crypto.randomUUID()}`) => {
    const pageRegistry = createPageRegistry({
        tabNameKey: '__rpa_tab_name',
        getContext: async () => page.context(),
    });
    await pageRegistry.bindPage(page, tabName);
    const workspaceName = `ws-${crypto.randomUUID()}`;

    const pluginHost = await createTestPluginHost();
    const { registry: workspaceRegistry } = createWorkspaceHarness({ pageRegistry });
    const runtimeWorkspace = workspaceRegistry.createWorkspace(workspaceName, createWorkflowOnFs(workspaceName));
    runtimeWorkspace.tabs.createTab({
        tabName,
    });
    runtimeWorkspace.tabs.bindPage(tabName, page);
    runtimeWorkspace.tabs.updateTab(tabName, { url: page.url(), title: await page.title() });
    runtimeWorkspace.tabs.setActiveTab(tabName);
    const runtime = createExecutionBindings({
        pageRegistry,
        traceHooks: createNoopHooks(),
        pluginHost,
    });
    runtime.bindPage({ workspaceName, tabName, page });

    const deps = {
        runtime,
        pageSession: new PageSnapshotSessionStore(),
        snapshotProjection: new SnapshotProjectionBaselineStore(),
        config: getRunnerConfig(),
        pluginHost,
        workspace: () => {
            const name = workspaceName;
            if (name !== workspaceName) {throw new Error(`workspace not found: ${name}`);}
            return toExecutorWorkspaceContext(runtimeWorkspace);
        },
        dispatchAction: async (action: any) => ({ ...action, id: crypto.randomUUID(), type: `${action.type}.result`, replyTo: action.id }),
    };

    const run = async (steps: StepUnion[]) => {
        const { pipe, checkpoint } = await runStepList(workspaceName, steps, deps, { stopOnError: true });
        const items = pipe.items as Array<{ stepId: string; ok: boolean; data?: unknown; error?: unknown }>;
        const results = items.map((item) => ({ stepId: item.stepId, ok: item.ok, data: item.data, error: item.error }));
        return { ok: checkpoint.status !== 'failed' && results.every((item) => item.ok), results };
    };

    return { run, workspaceName, tabName, pageRegistry, deps };
};
