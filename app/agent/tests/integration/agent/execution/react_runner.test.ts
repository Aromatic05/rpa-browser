import test from 'node:test';
import assert from 'node:assert/strict';
import {createFauxCore, fauxAssistantMessage, fauxThinking, fauxToolCall, Type} from '@earendil-works/pi-ai';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import {createReactAgentRunner} from '@rpa/harness/execution';
import {createAgentConversationStore} from '@rpa/harness/conversation';
import type {AgentRunLiveControl} from '@rpa/harness/execution';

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

test('separate execution sessions reuse one structured Chat conversation and provider session id', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    const observed: Array<{roles: string[]; sessionId?: string}> = [];
    const streamFn: typeof faux.streamSimple = (model, context, options) => {
        observed.push({
            roles: context.messages.map((message) => message.role),
            ...(options?.sessionId ? {sessionId: options.sessionId} : {}),
        });
        return faux.streamSimple(model, context, options);
    };
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.list_tabs', {})),
        fauxAssistantMessage('There is one tab.'),
        fauxAssistantMessage('Yes. The earlier observation is still in this conversation.'),
    ]);
    const conversationStore = createAgentConversationStore({workspace: 'ws-chat-structured'});
    const runner = createReactAgentRunner({
        tools: [listTabsTool],
        conversationStore,
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn}
                : null,
        },
    });

    await runner.run({
        prompt: 'How many tabs are open?',
        conversationId: 'chat-1',
        provider: 'faux',
        model: 'baseline',
    });
    await runner.run({
        prompt: 'Does that earlier observation still belong to this conversation?',
        conversationId: 'chat-1',
        provider: 'faux',
        model: 'baseline',
    });

    assert.deepEqual(observed.at(-1)?.roles, ['user', 'assistant', 'toolResult', 'assistant', 'user']);
    assert.equal(new Set(observed.map((entry) => entry.sessionId)).size, 1);
    const conversation = await conversationStore.open('chat-1');
    assert.deepEqual(conversation.sessionManager.buildSessionContext().messages.map((message) => message.role), [
        'user', 'assistant', 'toolResult', 'assistant', 'user', 'assistant',
    ]);
});

test('live Amend and Follow-up are delivered by Pi queues inside the same runner invocation', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    const observed: string[] = [];
    const streamFn: typeof faux.streamSimple = (model, context, options) => {
        observed.push(JSON.stringify(context.messages));
        return faux.streamSimple(model, context, options);
    };
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.wait', {})),
        fauxAssistantMessage('Amendment applied in the same run.'),
        fauxAssistantMessage('Follow-up applied in the same run.'),
    ]);
    let enteredResolve!: () => void;
    const entered = new Promise<void>((resolve) => {enteredResolve = resolve;});
    let releaseResolve!: () => void;
    const release = new Promise<void>((resolve) => {releaseResolve = resolve;});
    const waitTool: AgentTool = {
        name: 'browser.wait',
        label: 'browser.wait',
        description: 'Hold one tool batch open for live-control testing.',
        parameters: Type.Object({}),
        execute: async () => {
            enteredResolve();
            await release;
            return {content: [{type: 'text', text: 'ready'}], details: {ok: true}};
        },
    };
    const runner = createReactAgentRunner({
        tools: [waitTool],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn}
                : null,
        },
    });
    let live: AgentRunLiveControl | undefined;
    const run = runner.run(
        {prompt: 'Inspect the current page.', provider: 'faux', model: 'baseline'},
        {bindLiveControl: (control) => {live = control;}},
    );

    await entered;
    assert.ok(live, 'runner must bind the live Pi AgentSession before tool execution');
    await live.steer('Use the other tab instead.');
    await live.followUp('Then summarize the result.');
    releaseResolve();
    const result = await run;

    assert.equal(result.text, 'Follow-up applied in the same run.');
    assert.match(observed[1] ?? '', /Use the other tab instead\./);
    assert.match(observed[2] ?? '', /Then summarize the result\./);
    assert.equal(observed.length, 3, 'both queued messages must stay inside the original runner invocation');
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

test('react runner continues the same Pi session after a length-only assistant response', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.list_tabs', {})),
        fauxAssistantMessage(fauxThinking('Planning the rest of the browser task.'), {stopReason: 'length'}),
        fauxAssistantMessage('Recovered and completed the browser task.'),
    ]);
    const runner = createReactAgentRunner({
        tools: [listTabsTool],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn: faux.streamSimple}
                : null,
        },
    });

    const result = await runner.run({prompt: 'Inspect and finish.', provider: 'faux', model: 'baseline'});

    assert.equal(result.text, 'Recovered and completed the browser task.');
    assert.equal(result.trace.modelUsage?.requests, 3);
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
    const outcomes: unknown[] = [];
    const runner = createReactAgentRunner({
        tools: [],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn: faux.streamSimple, recordOutcome: (outcome) => {outcomes.push(outcome);}}
                : null,
        },
    });

    await assert.rejects(
        () => runner.run({prompt: 'x', provider: 'faux', model: 'baseline'}),
        (error: unknown) => {
            const failure = error as {code?: string; message?: string; kind?: string};
            assert.equal(failure.code, 'ERR_AGENT_MODEL_REQUEST_FAILED');
            assert.equal(failure.kind, 'transport');
            assert.equal(failure.message, 'The model provider could not be reached. Check the provider endpoint and network connection.');
            assert.equal(failure.message?.includes('ECONNREFUSED'), false, 'normal product errors never expose raw transport details');
            return true;
        },
    );
    assert.deepEqual(outcomes, [{status: 'failed', kind: 'transport'}]);
});

test('react runner classifies provider authentication rejection without leaking the raw provider body', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    faux.setResponses([
        fauxAssistantMessage([], {
            stopReason: 'error',
            errorMessage: '401: {"message":"Invalid API-key provided","id":"private-request-id","code":"invalid_api_key"}',
        }),
    ]);
    const outcomes: unknown[] = [];
    const runner = createReactAgentRunner({
        tools: [],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn: faux.streamSimple, recordOutcome: (outcome) => {outcomes.push(outcome);}}
                : null,
        },
    });

    await assert.rejects(
        () => runner.run({prompt: 'x', provider: 'faux', model: 'baseline'}),
        (error: unknown) => {
            const failure = error as {code?: string; message?: string; kind?: string};
            assert.equal(failure.code, 'ERR_AGENT_MODEL_REQUEST_FAILED');
            assert.equal(failure.kind, 'authentication');
            assert.equal(failure.message, 'Model authentication was rejected. Check the API key in Model Settings.');
            assert.equal(failure.message?.includes('private-request-id'), false);
            assert.equal(failure.message?.includes('invalid_api_key'), false);
            return true;
        },
    );
    assert.deepEqual(outcomes, [{status: 'failed', kind: 'authentication'}]);
});

test('react runner does not promote a runtime-aborted model turn to completed', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'baseline'}]});
    faux.setResponses([
        fauxAssistantMessage([], {stopReason: 'aborted'}),
    ]);
    let aborted = false;
    const signal = {
        get aborted() {return aborted;},
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
    } as unknown as AbortSignal;
    const streamFn: typeof faux.streamSimple = (model, context, options) => {
        aborted = true;
        return faux.streamSimple(model, context, options);
    };
    const runner = createReactAgentRunner({
        tools: [],
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'baseline'
                ? {model: faux.getModel(), streamFn}
                : null,
        },
    });

    await assert.rejects(
        () => runner.run(
            {prompt: 'Finish the task.', provider: 'faux', model: 'baseline'},
            {signal},
        ),
        (error: unknown) => (error as {code?: string}).code === 'ERR_AGENT_MODEL_REQUEST_FAILED',
    );
});
