import assert from 'node:assert/strict';
import test from 'node:test';
import {createFauxCore, fauxAssistantMessage, fauxToolCall, Type} from '@earendil-works/pi-ai';
import type {AgentMessage, AgentTool} from '@earendil-works/pi-agent-core';
import {createReactAgentRunner} from '../../../execution/react/runner';
import {createRetainedControlLoop} from '../../../execution/program/control_loop';
import {COMPACTABLE_SNAPSHOT_MIN_CHARS, compactHistoricalBrowserSnapshots} from './compact';

const makeToolResult = (toolName: string, text: string, toolCallId = `call-${toolName}`): AgentMessage => ({
    role: 'toolResult',
    toolCallId,
    toolName,
    content: [{type: 'text', text}],
    isError: false,
    timestamp: 1000,
} as AgentMessage);

const makeUserMessage = (text: string): AgentMessage => ({
    role: 'user',
    content: [{type: 'text', text}],
    timestamp: 1000,
} as AgentMessage);

const textOf = (message: AgentMessage): string => {
    const content = (message as {content?: Array<{type?: string; text?: string}>}).content ?? [];
    return content.find((block) => block.type === 'text')?.text ?? '';
};

const largeSnapshotJson = (meta: {
    pageUrl?: string;
    url?: string;
    pageEpoch: string | number;
    captureRevision: number;
    mode?: string;
    viewMode?: string;
}, paddingChars = 4000): string => JSON.stringify({
    schemaVersion: 2,
    meta,
    roots: [{nodeId: 'n1', text: 'x'.repeat(paddingChars)}],
});

test('compactHistoricalBrowserSnapshots: preserves the most recent snapshot and compacts earlier large snapshots with metadata', () => {
    const firstText = largeSnapshotJson({
        pageUrl: 'https://example.test/form?step=1',
        pageEpoch: 'epoch-1',
        captureRevision: 2,
        mode: 'full',
        viewMode: 'interaction',
    }, 5000);
    const secondText = largeSnapshotJson({
        pageUrl: 'https://example.test/form?step=2',
        pageEpoch: 'epoch-1',
        captureRevision: 4,
        viewMode: 'interaction',
    }, 5000);
    const latestText = largeSnapshotJson({
        pageUrl: 'https://example.test/form?step=3',
        pageEpoch: 'epoch-2',
        captureRevision: 1,
        viewMode: 'interaction',
    }, 5000);

    const messages: AgentMessage[] = [
        makeUserMessage('Fill out the multi-step form.'),
        makeToolResult('browser.snapshot', firstText, 'snap-1'),
        makeToolResult('browser.snapshot', secondText, 'snap-2'),
        makeToolResult('browser.snapshot', latestText, 'snap-3'),
    ];

    const compacted = compactHistoricalBrowserSnapshots(messages);
    assert.equal(compacted.length, 4);
    assert.equal(textOf(compacted[3]), latestText, 'most recent browser.snapshot must remain untouched');

    const firstSummary = JSON.parse(textOf(compacted[1])) as Record<string, unknown>;
    assert.equal(firstSummary.compacted, true);
    assert.equal(firstSummary.tool, 'browser.snapshot');
    assert.equal(firstSummary.originalChars, firstText.length);
    assert.match(String(firstSummary.note), /browser\.snapshot/);
    assert.deepEqual(firstSummary.meta, {
        url: 'https://example.test/form?step=1',
        pageEpoch: 'epoch-1',
        captureRevision: 2,
        mode: 'interaction',
    });

    const secondSummary = JSON.parse(textOf(compacted[2])) as Record<string, unknown>;
    assert.equal(secondSummary.compacted, true);
    assert.equal(secondSummary.originalChars, secondText.length);
    assert.deepEqual(secondSummary.meta, {
        url: 'https://example.test/form?step=2',
        pageEpoch: 'epoch-1',
        captureRevision: 4,
        mode: 'interaction',
    });
});

test('compactHistoricalBrowserSnapshots: retains latest 4 browser.get_content results for cross-page aggregation and compacts older ones', () => {
    const oldSnap = largeSnapshotJson({url: 'https://example.test/a', pageEpoch: 1, captureRevision: 1, mode: 'read'}, 3000);
    const latestSnap = largeSnapshotJson({url: 'https://example.test/b', pageEpoch: 1, captureRevision: 2, mode: 'read'}, 3000);
    const c1 = JSON.stringify({url: 'https://example.test/doc1', pageEpoch: 'e1', captureRevision: 3, content: '1'.repeat(3000)});
    const c2 = JSON.stringify({url: 'https://example.test/doc2', pageEpoch: 'e1', captureRevision: 4, content: '2'.repeat(3000)});
    const c3 = JSON.stringify({url: 'https://example.test/doc3', pageEpoch: 'e1', captureRevision: 5, content: '3'.repeat(3000)});
    const c4 = JSON.stringify({url: 'https://example.test/doc4', pageEpoch: 'e1', captureRevision: 6, content: '4'.repeat(3000)});
    const c5 = JSON.stringify({url: 'https://example.test/doc5', pageEpoch: 'e1', captureRevision: 7, content: '5'.repeat(3000)});

    const messages: AgentMessage[] = [
        makeToolResult('browser__snapshot', oldSnap, 's1'),
        makeToolResult('browser__get_content', c1, 'c1'),
        makeToolResult('browser.get_content', c2, 'c2'),
        makeToolResult('browser.get_content', c3, 'c3'),
        makeToolResult('browser.snapshot', latestSnap, 's2'),
        makeToolResult('browser.get_content', c4, 'c4'),
        makeToolResult('browser.get_content', c5, 'c5'),
    ];

    const compacted = compactHistoricalBrowserSnapshots(messages);
    const oldSnapSummary = JSON.parse(textOf(compacted[0])) as Record<string, unknown>;
    const oldContentSummary = JSON.parse(textOf(compacted[1])) as Record<string, unknown>;

    assert.equal(oldSnapSummary.compacted, true);
    assert.equal(oldSnapSummary.tool, 'browser.snapshot');
    assert.deepEqual(oldSnapSummary.meta, {
        url: 'https://example.test/a',
        pageEpoch: 1,
        captureRevision: 1,
        mode: 'read',
    });

    assert.equal(oldContentSummary.compacted, true);
    assert.equal(oldContentSummary.tool, 'browser.get_content');
    assert.equal(oldContentSummary.originalChars, c1.length);
    assert.deepEqual(oldContentSummary.meta, {
        url: 'https://example.test/doc1',
        pageEpoch: 'e1',
        captureRevision: 3,
    });

    assert.equal(textOf(compacted[2]), c2, 'recent browser.get_content (2/4) kept intact');
    assert.equal(textOf(compacted[3]), c3, 'recent browser.get_content (3/4) kept intact');
    assert.equal(textOf(compacted[4]), latestSnap, 'latest browser.snapshot kept intact');
    assert.equal(textOf(compacted[5]), c4, 'recent browser.get_content (4/4) kept intact');
    assert.equal(textOf(compacted[6]), c5, 'latest browser.get_content kept intact');
});

test('compactHistoricalBrowserSnapshots: leaves small snapshots (<=1500 chars) and non-snapshot tool results untouched', () => {
    const smallSnap = JSON.stringify({meta: {pageUrl: 'https://example.test', pageEpoch: 'e1', captureRevision: 1}, roots: []});
    assert.ok(smallSnap.length <= COMPACTABLE_SNAPSHOT_MIN_CHARS);
    const latestSnap = largeSnapshotJson({pageUrl: 'https://example.test', pageEpoch: 'e1', captureRevision: 2}, 3000);
    const largeQuery = JSON.stringify({rows: 'q'.repeat(5000)});

    const messages: AgentMessage[] = [
        makeToolResult('browser.snapshot', smallSnap, 'small-snap'),
        makeToolResult('browser.query', largeQuery, 'large-query'),
        makeToolResult('browser.snapshot', latestSnap, 'latest-snap'),
    ];

    const compacted = compactHistoricalBrowserSnapshots(messages);
    assert.equal(textOf(compacted[0]), smallSnap, 'small earlier snapshot is untouched');
    assert.equal(textOf(compacted[1]), largeQuery, 'non-snapshot tool result is untouched');
    assert.equal(textOf(compacted[2]), latestSnap, 'latest snapshot is untouched');
});

test('compactHistoricalBrowserSnapshots: extracts metadata from truncated limit.ts envelopes and plain text without crashing', () => {
    const truncatedEnvelope = JSON.stringify({
        truncated: true,
        reason: 'tool result exceeds model-visible budget',
        originalChars: 112_400,
        content: {
            meta: {
                pageUrl: 'https://example.test/pulls',
                pageEpoch: 'gh-1',
                captureRevision: 7,
                viewMode: 'interaction',
            },
            roots: [{text: 'z'.repeat(2500)}],
        },
    });
    const plainTextSnap = 'raw-text-'.repeat(300);
    const latestSnap = largeSnapshotJson({pageUrl: 'https://example.test/pulls', pageEpoch: 'gh-1', captureRevision: 8}, 2000);

    const compacted = compactHistoricalBrowserSnapshots([
        makeToolResult('browser.snapshot', truncatedEnvelope, 's1'),
        makeToolResult('browser.snapshot', plainTextSnap, 's2'),
        makeToolResult('browser.snapshot', latestSnap, 's3'),
    ]);

    const first = JSON.parse(textOf(compacted[0])) as Record<string, unknown>;
    assert.equal(first.compacted, true);
    assert.equal(first.originalChars, truncatedEnvelope.length);
    assert.deepEqual(first.meta, {
        url: 'https://example.test/pulls',
        pageEpoch: 'gh-1',
        captureRevision: 7,
        mode: 'interaction',
    });

    const second = JSON.parse(textOf(compacted[1])) as Record<string, unknown>;
    assert.equal(second.compacted, true);
    assert.equal(second.originalChars, plainTextSnap.length);
    assert.equal('meta' in second, false);
});

test('compactHistoricalBrowserSnapshots: never mutates the input array or message objects', () => {
    const firstText = largeSnapshotJson({pageUrl: 'https://example.test/1', pageEpoch: 'e1', captureRevision: 1}, 3000);
    const secondText = largeSnapshotJson({pageUrl: 'https://example.test/2', pageEpoch: 'e1', captureRevision: 2}, 3000);

    const firstMsg = makeToolResult('browser.snapshot', firstText, 's1');
    const secondMsg = makeToolResult('browser.snapshot', secondText, 's2');
    Object.freeze((firstMsg as {content: unknown[]}).content[0]);
    Object.freeze((firstMsg as {content: unknown[]}).content);
    Object.freeze(firstMsg);
    Object.freeze((secondMsg as {content: unknown[]}).content[0]);
    Object.freeze((secondMsg as {content: unknown[]}).content);
    Object.freeze(secondMsg);
    const messages = Object.freeze([firstMsg, secondMsg]);

    const snapshotBefore = structuredClone(messages);
    const compacted = compactHistoricalBrowserSnapshots(messages);

    assert.notEqual(compacted, messages);
    assert.notEqual(compacted[0], firstMsg);
    assert.deepEqual(messages, snapshotBefore);
    assert.equal(textOf(firstMsg), firstText);
    assert.equal(JSON.parse(textOf(compacted[0])).compacted, true);
});

test('react runner and program control loop compact historical browser.snapshot turns before context accounting', async () => {
    let callIndex = 0;
    const makeSnapshotTool = (): AgentTool => ({
        name: 'browser.snapshot',
        label: 'browser.snapshot',
        description: 'Inspect page.',
        parameters: Type.Object({}),
        execute: async () => {
            callIndex += 1;
            const text = largeSnapshotJson({
                pageUrl: `https://example.test/step-${String(callIndex)}`,
                pageEpoch: 'e1',
                captureRevision: callIndex,
                viewMode: 'interaction',
            }, 8000);
            return {content: [{type: 'text', text}], details: {ok: true}};
        },
    });

    // 3 turns of 8k snapshots (~24k raw) must fit cleanly inside a 16k budget because earlier snapshots compact
    const fauxReact = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    fauxReact.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.snapshot', {}, {id: 'r-snap-1'})),
        fauxAssistantMessage(fauxToolCall('browser.snapshot', {}, {id: 'r-snap-2'})),
        fauxAssistantMessage(fauxToolCall('browser.snapshot', {}, {id: 'r-snap-3'})),
        fauxAssistantMessage('react-done'),
    ]);
    const reactRunner = createReactAgentRunner({
        tools: [makeSnapshotTool()],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: fauxReact.getModel(), streamFn: fauxReact.streamSimple}
                : null,
        },
        contextBudget: {maxChars: 16_000},
    });
    const reactResult = await reactRunner.run({prompt: 'Inspect 3 times.', provider: 'faux', model: 'baseline'});
    assert.equal(reactResult.text, 'react-done');
    assert.ok((reactResult.trace.context?.peakChars ?? 0) < 16_000);

    callIndex = 0;
    const fauxProgram = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    fauxProgram.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.snapshot', {}, {id: 'p-snap-1'})),
        fauxAssistantMessage(fauxToolCall('browser.snapshot', {}, {id: 'p-snap-2'})),
        fauxAssistantMessage(fauxToolCall('browser.snapshot', {}, {id: 'p-snap-3'})),
        fauxAssistantMessage('program-done'),
    ]);
    const controlLoop = createRetainedControlLoop({
        tools: [makeSnapshotTool()],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: fauxProgram.getModel(), streamFn: fauxProgram.streamSimple}
                : null,
        },
        classifyToolCall: () => 'read',
        readWorldRevision: () => null,
        contextBudget: {maxChars: 16_000},
    });
    const programResult = await controlLoop.run({
        prompt: 'Inspect 3 times.',
        provider: 'faux',
        model: 'baseline',
        systemPrompt: 'Short system prompt.',
    });
    assert.equal(programResult.text, 'program-done');
    assert.ok((programResult.trace.context?.peakChars ?? 0) < 16_000);
});

test('compactHistoricalBrowserSnapshots: independently compacts older large browser.take_screenshot payloads', () => {
    const oldShot = JSON.stringify({url: 'https://example.test/page', data: 'A'.repeat(4000)});
    const latestShot = JSON.stringify({url: 'https://example.test/page', data: 'B'.repeat(4000)});
    const messages: AgentMessage[] = [
        makeToolResult('browser.take_screenshot', oldShot, 'shot-1'),
        makeToolResult('browser__take_screenshot', latestShot, 'shot-2'),
    ];
    const compacted = compactHistoricalBrowserSnapshots(messages);
    const oldSummary = JSON.parse(textOf(compacted[0])) as Record<string, unknown>;
    assert.equal(oldSummary.compacted, true);
    assert.equal(oldSummary.tool, 'browser.take_screenshot');
    assert.equal(oldSummary.originalChars, oldShot.length);
    assert.equal(textOf(compacted[1]), latestShot);
});

test('compactHistoricalBrowserSnapshots: extracts metadata from compact-text browser.snapshot headers while keeping the latest intact', () => {
    const bodyPadding = Array.from({length: 60}, (_, index) => `  button "Action ${String(index)}" [obs:btn-${String(index)}]`).join('\n');
    const firstCompact = `[snapshot pageEpoch=epoch-10 rev=2 mode=interaction url="https://example.test/form?step=1&mode=edit" nodes=60/120]\n${bodyPadding}`;
    const secondCompact = `[snapshot pageEpoch=epoch-10 rev=5 mode=interaction url="https://example.test/form?step=2" nodes=60/120 diff=true changed=4]\n${bodyPadding}`;
    const latestCompact = `[snapshot pageEpoch=epoch-11 rev=1 mode=overview url="https://example.test/done" nodes=60/120]\n${bodyPadding}`;

    assert.ok(firstCompact.length > COMPACTABLE_SNAPSHOT_MIN_CHARS);
    assert.ok(secondCompact.length > COMPACTABLE_SNAPSHOT_MIN_CHARS);

    const messages: AgentMessage[] = [
        makeUserMessage('Submit the form.'),
        makeToolResult('browser.snapshot', firstCompact, 'cs-1'),
        makeToolResult('browser__snapshot', secondCompact, 'cs-2'),
        makeToolResult('browser.snapshot', latestCompact, 'cs-3'),
    ];

    const compacted = compactHistoricalBrowserSnapshots(messages);
    assert.equal(textOf(compacted[3]), latestCompact, 'latest compact snapshot must remain untouched');

    const firstSummary = JSON.parse(textOf(compacted[1])) as Record<string, unknown>;
    assert.equal(firstSummary.compacted, true);
    assert.equal(firstSummary.tool, 'browser.snapshot');
    assert.equal(firstSummary.originalChars, firstCompact.length);
    assert.deepEqual(firstSummary.meta, {
        url: 'https://example.test/form?step=1&mode=edit',
        pageEpoch: 'epoch-10',
        captureRevision: 2,
        mode: 'interaction',
    });

    const secondSummary = JSON.parse(textOf(compacted[2])) as Record<string, unknown>;
    assert.equal(secondSummary.compacted, true);
    assert.equal(secondSummary.tool, 'browser.snapshot');
    assert.equal(secondSummary.originalChars, secondCompact.length);
    assert.deepEqual(secondSummary.meta, {
        url: 'https://example.test/form?step=2',
        pageEpoch: 'epoch-10',
        captureRevision: 5,
        mode: 'interaction',
    });
});
