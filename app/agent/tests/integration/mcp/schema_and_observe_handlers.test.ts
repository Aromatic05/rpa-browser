import test from 'node:test';
import assert from 'node:assert/strict';
import {
    browserCaptureResolveInputSchema,
    browserEntityInputSchema,
    browserQueryInputSchema,
    toolInputJsonSchemas,
} from '@rpa/mcp/schema';
import {createWorkspaceToolHandlers, getToolSpecs} from '@rpa/mcp/runtime';
import type {ExecutorWorkspaceContext as RuntimeWorkspace} from '@rpa/executor/context';
import type {StepUnion} from '@rpa/script/steps';
import {completeRunStepsDeps} from '../../helpers/run_steps_workspace';

test('toolInputJsonSchemas and getToolSpecs expose flat top-level object schemas with zero top-level combinators', () => {
    for (const [toolName, schema] of Object.entries(toolInputJsonSchemas)) {
        const record = schema as Record<string, unknown>;
        assert.equal(record.type, 'object', `${toolName} top-level schema must be type: "object"`);
        assert.equal('oneOf' in record, false, `${toolName} must not have top-level oneOf`);
        assert.equal('anyOf' in record, false, `${toolName} must not have top-level anyOf`);
        assert.equal('allOf' in record, false, `${toolName} must not have top-level allOf`);
    }

    const querySchema = toolInputJsonSchemas['browser.query'] as unknown as {
        properties: {
            target: Record<string, unknown>;
            from: {anyOf: ReadonlyArray<Record<string, unknown>>};
        };
    };
    assert.equal(querySchema.properties.target.type, 'object');
    assert.equal('oneOf' in querySchema.properties.target, false, 'browser.query target must not use oneOf');
    const nodesBranch = querySchema.properties.from.anyOf[2] as {
        properties: {nodes: {items: Record<string, unknown>}};
    };
    assert.equal(nodesBranch.properties.nodes.items.type, 'object');
    assert.equal('oneOf' in nodesBranch.properties.nodes.items, false, 'browser.query from.nodes.items must not use oneOf');

    const allToolNames = new Set(Object.keys(toolInputJsonSchemas));
    for (const spec of getToolSpecs({enabledTools: allToolNames})) {
        assert.equal(spec.inputSchema.type, 'object', `getToolSpecs(${spec.name}) must expose type: "object"`);
        assert.equal('oneOf' in spec.inputSchema, false, `getToolSpecs(${spec.name}) must not have top-level oneOf`);
        assert.equal('anyOf' in spec.inputSchema, false, `getToolSpecs(${spec.name}) must not have top-level anyOf`);
        assert.equal('allOf' in spec.inputSchema, false, `getToolSpecs(${spec.name}) must not have top-level allOf`);
    }
});

test('browser.entity and browser.query keep strict per-op Zod runtime validation despite flat JSON schemas', () => {
    assert.equal(browserEntityInputSchema.safeParse({op: 'list'}).success, true);
    assert.equal(browserEntityInputSchema.safeParse({op: 'get'}).success, false, 'get requires nodeId');
    assert.equal(browserEntityInputSchema.safeParse({op: 'add', nodeId: 'obs:0:1'}).success, false, 'add requires kind');
    assert.equal(browserEntityInputSchema.safeParse({op: 'rename', nodeId: 'obs:0:1'}).success, false, 'rename requires name');

    assert.equal(browserQueryInputSchema.safeParse({from: 'snapshot'}).success, true);
    assert.equal(browserQueryInputSchema.safeParse({op: 'entity', businessTag: 'orders', query: 'table.rowCount'}).success, true);
    assert.equal(browserQueryInputSchema.safeParse({op: 'entity', businessTag: 'orders'}).success, false, 'op=entity requires query');
    assert.equal(
        browserQueryInputSchema.safeParse({
            op: 'entity.target',
            businessTag: 'orders',
            target: {kind: 'form.field'},
        }).success,
        false,
        'form.field target requires fieldKey',
    );
});

test('browser.capture_resolve schema accepts single-target or batch targets and rejects invalid shapes', () => {
    assert.equal(browserCaptureResolveInputSchema.safeParse({nodeId: 'obs:0:1'}).success, true);
    assert.equal(
        browserCaptureResolveInputSchema.safeParse({
            targets: [
                {key: 'zone', role: 'combobox', name: 'Activity zone'},
                {selector: '#submit'},
            ],
        }).success,
        true,
    );
    assert.equal(browserCaptureResolveInputSchema.safeParse({}).success, false);
    assert.equal(browserCaptureResolveInputSchema.safeParse({targets: []}).success, false);
    assert.equal(browserCaptureResolveInputSchema.safeParse({targets: [{key: 'empty'}]}).success, false);

    const jsonProps = toolInputJsonSchemas['browser.capture_resolve'].properties as Record<string, unknown>;
    assert.ok('targets' in jsonProps);
});

test('handleSnapshotWs forwards mode and handleCaptureResolveWs forwards targets to step execution', async () => {
    const dispatchedSteps: StepUnion[] = [];
    const pluginHost = {
        getExecutors: () => ({
            'browser.snapshot': async (step: StepUnion) => {
                dispatchedSteps.push(step);
                return {stepId: step.id, ok: true, data: {view: 'ok'}};
            },
            'browser.capture_resolve': async (step: StepUnion) => {
                dispatchedSteps.push(step);
                return {stepId: step.id, ok: true, data: {mode: 'batch', targets: {}}};
            },
        }),
    };
    const runStepsDeps = completeRunStepsDeps({pluginHost: pluginHost as never}, {
        workspaceName: 'ws-mcp-observe',
        tabName: 'tk-1',
    });
    const baseWorkspace = runStepsDeps.workspace();
    const workspace = {
        ...baseWorkspace,
        name: 'ws-mcp-observe',
        tabs: {
            ...baseWorkspace.tabs,
            hasTab: () => true,
            setActiveTab: () => undefined,
        },
    } as unknown as RuntimeWorkspace;
    const handlers = createWorkspaceToolHandlers({workspace, runStepsDeps});

    const snapshotResult = await handlers['browser.snapshot']({
        mode: 'interaction',
        refresh: true,
        contain: 'obs:0:1',
        depth: 2,
        diff: true,
    });
    assert.equal(snapshotResult.ok, true);
    assert.equal(dispatchedSteps.length, 1);
    assert.equal(dispatchedSteps[0].name, 'browser.snapshot');
    assert.deepEqual(dispatchedSteps[0].args, {
        mode: 'interaction',
        refresh: true,
        contain: 'obs:0:1',
        depth: 2,
        filter: undefined,
        diff: true,
    });

    const batchTargets = [
        {key: 'zone', role: 'combobox', name: 'Activity zone'},
        {key: 'submit', selector: '#submit'},
    ];
    const resolveResult = await handlers['browser.capture_resolve']({
        targets: batchTargets,
        limit: 3,
    });
    assert.equal(resolveResult.ok, true);
    assert.equal(dispatchedSteps.length, 2);
    assert.equal(dispatchedSteps[1].name, 'browser.capture_resolve');
    assert.deepEqual(dispatchedSteps[1].args, {
        nodeId: undefined,
        selector: undefined,
        text: undefined,
        role: undefined,
        name: undefined,
        limit: 3,
        targets: batchTargets,
    });
});
