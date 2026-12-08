import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createAgentBrowserPlanningControlTools,
    createAgentBrowserReadTools,
    createAgentToolsFromHandlers,
} from '@rpa/harness/tools';
import {DEFAULT_TOOL_RESULT_SIZES} from '@rpa/harness/tools';

const toolSource = (names: readonly string[]) => ({
    specs: names.map((name) => ({name, description: `${name} description`, inputSchema: {type: 'object'}})),
    handlers: Object.fromEntries(names.map((name) => [
        name,
        async () => ({ok: true, results: []}),
    ])),
});

test('agent tool adapter preserves schema/description and delegates execution', async () => {
    const calls: unknown[] = [];
    const [tool] = createAgentToolsFromHandlers(
        [{
            name: 'browser.query',
            description: 'Query browser state.',
            inputSchema: {
                type: 'object',
                properties: {value: {type: 'string'}},
                required: ['value'],
            },
        }],
        {
            'browser.query': async (args) => {
                calls.push(args);
                return {ok: true, results: [{stepId: 's1', ok: true, data: {value: 1}}]};
            },
        },
    );

    assert.equal(tool.name, 'browser.query');
    assert.equal(tool.description, 'Query browser state.');
    const result = await tool.execute('call-1', {value: 'x'});
    assert.deepEqual(calls, [{value: 'x'}]);
    assert.deepEqual(result.details, {
        ok: true,
        results: [{stepId: 's1', ok: true, data: {value: 1}}],
    });
    assert.match((result.content[0] as {text: string}).text, /"value":1/);
});

test('agent tool adapter throws useful browser errors so pi marks the tool call failed', async () => {
    const [tool] = createAgentToolsFromHandlers(
        [{name: 'browser.query', description: 'Query.', inputSchema: {type: 'object'}}],
        {
            'browser.query': async () => ({
                ok: false,
                results: [{stepId: 's1', ok: false, error: {code: 'ERR_AMBIGUOUS', message: 'three matches'}}],
                error: {code: 'ERR_AMBIGUOUS', message: 'three matches', details: {count: 3}},
            }),
        },
    );

    await assert.rejects(
        () => tool.execute('call-1', {}),
        (error: unknown) => error instanceof Error
            && error.message.includes('ERR_AMBIGUOUS')
            && error.message.includes('three matches')
            && error.message.includes('count'),
    );
});

test('huge snapshot model-visible content is bounded while details retain the full result', async () => {
    const projection = {
        nodeId: 'root',
        scopeId: 'main',
        tag: 'button',
        role: 'button',
        name: 'root',
        children: Array.from({length: 5000}, (_, index) => ({
            nodeId: `node-${index}`,
            scopeId: 'main',
            tag: 'button',
            role: 'button',
            name: `label-${index}`,
            text: 'synthetic text '.repeat(4),
            children: [],
        })),
    };
    const [tool] = createAgentToolsFromHandlers(
        [{name: 'browser.snapshot', description: 'Inspect.', inputSchema: {type: 'object'}}],
        {
            'browser.snapshot': async () => ({
                ok: true,
                results: [{stepId: 'step-snap', ok: true, data: projection}],
            }),
        },
    );

    const result = await tool.execute('call-1', {});
    const cap = DEFAULT_TOOL_RESULT_SIZES['browser.snapshot']?.maxVisibleChars ?? Infinity;
    const text = (result.content[0] as {text: string}).text;
    assert.ok(text.length <= cap);
    assert.deepEqual(result.details, {
        ok: true,
        results: [{stepId: 'step-snap', ok: true, data: projection}],
    });
    const parsed = JSON.parse(text) as {
        truncated: boolean;
        content: {results: Array<{stepId: string; data: {nodeId: string; children: Array<{nodeId: string}>}}>};
    };
    assert.equal(parsed.truncated, true);
    assert.equal(parsed.content.results[0]?.stepId, 'step-snap');
    assert.equal(parsed.content.results[0]?.data.nodeId, 'root');
    assert.equal(parsed.content.results[0]?.data.children[0]?.nodeId, 'node-0');
});

test('small tool results remain byte-identical in model-visible content', async () => {
    const small = {ok: true, results: [{stepId: 's1', ok: true, data: {count: 3}}]};
    const [tool] = createAgentToolsFromHandlers(
        [{name: 'browser.query', description: 'Query.', inputSchema: {type: 'object'}}],
        {'browser.query': async () => small},
    );
    const result = await tool.execute('call-1', {});
    assert.equal((result.content[0] as {text: string}).text, JSON.stringify(small));
});

test('tool errors with huge nested results stay bounded and identify the failure', async () => {
    const [tool] = createAgentToolsFromHandlers(
        [{name: 'browser.query', description: 'Query.', inputSchema: {type: 'object'}}],
        {
            'browser.query': async () => ({
                ok: false,
                results: [{stepId: 's1', ok: false, error: {code: 'ERR_HUGE', message: 'huge '.repeat(30_000)}}],
                error: {code: 'ERR_HUGE', message: 'huge '.repeat(30_000)},
            }),
        },
    );

    await assert.rejects(
        () => tool.execute('call-1', {}),
        (error: unknown) => {
            if (!(error instanceof Error)) {return false;}
            const parsed = JSON.parse(error.message) as {truncated: boolean; content: {error: {code: string}}};
            return parsed.truncated === true && parsed.content.error.code === 'ERR_HUGE';
        },
    );
});

test('agent read-tool adapter keeps the read-only surface and applies the default budget', () => {
    const source = toolSource(['browser.snapshot', 'browser.click']);
    const tools = createAgentBrowserReadTools(source.specs, source.handlers);
    assert.ok(tools.length > 0);
    assert.equal(tools.some((tool) => tool.name === 'browser.click'), false);
    assert.equal(tools.some((tool) => tool.name === 'browser.snapshot'), true);
});

test('agent planning controls expose only tab focus switching, never page mutation tools', () => {
    const source = toolSource(['browser.switch_tab', 'browser.click']);
    const tools = createAgentBrowserPlanningControlTools(source.specs, source.handlers);
    assert.deepEqual(tools.map((tool) => tool.name), ['browser.switch_tab']);
    assert.match(tools[0]?.description ?? '', /planning\/control/u);
});

test('createAgentBrowserReadTools formats genuine Snapshot V2 projections as compact semantic text while preserving full details', async () => {
    const receivedParams: unknown[] = [];
    const v2Projection = {
        schemaVersion: 2,
        meta: {
            snapshotId: 'projection:epoch-5:2:abc',
            pageEpoch: 'epoch-5',
            captureRevision: 2,
            pageUrl: 'https://example.test/settings',
            refreshReason: 'initial',
            mode: 'full',
            viewMode: 'interaction',
            containNodeIds: ['obs:root'],
            depth: -1,
            filterSignature: '{}',
            totalNodeCount: 15,
            includedNodeCount: 6,
            changedNodeCount: 0,
            changedComponentIds: [],
            removedNodeKeys: [],
        },
        roots: [
            {
                nodeId: 'obs:wrapper',
                scopeId: 'scope:main',
                tag: 'div',
                role: 'generic',
                activity: {hiddenByStyle: false, inert: false, ariaExposed: true, selfHasBox: true, subtreeActive: true, rendered: true},
                identity: {backendNodeId: '1'},
                controlIds: [],
                componentIds: ['form-settings'],
                children: [
                    {
                        nodeId: 'obs:form',
                        scopeId: 'scope:main',
                        tag: 'form',
                        role: 'form',
                        activity: {hiddenByStyle: false, inert: false, ariaExposed: true, selfHasBox: true, subtreeActive: true, rendered: true},
                        identity: {backendNodeId: '2'},
                        controlIds: [],
                        componentIds: ['form-settings'],
                        children: [
                            {
                                nodeId: 'obs:username',
                                scopeId: 'scope:main',
                                tag: 'input',
                                role: 'textbox',
                                name: 'Username',
                                attributes: {placeholder: 'Enter handle'},
                                runtimeState: {stateId: 'st1', value: 'alice'},
                                activity: {hiddenByStyle: false, inert: false, ariaExposed: true, selfHasBox: true, subtreeActive: true, rendered: true},
                                identity: {backendNodeId: '3'},
                                controlIds: ['control:text_input:obs:username'],
                                componentIds: ['form-settings'],
                                children: [],
                            },
                            {
                                nodeId: 'obs:notify',
                                scopeId: 'scope:main',
                                tag: 'input',
                                role: 'checkbox',
                                name: 'Email alerts',
                                runtimeState: {stateId: 'st2', checked: 'true'},
                                activity: {hiddenByStyle: false, inert: false, ariaExposed: true, selfHasBox: true, subtreeActive: true, rendered: true},
                                identity: {backendNodeId: '4'},
                                controlIds: ['control:checkbox:obs:notify'],
                                componentIds: ['form-settings'],
                                children: [],
                            },
                            {
                                nodeId: 'obs:save',
                                scopeId: 'scope:main',
                                tag: 'button',
                                role: 'button',
                                name: 'Save',
                                text: 'Save',
                                activity: {hiddenByStyle: false, inert: false, ariaExposed: true, selfHasBox: true, subtreeActive: true, rendered: true},
                                identity: {backendNodeId: '5'},
                                controlIds: ['control:button:obs:save'],
                                componentIds: ['form-settings'],
                                children: [],
                            },
                        ],
                    },
                ],
            },
        ],
        components: {
            forms: [{
                id: 'form-settings',
                rootNodeId: 'obs:form',
                status: 'complete',
                boundaryKind: 'form',
                fields: [{id: 'f1', anchorNodeId: 'obs:username', controlIds: ['control:text_input:obs:username'], status: 'ok', labelNodeIds: [], errorNodeIds: []}],
                actions: [{id: 'a1', nodeId: 'obs:save', controlId: 'control:button:obs:save', structuralRole: 'submit'}],
                groups: [],
                geometry: [],
                validation: {ok: true, diagnosticCount: 0},
            }],
            tables: [],
        },
        semantics: [],
        collections: [{kind: 'nodes', collectionId: 'observation.nodes', total: 15, included: 6, omitted: 9, policy: 'interaction-context'}],
        diagnostics: [],
    };
    const rawResponse = {ok: true, results: [{stepId: 's1', ok: true, data: v2Projection}]};
    const [snapshotTool] = createAgentBrowserReadTools(
        [{name: 'browser.snapshot', description: 'Inspect.', inputSchema: {type: 'object'}}],
        {
            'browser.snapshot': async (args) => {
                receivedParams.push(args);
                return rawResponse;
            },
        },
    );

    assert.match(snapshotTool.description, /compact semantic tree/u);
    assert.match(snapshotTool.description, /agent\.execute_program/u);

    const result = await snapshotTool.execute('call-v2', {});
    assert.deepEqual(receivedParams, [{mode: 'interaction'}]);
    assert.deepEqual(result.details, rawResponse, 'full raw details must remain intact');

    const text = (result.content[0] as {text: string}).text;
    assert.match(text, /^\[snapshot pageEpoch=epoch-5 rev=2 mode=interaction url="https:\/\/example\.test\/settings" nodes=6\/15\]/u);
    assert.equal(text.includes('obs:wrapper'), false, 'generic wrapper should be collapsed');
    assert.match(text, /form \[obs:form\]/u);
    assert.match(text, /  textbox "Username" \[obs:username\] val="alice"/u);
    assert.match(text, /  checkbox "Email alerts" \[obs:notify\] checked=true/u);
    assert.match(text, /  button "Save" \[obs:save\]/u);
    assert.match(text, /\[forms\] form-settings \[obs:form\] fields=1 actions=1\(submit:\[obs:save\]\)/u);
});

test('createAgentBrowserReadTools falls back to JSON cleanly for non-V2 synthetic browser.snapshot payloads', async () => {
    const synthetic = {
        ok: true,
        results: [{stepId: 's1', ok: true, data: {nodeId: 'root', tag: 'main', role: 'main', children: []}}],
    };
    const [snapshotTool] = createAgentBrowserReadTools(
        [{name: 'browser.snapshot', description: 'Inspect.', inputSchema: {type: 'object'}}],
        {'browser.snapshot': async () => synthetic},
    );

    const result = await snapshotTool.execute('call-legacy', {});
    const text = (result.content[0] as {text: string}).text;
    assert.deepEqual(JSON.parse(text), synthetic);
    assert.deepEqual(result.details, synthetic);
});
