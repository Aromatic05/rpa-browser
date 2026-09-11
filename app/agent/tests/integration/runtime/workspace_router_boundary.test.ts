import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {createWorkspaceRouter} from '@rpa/workspace/runtime';
import {toExecutorWorkspaceContext, type WorkspaceRouterDeps, type Workspace as RuntimeWorkspace} from '@rpa/workspace/runtime';
import type {ExecutorActionInput as WorkspaceRouterInput, ExecutorActionResult as ControlPlaneResult} from '@rpa/executor/context';
import type { Action } from '@rpa/shared/action';
import { replyAction } from '@rpa/shared/action';
import {createWorkspaceActivityCoordinator} from '@rpa/shared/activity';

const stubAction = (
    type: string,
    opts?: { workspaceName?: string; payload?: Record<string, unknown> },
): Action => ({
    v: 1,
    id: crypto.randomUUID(),
    type,
    workspaceName: opts?.workspaceName,
    payload: opts?.payload ?? {},
    at: Date.now(),
});

type StubControl = {
    handle: (input: WorkspaceRouterInput) => Promise<ControlPlaneResult>;
    calls: WorkspaceRouterInput[];
};

const createStubControl = (): StubControl => {
    const control: StubControl = {
        calls: [],
        handle: async (input) => {
            control.calls.push(input);
            return { reply: replyAction(input.action, { forwarded: true }), events: [] };
        },
    };
    return control;
};

const createMinimalWorkspace = (name: string): RuntimeWorkspace => ({
    name,
    workflow: {name} as any,
    tabs: {
        listTabs: () => [],
        getActiveTab: () => null,
        hasTab: () => false,
    } as any,
    executor: {
        browser: {
            workspaceName: name,
            userDataDir: '',
            wsPort: null,
            cdpPort: null,
            status: 'stopped',
            pageRegistry: {} as any,
            start: async () => undefined,
            stop: async () => undefined,
            emit: () => undefined,
        },
        record: {} as any,
        dsl: {} as any,
        checkpoint: {getProvider: () => ({})} as any,
        entityRules: {getProvider: () => ({})} as any,
        runner: {} as any,
        mcp: {
            start: async () => ({workspaceName: name, serviceName: 'mcp', port: 0, status: 'running'}),
            stop: async () => ({workspaceName: name, serviceName: 'mcp', status: 'stopped'}),
            status: () => ({workspaceName: name, serviceName: 'mcp', port: null, status: 'stopped'}),
            handle: async () => {throw new Error('unused');},
        } as any,
    },
    agent: {} as any,
    router: {} as any,
    state: 'idle',
    executionOwner: null,
    executionLease: null,
    activity: createWorkspaceActivityCoordinator({workspaceId: name}),
    createdAt: 0,
    updatedAt: 0,
}) as unknown as RuntimeWorkspace;

const createRouterWithStubs = () => {
    const make = createStubControl;
    const tabsControl = make();
    const recordControl = make();
    const dslControl = make();
    const checkpointControl = make();
    const entityRulesRuntime = make();
    const runnerControl = make();
    const mcpControl = make();
    const agentControl = make();

    const tabs = {
        calls: tabsControl.calls,
        handle: async (action: Action, workspace: RuntimeWorkspace) =>
            await tabsControl.handle({action, workspace: toExecutorWorkspaceContext(workspace)}),
    };
    const deps: WorkspaceRouterDeps = {
        tabs: tabs as any,
        recording: recordControl as any,
        dsl: dslControl as any,
        checkpoint: checkpointControl as any,
        entity: entityRulesRuntime as any,
        runner: runnerControl as any,
        mcp: mcpControl as any,
        agent: agentControl as any,
    };
    return {
        router: createWorkspaceRouter(deps),
        tabsControl,
        recordControl,
        dslControl,
        checkpointControl,
        entityRulesRuntime,
        runnerControl,
        mcpControl,
        agentControl,
    };
};

test('an active workspace Activity rejects foreign mutations but keeps the product control plane reachable', async () => {
    const {router, recordControl, dslControl, agentControl} = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const acquired = workspace.activity.acquire({kind: 'recording', phase: 'recording'});
    assert.equal(acquired.ok, true);

    await assert.rejects(
        () => router.handle(stubAction('dsl.run', {workspaceName: 'ws-1'}), workspace),
        (error: unknown) => error instanceof Error && error.message.includes('workspace Activity recording'),
    );
    assert.equal(dslControl.calls.length, 0, 'foreign mutation is rejected at the aggregate boundary');

    await router.handle(stubAction('record.get', {workspaceName: 'ws-1'}), workspace);
    assert.equal(recordControl.calls.length, 1, 'the owning Activity action family remains reachable');

    await router.handle(stubAction('agent.product', {
        workspaceName: 'ws-1',
        payload: {verb: 'workspaceView'},
    }), workspace);
    assert.equal(agentControl.calls.length, 1, 'Workbench control/projection must remain reachable during Activity');
});

test('workspace Activity guard admits each owner family and tab lifecycle only', async () => {
    const cases = [
        {owner: {kind: 'agent' as const, phase: 'active' as const}, allowed: 'agent.status'},
        {owner: {kind: 'run' as const, phase: 'active' as const}, allowed: 'task.run.poll'},
        {owner: {kind: 'recording' as const, phase: 'recording' as const}, allowed: 'record.get'},
        {owner: {kind: 'replay' as const, phase: 'active' as const}, allowed: 'play.stop'},
        {owner: {kind: 'annotate' as const, phase: 'active' as const}, allowed: 'entity_rules.annotator.open'},
        {owner: {kind: 'teach' as const, teachKind: 'demonstration', phase: 'recording' as const}, allowed: 'record.get'},
        {owner: {kind: 'teach' as const, teachKind: 'procedure', phase: 'recording' as const}, allowed: 'checkpoint.record.get'},
    ];

    for (const sample of cases) {
        const {router} = createRouterWithStubs();
        const workspace = createMinimalWorkspace(`ws-${sample.owner.kind}`);
        const acquired = workspace.activity.acquire(sample.owner);
        assert.equal(acquired.ok, true);
        await router.handle(stubAction(sample.allowed, {workspaceName: workspace.name}), workspace);
        await router.handle(stubAction('tab.list', {workspaceName: workspace.name}), workspace);
        await assert.rejects(
            () => router.handle(stubAction('dsl.run', {workspaceName: workspace.name}), workspace),
            /blocked by workspace Activity/,
        );
    }
});

// ---- WorkspaceRouter boundary tests ----

test('tab.list is forwarded to tabsControl', async () => {
    const { router, tabsControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('tab.list', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(tabsControl.calls.length, 1);
    assert.equal(tabsControl.calls[0].action.type, 'tab.list');
});

test('agent.run is forwarded to agentControl', async () => {
    const { router, agentControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('agent.run', { workspaceName: 'ws-1', payload: { prompt: 'test' } });

    await router.handle(action, workspace);
    assert.equal(agentControl.calls.length, 1);
    assert.equal(agentControl.calls[0].action.type, 'agent.run');
});

test('mcp.start is forwarded to mcpControl', async () => {
    const { router, mcpControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('mcp.start', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(mcpControl.calls.length, 1);
    assert.equal(mcpControl.calls[0].action.type, 'mcp.start');
});

test('mcp.stop is forwarded to mcpControl', async () => {
    const { router, mcpControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('mcp.stop', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(mcpControl.calls.length, 1);
});

test('mcp.status is forwarded to mcpControl', async () => {
    const { router, mcpControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('mcp.status', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(mcpControl.calls.length, 1);
});

test('WorkspaceRouter does not handle tab.init', async () => {
    const { router, tabsControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('tab.init', { workspaceName: 'ws-1' });

    // Router forwards tab.init to tabsControl (prefix forwarding), but
    // real TabsControl rejects it (tested separately).
    const result = await router.handle(action, workspace);
    assert.equal(tabsControl.calls.length, 1);
    assert.equal(tabsControl.calls[0].action.type, 'tab.init');
    assert.equal(result.reply.type, 'tab.init.result');
});

test('TabsControl rejects tab.init', async () => {
    const tabsControl = createTabsControl({
        recordingState: createTestRecordingState(),
        navDedupeWindowMs: 1200,
        activity: createWorkspaceActivityCoordinator({workspaceId: 'ws-1'}),
    });
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('tab.init', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => tabsControl.handle(action, workspace),
        /unsupported tab action/,
    );
});

test('WorkspaceRouter does not handle workspace.setActive', async () => {
    const { router } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('workspace.setActive', {
        workspaceName: 'ws-1',
        payload: { workspaceName: 'ws-1' },
    });

    await assert.rejects(
        () => router.handle(action, workspace),
        /unsupported action/,
    );
});

test('WorkspaceRouter does not handle workspace.save', async () => {
    const { router } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('workspace.save', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => router.handle(action, workspace),
        /unsupported action/,
    );
});

test('WorkspaceRouter does not handle workspace.restore', async () => {
    const { router } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('workspace.restore', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => router.handle(action, workspace),
        /unsupported action/,
    );
});

test('WorkspaceRouter does not handle workflow.status', async () => {
    const { router } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('workflow.status', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => router.handle(action, workspace),
        /unsupported action/,
    );
});

test('WorkspaceRouter does not parse tab payload', async () => {
    const { router, tabsControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('tab.report', {
        workspaceName: 'ws-1',
        payload: { tabName: 'tab-1', url: 'https://example.com' },
    });

    await router.handle(action, workspace);
    assert.equal(tabsControl.calls.length, 1);
    // Router forwarded the action; it didn't parse the payload itself
    assert.equal((tabsControl.calls[0].action.payload as Record<string, unknown>).tabName, 'tab-1');
});

test('WorkspaceRouter does not construct mcp reply', async () => {
    const { router, mcpControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('mcp.status', { workspaceName: 'ws-1' });

    const result = await router.handle(action, workspace);
    // Router forwarded to mcpControl; the reply was constructed by the stub
    assert.equal(mcpControl.calls.length, 1);
    assert.equal(result.reply.type, 'mcp.status.result');
});

test('record.* is forwarded to recordControl', async () => {
    const { router, recordControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('record.start', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(recordControl.calls.length, 1);
});

test('play.* is forwarded to recordControl', async () => {
    const { router, recordControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('play.start', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(recordControl.calls.length, 1);
});

test('WorkspaceRouter does not handle workflow.saveAs', async () => {
    const { router } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('workflow.saveAs', { workspaceName: 'ws-1', payload: { targetName: 'ws-2' } });

    await assert.rejects(
        () => router.handle(action, workspace),
        /unsupported action/,
    );
});

test('dsl.* is forwarded to dslControl', async () => {
    const { router, dslControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('dsl.get', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(dslControl.calls.length, 1);
});

test('checkpoint.* is forwarded to checkpointControl', async () => {
    const { router, checkpointControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('checkpoint.list', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(checkpointControl.calls.length, 1);
});


test('task.run.* is forwarded to runnerControl', async () => {
    const { router, runnerControl } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('task.run.start', { workspaceName: 'ws-1' });

    await router.handle(action, workspace);
    assert.equal(runnerControl.calls.length, 1);
});

test('unknown action returns unsupported action', async () => {
    const { router } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('unknown.action', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => router.handle(action, workspace),
        /unsupported action/,
    );
});

// ---- TabsControl boundary tests ----
import {createTabsControl} from '@rpa/workspace/tabs';
import {createWorkspaceTabs} from '@rpa/workspace/tabs';
import { createTestRecordingState } from '../../helpers/recording_state';

test('TabsControl handles tab.list', async () => {
    const tabsControl = createTabsControl({
        recordingState: createTestRecordingState(),
        navDedupeWindowMs: 1200,
        activity: createWorkspaceActivityCoordinator({workspaceId: 'ws-1'}),
    });
    const tabs = createWorkspaceTabs({
        awaitPageBinding: async () => {throw new Error('not implemented');},
        createPageBinding: async () => {throw new Error('not implemented');},
    });
    const workspace = {
        name: 'ws-1',
        tabs,
    } as RuntimeWorkspace;
    const action = stubAction('tab.list', { workspaceName: 'ws-1' });

    const result = await tabsControl.handle(action, workspace);
    const payload = result.reply.payload as Record<string, unknown>;
    assert.equal(payload.workspaceName, 'ws-1');
    assert.ok(Array.isArray(payload.tabs));
});

test('TabsControl tab.activated sets tab active', async () => {
    const tabsControl = createTabsControl({
        recordingState: createTestRecordingState(),
        navDedupeWindowMs: 1200,
        activity: createWorkspaceActivityCoordinator({workspaceId: 'ws-1'}),
    });
    const tabs = createWorkspaceTabs({
        awaitPageBinding: async () => ({ url: () => 'about:blank', isClosed: () => false } as any),
        createPageBinding: async () => ({ url: () => 'about:blank', isClosed: () => false } as any),
    });
    tabs.createTab({ tabName: 'a' });
    const workspace = {
        name: 'ws-1',
        tabs,
    } as RuntimeWorkspace;
    const action = stubAction('tab.activated', { workspaceName: 'ws-1', payload: { tabName: 'a' } });

    const result = await tabsControl.handle(action, workspace);
    assert.equal(result.reply.type, 'tab.activated.result');
    assert.equal(workspace.tabs.getActiveTab()?.runtimeTabId, 'a');
});

test('TabsControl ignores browser activation echoes while Replay owns active-tab state', async () => {
    const tabsControl = createTabsControl({
        recordingState: createTestRecordingState(),
        navDedupeWindowMs: 1200,
        activity: createWorkspaceActivityCoordinator({workspaceId: 'ws-1'}),
    });
    const tabs = createWorkspaceTabs({
        awaitPageBinding: async () => ({url: () => 'about:blank', isClosed: () => false} as any),
        createPageBinding: async () => ({url: () => 'about:blank', isClosed: () => false} as any),
    });
    tabs.createTab({tabName: 'replay-owned'});
    tabs.createTab({tabName: 'stale-browser-echo'});
    tabs.setActiveTab('replay-owned');
    const workspace = {
        name: 'ws-1',
        state: 'playing',
        tabs,
    } as RuntimeWorkspace;

    const result = await tabsControl.handle(
        stubAction('tab.activated', {
            workspaceName: 'ws-1',
            payload: {tabName: 'stale-browser-echo', source: 'extension.sw'},
        }),
        workspace,
    );

    assert.equal(workspace.tabs.getActiveTab()?.runtimeTabId, 'replay-owned');
    assert.equal((result.reply.payload as Record<string, unknown>).ignored, 'replay-owned');
});

test('TabsControl tab.reassigned errors on unknown tab', async () => {
    const tabsControl = createTabsControl({
        recordingState: createTestRecordingState(),
        navDedupeWindowMs: 1200,
        activity: createWorkspaceActivityCoordinator({workspaceId: 'ws-1'}),
    });
    const tabs = createWorkspaceTabs({
        awaitPageBinding: async () => ({ url: () => 'about:blank', isClosed: () => false } as any),
        createPageBinding: async () => ({ url: () => 'about:blank', isClosed: () => false } as any),
    });
    const workspace = {
        name: 'ws-1',
        tabs,
    } as RuntimeWorkspace;
    const action = stubAction('tab.reassigned', { workspaceName: 'ws-1', payload: { tabName: 'ghost', source: 'test' } });

    await assert.rejects(
        () => tabsControl.handle(action, workspace),
        /tab not found/,
    );
});

test('TabsControl unknown tab action returns unsupported', async () => {
    const tabsControl = createTabsControl({
        recordingState: createTestRecordingState(),
        navDedupeWindowMs: 1200,
        activity: createWorkspaceActivityCoordinator({workspaceId: 'ws-1'}),
    });
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('tab.unknown', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => tabsControl.handle(action, workspace),
        /unsupported tab action/,
    );
});

test('TabsControl rejects inbound tab.bind', async () => {
    const tabsControl = createTabsControl({
        recordingState: createTestRecordingState(),
        navDedupeWindowMs: 1200,
        activity: createWorkspaceActivityCoordinator({workspaceId: 'ws-1'}),
    });
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('tab.bind', { workspaceName: 'ws-1', payload: { tabName: 't1', chromeTabNo: 1, windowId: 1 } });

    await assert.rejects(
        () => tabsControl.handle(action, workspace),
        /unsupported tab action/,
    );
});

// ---- McpControl boundary tests ----
import {createMcpControl} from '@rpa/mcp/runtime';
import type {WorkspaceService} from '@rpa/executor/runtime';

test('McpControl handles mcp.start', async () => {
    let started = false;
    const service: WorkspaceService = {
        name: 'mcp',
        workspaceName: 'ws-1',
        start: async () => {
            started = true;
            return { serviceName: 'mcp', workspaceName: 'ws-1', port: 1234, status: 'running' };
        },
        stop: async () => ({ serviceName: 'mcp', workspaceName: 'ws-1', status: 'stopped' }),
        status: () => ({ serviceName: 'mcp', workspaceName: 'ws-1', port: null, status: 'stopped' }),
    };
    const mcpControl = createMcpControl(service);
    const workspace = createMinimalWorkspace('ws-1');
    // Replace workspace.executor.mcp with the mcpControl itself so handle can call workspace.executor.mcp.start()
    (workspace.executor as any).mcp = mcpControl;
    const action = stubAction('mcp.start', { workspaceName: 'ws-1' });

    const result = await mcpControl.handle({action, workspace: toExecutorWorkspaceContext(workspace)});
    assert.equal(started, true);
    const payload = result.reply.payload as Record<string, unknown>;
    assert.equal(payload.workspaceName, 'ws-1');
    assert.equal(payload.status, 'running');
});

test('McpControl handles mcp.stop', async () => {
    let stopped = false;
    const service: WorkspaceService = {
        name: 'mcp',
        workspaceName: 'ws-1',
        start: async () => ({ serviceName: 'mcp', workspaceName: 'ws-1', port: 0, status: 'running' }),
        stop: async () => {
            stopped = true;
            return { serviceName: 'mcp', workspaceName: 'ws-1', status: 'stopped' };
        },
        status: () => ({ serviceName: 'mcp', workspaceName: 'ws-1', port: null, status: 'running' }),
    };
    const mcpControl = createMcpControl(service);
    const workspace = createMinimalWorkspace('ws-1');
    (workspace.executor as any).mcp = mcpControl;
    const action = stubAction('mcp.stop', { workspaceName: 'ws-1' });

    const result = await mcpControl.handle({action, workspace: toExecutorWorkspaceContext(workspace)});
    assert.equal(stopped, true);
    const payload = result.reply.payload as Record<string, unknown>;
    assert.equal(payload.status, 'stopped');
});

test('McpControl handles mcp.status', async () => {
    const service: WorkspaceService = {
        name: 'mcp',
        workspaceName: 'ws-1',
        start: async () => ({ serviceName: 'mcp', workspaceName: 'ws-1', port: 0, status: 'running' }),
        stop: async () => ({ serviceName: 'mcp', workspaceName: 'ws-1', status: 'stopped' }),
        status: () => ({ serviceName: 'mcp', workspaceName: 'ws-1', port: 5678, status: 'running' }),
    };
    const mcpControl = createMcpControl(service);
    const workspace = createMinimalWorkspace('ws-1');
    (workspace.executor as any).mcp = mcpControl;
    const action = stubAction('mcp.status', { workspaceName: 'ws-1' });

    const result = await mcpControl.handle({action, workspace: toExecutorWorkspaceContext(workspace)});
    const payload = result.reply.payload as Record<string, unknown>;
    assert.equal(payload.port, 5678);
    assert.equal(payload.status, 'running');
});

test('McpControl unknown mcp action returns unsupported', async () => {
    const service: WorkspaceService = {
        name: 'mcp',
        workspaceName: 'ws-1',
        start: async () => ({ serviceName: 'mcp', workspaceName: 'ws-1', port: 0, status: 'running' }),
        stop: async () => ({ serviceName: 'mcp', workspaceName: 'ws-1', status: 'stopped' }),
        status: () => ({ serviceName: 'mcp', workspaceName: 'ws-1', port: null, status: 'stopped' }),
    };
    const mcpControl = createMcpControl(service);
    const workspace = createMinimalWorkspace('ws-1');
    (workspace.executor as any).mcp = mcpControl;
    const action = stubAction('mcp.unknown', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => mcpControl.handle({action, workspace: toExecutorWorkspaceContext(workspace)}),
        /unsupported mcp action/,
    );
});

// ---- Router does not handle control actions ----

test('WorkspaceRouter does not handle workspace.list', async () => {
    const { router } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('workspace.list', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => router.handle(action, workspace),
        /unsupported action/,
    );
});

test('WorkspaceRouter does not handle workflow.create', async () => {
    const { router } = createRouterWithStubs();
    const workspace = createMinimalWorkspace('ws-1');
    const action = stubAction('workflow.create', { workspaceName: 'ws-1' });

    await assert.rejects(
        () => router.handle(action, workspace),
        /unsupported action/,
    );
});

// ---- Router source discipline ----

test('WorkspaceRouter source has prefix-forwarder discipline comment', () => {
    const src = fs.readFileSync(
        path.resolve(process.cwd(), '../../packages/agent/workspace/src/aggregate/router.ts'),
        'utf-8',
    );
    assert.ok(src.includes('prefix-only forwarder'));
    assert.ok(src.includes('MUST NOT parse domain payloads'));
    assert.ok(src.includes('MUST NOT construct domain business replies'));
});
