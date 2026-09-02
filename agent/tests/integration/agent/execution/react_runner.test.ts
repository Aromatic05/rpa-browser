import test from 'node:test';
import assert from 'node:assert/strict';
import {createFauxCore, fauxAssistantMessage, fauxToolCall, Type} from '@earendil-works/pi-ai';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import {createReactAgentRunner} from '../../../../src/agent/execution/react_runner';

const listTabsTool: AgentTool = {
    name: 'browser.list_tabs',
    label: 'browser.list_tabs',
    description: 'List tabs.',
    parameters: Type.Object({}),
    execute: async () => ({content: [{type: 'text', text: '1'}], details: {ok: true}}),
};

test('react runner composes model, tools and trace without depending on MCP runtime', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.list_tabs', {})),
        fauxAssistantMessage('There is one tab.'),
    ]);
    const runner = createReactAgentRunner({
        tools: [listTabsTool],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn: faux.streamSimple}
                : null,
        },
    });

    const result = await runner.run({
        prompt: 'How many tabs are open?',
        provider: 'faux',
        model: 'baseline',
    });

    assert.equal(result.text, 'There is one tab.');
    assert.equal(result.trace.metrics.toolCalls, 1);
    assert.equal(result.trace.metrics.readCalls, 1);
    assert.equal(result.trace.metrics.effectCalls, 0);
});

test('one long-horizon run reuses its growing prompt prefix instead of issuing isolated micro-runs', async () => {
    const faux = createFauxCore({api: 'faux', provider: 'faux', models: [{id: 'baseline'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 1})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 2})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 3})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 4})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 5})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 6})),
        fauxAssistantMessage('verified and complete'),
    ]);
    const queryTool: AgentTool = {
        name: 'browser.query',
        label: 'browser.query',
        description: 'Inspect one stage of a multi-stage browser task.',
        parameters: Type.Object({stage: Type.Number()}),
        execute: async (_toolCallId, args) => ({
            content: [{type: 'text', text: `stage ${String((args as {stage: number}).stage)} verified`}],
            details: {ok: true},
        }),
    };
    const runner = createReactAgentRunner({
        tools: [queryTool],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn: faux.streamSimple}
                : null,
        },
    });

    const result = await runner.run({
        prompt: 'Inspect six dependent stages of the current browser task, verify each result, then finish once.',
        systemPrompt: 'Long-horizon browser acceptance. Preserve all prior observations and decisions across turns.'.padEnd(8_000, ' context'),
        provider: 'faux',
        model: 'baseline',
    });

    assert.equal(result.text, 'verified and complete');
    assert.equal(result.trace.metrics.turns, 7);
    assert.equal(result.trace.metrics.toolCalls, 6);
    assert.equal(result.trace.modelUsage?.requests, 7);
    assert.ok((result.trace.modelUsage?.cacheReadTokens ?? 0) > 0, 'later turns must read the shared prefix cache');
    const usage = result.trace.modelUsage;
    assert.ok(usage);
    const promptTokens = usage.inputTokens + usage.cacheReadTokens;
    assert.ok(promptTokens > 0);
    assert.ok(usage.cacheReadTokens / promptTokens > 0.5, 'a long-lived run should be dominated by cached prompt prefix after warmup');
    assert.equal(usage.costUsd, 0, 'faux acceptance must never spend a real provider budget');
});

test('react runner rejects unknown model', async () => {
    const runner = createReactAgentRunner({
        tools: [],
        modelRuntime: {resolve: () => null},
    });
    await assert.rejects(
        () => runner.run({prompt: 'x', provider: 'x', model: 'y'}),
        /model not found: x\/y/,
    );
});

test('react runner rejects model request failures instead of returning an empty success', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    faux.setResponses([
        fauxAssistantMessage([], {
            stopReason: 'error',
            errorMessage: 'fetch failed: connect ECONNREFUSED',
        }),
    ]);
    const runner = createReactAgentRunner({
        tools: [],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn: faux.streamSimple}
                : null,
        },
    });

    await assert.rejects(
        () => runner.run({prompt: 'x', provider: 'faux', model: 'baseline'}),
        (error: unknown) => {
            const failure = error as {code?: string; message?: string};
            assert.equal(failure.code, 'ERR_AGENT_MODEL_REQUEST_FAILED');
            assert.match(failure.message ?? '', /ECONNREFUSED/);
            return true;
        },
    );
});
