import test from 'node:test';
import assert from 'node:assert/strict';
import type {Action} from '@rpa/shared/action';
import {
    createFloatingController,
    type FloatingControllerDeps,
    type FloatingEntityRulesMountOptions,
    type FloatingUIOptions,
} from '../panels/floating/controller.js';

const flush = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
};

const result = (type: string, payload: Record<string, unknown>): Action => ({
    v: 1,
    id: `${type}-result`,
    type: `${type}.result`,
    payload,
});

const options = (onAction: FloatingUIOptions['onAction']): FloatingUIOptions => ({
    tabName: 'page-tab',
    workspaceName: 'page-workspace',
    onAction,
});

test('page rule actions use the page workspace while panel actions use the active workspace', async () => {
    const calls: Array<{type: string; address?: {workspaceName?: string}}> = [];
    let entityOptions: FloatingEntityRulesMountOptions | null = null;
    let closed = 0;
    let pageChanges = 0;
    const deps: FloatingControllerDeps = {
        mountCheckpointRecorderUI: () => ({
            setVisible: () => undefined,
            onPageChanged: () => {pageChanges += 1;},
            unmount: () => undefined,
        }),
        mountEntityRulesBrowserUI: (next) => {
            entityOptions = next;
            return {
                setVisible: () => undefined,
                refresh: async () => {await next.sendAction('entity_rules.list');},
                close: async () => {closed += 1;},
                unmount: () => undefined,
            };
        },
    };
    const controller = createFloatingController(options(async (type, _payload, address) => {
        calls.push({type, address});
        if (type === 'workspace.list') {
            return result(type, {
                workspaces: [
                    {workspaceName: 'page-workspace', tabCount: 1},
                    {workspaceName: 'debug-workspace', tabCount: 0},
                ],
                activeWorkspaceName: 'debug-workspace',
            });
        }
        return result(type, {tabs: [], profiles: [], rules: []});
    }), deps);
    try {
        controller.mountSubPanels({
            checkpointLaunchers: 'checkpoint-launchers',
            checkpointSurface: 'checkpoint-surface',
            entityRulesLaunchers: 'entity-launchers',
            entityRulesSurface: 'entity-surface',
            pageUrl: () => 'https://example.test/orders',
        });
        await flush();
        controller.scheduleRefresh();
        await flush();
        assert.ok(entityOptions);
        const firstRuleCall = calls.findLast((call) => call.type === 'entity_rules.list');
        assert.deepEqual(firstRuleCall?.address, {workspaceName: 'page-workspace'});
        const firstTabCall = calls.findLast((call) => call.type === 'tab.list');
        assert.deepEqual(firstTabCall?.address, {workspaceName: 'debug-workspace'});

        controller.onPageChanged();
        controller.setPageWorkspace('rebound-workspace');
        await entityOptions.sendAction('entity_rules.list');
        const reboundRuleCall = calls.findLast((call) => call.type === 'entity_rules.list');
        assert.deepEqual(reboundRuleCall?.address, {workspaceName: 'rebound-workspace'});
        assert.equal(closed, 1);
        assert.equal(pageChanges, 1);
    } finally {
        controller.unmount();
    }
});

test('controller keeps page workspace actions independent from active workspace changes', async () => {
    const calls: Array<{type: string; address?: {workspaceName?: string}}> = [];
    let entityOptions: FloatingEntityRulesMountOptions | null = null;
    const deps: FloatingControllerDeps = {
        mountCheckpointRecorderUI: () => ({setVisible: () => undefined, onPageChanged: () => undefined, unmount: () => undefined}),
        mountEntityRulesBrowserUI: (next) => {
            entityOptions = next;
            return {setVisible: () => undefined, refresh: async () => undefined, close: async () => undefined, unmount: () => undefined};
        },
    };
    const controller = createFloatingController(options(async (type, payload, address) => {
        calls.push({type, address});
        if (type === 'workspace.list') {
            return result(type, {workspaces: [{workspaceName: 'page-workspace', tabCount: 1}], activeWorkspaceName: 'other-workspace'});
        }
        if (type === 'workspace.setActive') {
            return result(type, {workspaceName: payload?.workspaceName});
        }
        return result(type, {tabs: []});
    }), deps);
    try {
        controller.mountSubPanels({
            checkpointLaunchers: 'checkpoint-launchers',
            checkpointSurface: 'checkpoint-surface',
            entityRulesLaunchers: 'entity-launchers',
            entityRulesSurface: 'entity-surface',
            pageUrl: () => 'https://example.test/orders',
        });
        await flush();
        await controller.actions.selectWorkspace('other-workspace');
        assert.equal(controller.view.activeWorkspaceName, 'other-workspace');
        assert.ok(entityOptions);
        await entityOptions.sendAction('entity_rules.list');
        const ruleCall = calls.findLast((call) => call.type === 'entity_rules.list');
        assert.deepEqual(ruleCall?.address, {workspaceName: 'page-workspace'});
        const workspaceCall = calls.findLast((call) => call.type === 'workspace.setActive');
        assert.deepEqual(workspaceCall?.address, undefined);
    } finally {
        controller.unmount();
    }
});
