import assert from 'node:assert/strict';
import test from 'node:test';
import {
    DEFAULT_COMPACT_SNAPSHOT_MAX_CHARS,
    formatCompactBrowserSnapshot,
    parseCompactSnapshotHeader,
} from './snapshot_text';

const baseActivity = {
    hiddenByStyle: false,
    inert: false,
    ariaExposed: true,
    selfHasBox: true,
    subtreeActive: true,
    rendered: true,
};

const makeNode = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    nodeId: 'obs:n1',
    scopeId: 'scope:main',
    tag: 'div',
    role: 'generic',
    activity: baseActivity,
    identity: {backendNodeId: '101', runtimeIdentityToken: 'rt-101'},
    controlIds: [],
    componentIds: [],
    children: [],
    ...overrides,
});

const makeProjection = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    schemaVersion: 2,
    meta: {
        snapshotId: 'projection:epoch-1:3:abc',
        pageEpoch: 'epoch-1',
        captureRevision: 3,
        pageUrl: 'https://example.test/checkout',
        refreshReason: 'initial',
        mode: 'full',
        viewMode: 'interaction',
        containNodeIds: ['obs:root'],
        depth: -1,
        filterSignature: '{}',
        totalNodeCount: 20,
        includedNodeCount: 10,
        changedNodeCount: 0,
        changedComponentIds: [],
        removedNodeKeys: [],
        ...(overrides.meta as Record<string, unknown> | undefined),
    },
    roots: overrides.roots ?? [],
    components: overrides.components ?? {forms: [], tables: []},
    semantics: overrides.semantics ?? [],
    collections: overrides.collections ?? [],
    diagnostics: overrides.diagnostics ?? [],
});

test('formatCompactBrowserSnapshot returns null for non-V2 or failed payloads', () => {
    assert.equal(formatCompactBrowserSnapshot(null), null);
    assert.equal(formatCompactBrowserSnapshot('plain'), null);
    assert.equal(formatCompactBrowserSnapshot({nodeId: 'root', children: []}), null);
    assert.equal(formatCompactBrowserSnapshot({schemaVersion: 1, meta: {}}), null);
    assert.equal(formatCompactBrowserSnapshot({schemaVersion: 2}), null);
    assert.equal(formatCompactBrowserSnapshot({
        ok: true,
        results: [{stepId: 's1', ok: true, data: {nodeId: 'root', role: 'button'}}],
    }), null);
    assert.equal(formatCompactBrowserSnapshot({
        ok: false,
        results: [{stepId: 's1', ok: true, data: makeProjection()}],
    }), null);
});

test('formatCompactBrowserSnapshot unwraps AgentToolHandlerResult, raw SnapshotProjection, and diff wrapper', () => {
    const projection = makeProjection({
        roots: [makeNode({nodeId: 'obs:btn-1', tag: 'button', role: 'button', name: 'Save'})],
        meta: {totalNodeCount: 1, includedNodeCount: 1},
    });

    const fromWrapped = formatCompactBrowserSnapshot({
        ok: true,
        results: [{stepId: 's1', ok: true, data: projection}],
    });
    const fromRaw = formatCompactBrowserSnapshot(projection);
    const fromDiffWrapper = formatCompactBrowserSnapshot({mode: 'full', projection});

    assert.ok(fromWrapped);
    assert.equal(fromWrapped, fromRaw);
    assert.equal(fromWrapped, fromDiffWrapper);
    assert.equal(
        fromWrapped.split('\n')[0],
        '[snapshot pageEpoch=epoch-1 rev=3 mode=interaction url="https://example.test/checkout" nodes=1/1]',
    );
});

test('formatCompactBrowserSnapshot collapses pure layout scaffolding and preserves indentation', () => {
    const projection = makeProjection({
        meta: {totalNodeCount: 8, includedNodeCount: 8},
        roots: [
            makeNode({
                nodeId: 'obs:html-wrap',
                tag: 'div',
                role: 'generic',
                contentRef: 'v2-content:epoch-1:obs%3Ahtml-wrap',
                componentIds: ['form-1'],
                children: [
                    makeNode({
                        nodeId: 'obs:main',
                        tag: 'main',
                        role: 'main',
                        children: [
                            makeNode({
                                nodeId: 'obs:layout-1',
                                tag: 'div',
                                role: 'presentation',
                                children: [
                                    makeNode({
                                        nodeId: 'obs:layout-2',
                                        tag: 'span',
                                        role: 'none',
                                        contentRef: 'v2-content:epoch-1:obs%3Alayout-2',
                                        children: [
                                            makeNode({
                                                nodeId: 'obs:btn-submit',
                                                tag: 'button',
                                                role: 'button',
                                                name: 'Place Order',
                                                text: 'Place Order',
                                            }),
                                        ],
                                    }),
                                ],
                            }),
                            makeNode({
                                nodeId: 'obs:price',
                                tag: 'span',
                                role: 'generic',
                                text: '$49.99',
                            }),
                        ],
                    }),
                ],
            }),
        ],
    });

    const text = formatCompactBrowserSnapshot(projection);
    assert.ok(text);
    const lines = text.split('\n');
    assert.equal(lines[1], 'main [obs:main]');
    assert.equal(lines[2], '  button "Place Order" [obs:btn-submit]');
    assert.equal(lines[3], '  span [obs:price] text="$49.99"');
    assert.equal(text.includes('obs:html-wrap'), false);
    assert.equal(text.includes('obs:layout-1'), false);
    assert.equal(text.includes('obs:layout-2'), false);
});

test('formatCompactBrowserSnapshot renders control states, attributes, deduplicated text, and contentRef', () => {
    const projection = makeProjection({
        meta: {totalNodeCount: 12, includedNodeCount: 12},
        semantics: [
            {
                id: 'bind-1',
                profileName: 'shop',
                origin: 'rule',
                disposition: 'accepted',
                status: 'bound',
                domain: 'checkout',
                nodeIds: ['obs:email', 'obs:submit'],
                componentIds: ['form-checkout'],
                annotation: {businessTag: 'checkout.customer_email', kind: 'field'},
            },
        ],
        roots: [
            makeNode({
                nodeId: 'obs:form',
                tag: 'form',
                role: 'form',
                children: [
                    makeNode({
                        nodeId: 'obs:email',
                        tag: 'input',
                        role: 'textbox',
                        name: 'Email',
                        attributes: {type: 'email', placeholder: 'alice@example.test'},
                        runtimeState: {stateId: 'st1', value: ''},
                        controlIds: ['control:text_input:obs:email'],
                        contentRef: 'v2-content:epoch-1:obs%3Aemail',
                    }),
                    makeNode({
                        nodeId: 'obs:note',
                        tag: 'input',
                        role: 'textbox',
                        name: 'Note',
                        attributes: {placeholder: 'Enter note'},
                        runtimeState: {stateId: 'st2', value: 'v'.repeat(100), readonly: 'true'},
                    }),
                    makeNode({
                        nodeId: 'obs:agree',
                        tag: 'input',
                        role: 'checkbox',
                        name: 'Accept Terms',
                        runtimeState: {stateId: 'st3', checked: 'true'},
                    }),
                    makeNode({
                        nodeId: 'obs:optin',
                        tag: 'input',
                        role: 'switch',
                        name: 'Newsletter',
                        runtimeState: {stateId: 'st4', checked: 'false', disabled: 'true'},
                    }),
                    makeNode({
                        nodeId: 'obs:country',
                        tag: 'select',
                        role: 'combobox',
                        name: 'Country',
                        controlIds: ['control:native_select:obs:country'],
                        runtimeState: {stateId: 'st5', value: 'US', ariaExpanded: 'false'},
                        children: [
                            makeNode({
                                nodeId: 'obs:opt-us',
                                tag: 'option',
                                role: 'option',
                                name: 'United States',
                                text: 'United States',
                                runtimeState: {stateId: 'st6', selected: 'true'},
                            }),
                        ],
                    }),
                    makeNode({
                        nodeId: 'obs:custom-sel',
                        tag: 'div',
                        role: 'combobox',
                        name: 'Priority',
                        controlIds: ['control:custom_select:obs:custom-sel'],
                        runtimeState: {stateId: 'st7', popupSelectedText: 'High', ariaExpanded: 'true'},
                    }),
                    makeNode({
                        nodeId: 'obs:radios',
                        tag: 'div',
                        role: 'radiogroup',
                        name: 'Shipping',
                        controlIds: ['control:radio_group:obs:radios'],
                    }),
                    makeNode({
                        nodeId: 'obs:docs-link',
                        tag: 'a',
                        role: 'link',
                        name: 'Policy',
                        text: 'Policy',
                        attributes: {href: 'https://example.test/policy'},
                    }),
                    makeNode({
                        nodeId: 'obs:bad-link',
                        tag: 'a',
                        role: 'link',
                        name: 'Open',
                        attributes: {href: 'javascript:void(0)'},
                    }),
                    makeNode({
                        nodeId: 'obs:err',
                        tag: 'div',
                        role: 'alert',
                        name: 'Error',
                        text: 'Payment method required',
                    }),
                    makeNode({
                        nodeId: 'obs:submit',
                        tag: 'button',
                        role: 'button',
                        name: 'Submit',
                        text: 'Submit',
                    }),
                ],
            }),
        ],
    });

    const text = formatCompactBrowserSnapshot(projection);
    assert.ok(text);
    assert.match(text, /textbox "Email" \[obs:email\] placeholder="alice@example\.test" entity=checkout\.customer_email contentRef=v2-content:epoch-1:obs%3Aemail/u);
    assert.match(text, /textbox "Note" \[obs:note\] val="v{79}…" readonly/u);
    assert.equal(text.includes('placeholder="Enter note"'), false, 'placeholder omitted when value is non-empty');
    assert.match(text, /checkbox "Accept Terms" \[obs:agree\] checked=true/u);
    assert.match(text, /switch "Newsletter" \[obs:optin\] checked=false disabled/u);
    assert.match(text, /combobox "Country" \[obs:country\] val="US" selected="United States" expanded=false control=native_select/u);
    assert.match(text, /option "United States" \[obs:opt-us\] selected=true/u);
    assert.match(text, /combobox "Priority" \[obs:custom-sel\] selected="High" expanded=true control=custom_select/u);
    assert.match(text, /radiogroup "Shipping" \[obs:radios\] control=radio_group/u);
    assert.match(text, /link "Policy" \[obs:docs-link\] href="https:\/\/example\.test\/policy"/u);
    assert.equal(text.includes('javascript:void(0)'), false);
    assert.match(text, /alert "Error" \[obs:err\] text="Payment method required"/u);
    assert.equal(text.includes('text="Submit"'), false, 'text duplicated from name is omitted');
});

test('formatCompactBrowserSnapshot appends forms, tables, entities summaries, diff metadata, and omitted hint', () => {
    const projection = makeProjection({
        meta: {
            mode: 'diff',
            viewMode: 'interaction',
            totalNodeCount: 50,
            includedNodeCount: 5,
            changedNodeCount: 2,
            removedNodeKeys: ['backend:99'],
        },
        roots: [makeNode({nodeId: 'obs:btn-1', tag: 'button', role: 'button', name: 'Approve'})],
        components: {
            forms: [
                {
                    id: 'form-orders',
                    rootNodeId: 'obs:form-1',
                    status: 'complete',
                    boundaryKind: 'form',
                    fields: [{id: 'f1', anchorNodeId: 'obs:in-1', controlIds: [], status: 'ok', labelNodeIds: [], errorNodeIds: []}],
                    actions: [{id: 'a1', nodeId: 'obs:btn-1', controlId: 'c1', structuralRole: 'submit'}],
                    groups: [],
                    geometry: [],
                    validation: {ok: true, diagnosticCount: 0},
                },
            ],
            tables: [
                {
                    id: 'table-orders',
                    rootNodeId: 'obs:tbl-1',
                    status: 'complete',
                    columns: [
                        {id: 'col-1', index: 0, name: 'Order ID', sourceNodeIds: []},
                        {id: 'col-2', index: 1, name: 'Status', sourceNodeIds: []},
                    ],
                    rows: [{id: 'r1', nodeId: 'obs:r1', index: 0, cells: []}],
                    rowCollection: {kind: 'table-rows', collectionId: 'table-orders', total: 25, included: 1, omitted: 24, policy: 'interaction-context'},
                    controlSlots: [],
                    rowExceptions: [],
                    geometry: [],
                    validation: {ok: true, diagnosticCount: 0},
                },
            ],
        },
        semantics: [
            {
                id: 'sem-1',
                profileName: 'orders',
                origin: 'rule',
                disposition: 'accepted',
                status: 'bound',
                domain: 'orders',
                nodeIds: ['obs:btn-1'],
                componentIds: ['form-orders'],
                annotation: {businessTag: 'orders.approve', kind: 'action'},
            },
        ],
        collections: [
            {kind: 'nodes', collectionId: 'observation.nodes', total: 50, included: 5, omitted: 45, policy: 'diff'},
        ],
    });

    const text = formatCompactBrowserSnapshot(projection);
    assert.ok(text);
    const lines = text.split('\n');
    assert.equal(
        lines[0],
        '[snapshot pageEpoch=epoch-1 rev=3 mode=interaction url="https://example.test/checkout" nodes=5/50 diff=true changed=2]',
    );
    assert.ok(lines.includes('[removed 1] backend:99'));
    assert.ok(lines.includes('[forms] form-orders [obs:form-1] fields=1 actions=1(submit:[obs:btn-1])'));
    assert.ok(lines.includes('[tables] table-orders [obs:tbl-1] cols=["Order ID","Status"] rows=1/25'));
    assert.ok(lines.includes('[entities] orders.approve kind=action nodes=[obs:btn-1]'));
    assert.ok(lines.includes('[hint: use contain="<nodeId>" or filter={role,text} to inspect a specific region]'));
});

test('formatCompactBrowserSnapshot enforces maxVisibleChars cleanly at line boundaries', () => {
    const items = Array.from({length: 200}, (_, index) => makeNode({
        nodeId: `obs:btn-${String(index)}`,
        tag: 'button',
        role: 'button',
        name: `Action Button Number ${String(index)}`,
    }));
    const projection = makeProjection({
        meta: {totalNodeCount: 200, includedNodeCount: 200},
        roots: [makeNode({nodeId: 'obs:main', tag: 'main', role: 'main', children: items})],
    });

    const capped = formatCompactBrowserSnapshot(projection, 800);
    assert.ok(capped);
    assert.ok(capped.length <= 800, `expected <= 800 chars, got ${String(capped.length)}`);
    assert.match(capped, /\n\[\.\.\. truncated \d+ lines \(\d+ chars omitted\); narrow with contain="<nodeId>" or filter=\{role,text\}\]$/u);

    const parsedHeader = parseCompactSnapshotHeader(capped);
    assert.deepEqual(parsedHeader, {
        pageEpoch: 'epoch-1',
        captureRevision: 3,
        mode: 'interaction',
        url: 'https://example.test/checkout',
    });
});

test('parseCompactSnapshotHeader handles URLs containing query parameters and brackets', () => {
    const header = '[snapshot pageEpoch=ep-42 rev=17 mode=overview url="https://example.test/items?mode=grid&rev=99&filter[0]=open" nodes=12/100 diff=true changed=3]\nmain [obs:m1]';
    assert.deepEqual(parseCompactSnapshotHeader(header), {
        pageEpoch: 'ep-42',
        captureRevision: 17,
        mode: 'overview',
        url: 'https://example.test/items?mode=grid&rev=99&filter[0]=open',
    });
    assert.equal(parseCompactSnapshotHeader('not a snapshot header'), null);
});

test('formatCompactBrowserSnapshot achieves >80% size reduction on a large realistic Snapshot V2 DOM', () => {
    const rows = Array.from({length: 120}, (_, index) => {
        const idx = String(index);
        return makeNode({
            nodeId: `obs:row-wrap-${idx}`,
            tag: 'div',
            role: 'generic',
            attributes: {
                class: 'ant-row ant-form-item-wrapper css-123456 layout-container',
                'data-testid': `row-wrapper-${idx}`,
                style: 'display: flex; flex-direction: row; align-items: center;',
            },
            contentRef: `v2-content:epoch-1:obs%3Arow-wrap-${idx}`,
            componentIds: ['form-main'],
            geometry: [{rect: {x: 10, y: index * 40, width: 600, height: 36}, space: 'top-css-viewport', scopeId: 'scope:main', captureRevision: 3, source: 'dom-snapshot'}],
            children: [
                makeNode({
                    nodeId: `obs:inner-wrap-${idx}`,
                    tag: 'div',
                    role: 'presentation',
                    attributes: {class: 'ant-form-item-control-input-content'},
                    contentRef: `v2-content:epoch-1:obs%3Ainner-wrap-${idx}`,
                    componentIds: ['form-main'],
                    children: [
                        makeNode({
                            nodeId: `obs:field-${idx}`,
                            tag: 'input',
                            role: 'textbox',
                            name: `Field ${idx}`,
                            attributes: {
                                class: 'ant-input ant-input-outlined',
                                type: 'text',
                                placeholder: `Enter value ${idx}`,
                                'aria-label': `Field ${idx}`,
                                autocomplete: 'off',
                            },
                            runtimeState: {stateId: `st-${idx}`, tag: 'input', type: 'text', role: 'textbox', value: ''},
                            controlIds: [`control:text_input:obs:field-${idx}`],
                            componentIds: ['form-main'],
                            geometry: [{rect: {x: 20, y: index * 40, width: 240, height: 32}, space: 'top-css-viewport', scopeId: 'scope:main', captureRevision: 3, source: 'dom-snapshot'}],
                        }),
                    ],
                }),
            ],
        });
    });

    const projection = makeProjection({
        meta: {totalNodeCount: 361, includedNodeCount: 361},
        roots: [makeNode({nodeId: 'obs:form-root', tag: 'form', role: 'form', children: rows})],
    });
    const rawJsonSize = JSON.stringify({ok: true, results: [{stepId: 's1', ok: true, data: projection}]}).length;
    const compactText = formatCompactBrowserSnapshot(projection, DEFAULT_COMPACT_SNAPSHOT_MAX_CHARS);
    assert.ok(compactText);
    assert.ok(rawJsonSize > 120_000, `expected >120KB fixture JSON, got ${String(rawJsonSize)}`);
    const reduction = 1 - compactText.length / rawJsonSize;
    assert.ok(
        reduction >= 0.8,
        `expected >=80% reduction, got ${(reduction * 100).toFixed(1)}% (${String(compactText.length)} vs ${String(rawJsonSize)})`,
    );
});
