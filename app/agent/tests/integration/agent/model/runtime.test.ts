import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {Type, type AssistantMessage, type Context, type AssistantMessageEvent} from '@earendil-works/pi-ai';
import {createEnvironmentAgentModelRuntime, createOpenAICompatibleAgentModelRuntime, createOpenAICompatibleAgentModelRuntimeWithCredential, ModelCredentialError} from '@rpa/harness/model';

const AGENT_ENV_KEYS = [
    'RPA_AGENT_PROVIDER',
    'RPA_AGENT_MODEL',
    'RPA_AGENT_BASE_URL',
    'RPA_AGENT_API_KEY',
] as const;

const withAgentEnv = async <T>(
    values: Readonly<Partial<Record<(typeof AGENT_ENV_KEYS)[number], string | undefined>>>,
    run: () => Promise<T> | T,
): Promise<T> => {
    const saved = new Map(AGENT_ENV_KEYS.map((key) => [key, process.env[key]]));
    try {
        for (const key of AGENT_ENV_KEYS) {
            const value = values[key];
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
        return await run();
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    }
};

test('OpenAI-compatible model runtime keeps credentials out of model metadata', async () => {
    const runtime = createOpenAICompatibleAgentModelRuntime({
        provider: 'bailian',
        model: 'deepseek-flash',
        baseUrl: 'https://example.test/v1',
        apiKey: 'secret-key',
    });
    const binding = runtime.resolve('bailian', 'deepseek-flash');
    assert.ok(binding);
    assert.equal(binding.model.provider, 'bailian');
    assert.equal(binding.model.id, 'deepseek-flash');
    assert.equal(binding.model.baseUrl, 'https://example.test/v1');
    assert.equal(Object.hasOwn(binding.model, 'apiKey'), false);
    assert.equal(await binding.getApiKey?.('bailian'), 'secret-key');
    assert.equal(await binding.getApiKey?.('other'), undefined);
    assert.equal(runtime.resolve('bailian', 'other'), null);
});

test('lazy credential runtime defers API key resolution to invocation, once per call', async () => {
    const calls: string[] = [];
    const runtime = createOpenAICompatibleAgentModelRuntimeWithCredential({
        provider: 'bailian',
        model: 'deepseek-flash',
        baseUrl: 'https://example.test/v1',
        getApiKey: async (provider) => {
            calls.push(provider);
            return provider === 'bailian' ? 'resolved-key' : undefined;
        },
    });

    assert.equal(calls.length, 0, 'composing must not resolve the API key');

    const binding = runtime.resolve('bailian', 'deepseek-flash');
    assert.ok(binding);
    assert.equal(calls.length, 0, 'resolving a binding must not resolve the API key');

    assert.equal(await binding.getApiKey?.('bailian'), 'resolved-key');
    assert.equal(calls.length, 1, 'first getApiKey resolves exactly once');

    assert.equal(await binding.getApiKey?.('bailian'), 'resolved-key');
    assert.equal(calls.length, 2, 'each getApiKey call resolves independently');
});

test('provider/model mismatch does not resolve the credential and returns no binding', async () => {
    let resolveCount = 0;
    const runtime = createOpenAICompatibleAgentModelRuntimeWithCredential({
        provider: 'bailian',
        model: 'deepseek-flash',
        baseUrl: 'https://example.test/v1',
        getApiKey: async () => {
            resolveCount += 1;
            return 'resolved-key';
        },
    });

    assert.equal(runtime.resolve('bailian', 'other-model'), null);
    assert.equal(runtime.resolve('other-provider', 'deepseek-flash'), null);
    assert.equal(resolveCount, 0, 'mismatched provider/model must not trigger resolution');

    const binding = runtime.resolve('bailian', 'deepseek-flash');
    assert.ok(binding);
    assert.equal(await binding.getApiKey?.('other-provider'), undefined);
    assert.equal(resolveCount, 0, 'provider-mismatched getApiKey must not trigger resolution');
});

test('a rejected credential resolver fails closed at invocation without echoing the ref value', async () => {
    const runtime = createOpenAICompatibleAgentModelRuntimeWithCredential({
        provider: 'bailian',
        model: 'deepseek-flash',
        baseUrl: 'https://example.test/v1',
        getApiKey: async () => {
            throw new ModelCredentialError('MODEL_API_KEY_UNRESOLVABLE', 'model API key could not be resolved');
        },
    });
    const binding = runtime.resolve('bailian', 'deepseek-flash');
    assert.ok(binding);
    await assert.rejects(binding.getApiKey?.('bailian') as Promise<unknown>, (error: unknown) =>
        error instanceof ModelCredentialError && error.code === 'MODEL_API_KEY_UNRESOLVABLE');
});

test('concurrent lazy getApiKey calls are isolated and each resolve once', async () => {
    const calls: string[] = [];
    const runtime = createOpenAICompatibleAgentModelRuntimeWithCredential({
        provider: 'bailian',
        model: 'deepseek-flash',
        baseUrl: 'https://example.test/v1',
        getApiKey: async (provider) => {
            calls.push(provider);
            return provider === 'bailian' ? 'resolved-key' : undefined;
        },
    });
    const binding = runtime.resolve('bailian', 'deepseek-flash');
    assert.ok(binding);
    const outcomes = await Promise.all(
        Array.from({length: 20}, () => binding.getApiKey?.('bailian')),
    );
    for (const value of outcomes) {
        assert.equal(value, 'resolved-key');
    }
    assert.equal(calls.length, 20, 'each concurrent call resolves independently');
});

test('environment runtime materializes RPA_AGENT_API_KEY only at getApiKey and never caches it', async () => {
    await withAgentEnv({
        RPA_AGENT_PROVIDER: 'bailian',
        RPA_AGENT_MODEL: 'deepseek-flash',
        RPA_AGENT_BASE_URL: 'https://example.test/v1',
        RPA_AGENT_API_KEY: undefined,
    }, async () => {
        const runtime = createEnvironmentAgentModelRuntime();
        const binding = runtime.resolve('bailian', 'deepseek-flash');
        assert.ok(binding);
        assert.equal(binding.model.provider, 'bailian');
        assert.equal(Object.hasOwn(binding.model, 'apiKey'), false);

        assert.equal(
            await binding.getApiKey?.('bailian'),
            undefined,
            'creating the runtime must not read RPA_AGENT_API_KEY',
        );

        process.env.RPA_AGENT_API_KEY = 'first-key';
        assert.equal(await binding.getApiKey?.('bailian'), 'first-key');

        process.env.RPA_AGENT_API_KEY = 'second-key';
        assert.equal(
            await binding.getApiKey?.('bailian'),
            'second-key',
            'a change to RPA_AGENT_API_KEY between calls must be observed, proving no cache',
        );
    });
});

test('environment runtime fails closed at invocation when the API key is missing or empty', async () => {
    await withAgentEnv({
        RPA_AGENT_PROVIDER: 'bailian',
        RPA_AGENT_MODEL: 'deepseek-flash',
        RPA_AGENT_BASE_URL: 'https://example.test/v1',
        RPA_AGENT_API_KEY: undefined,
    }, async () => {
        const runtime = createEnvironmentAgentModelRuntime();
        assert.ok(runtime.resolve('bailian', 'deepseek-flash'));
        assert.equal(
            await runtime.resolve('bailian', 'deepseek-flash')?.getApiKey?.('bailian'),
            undefined,
            'missing key returns undefined per the pi-agent contract, without exposing anything',
        );

        process.env.RPA_AGENT_API_KEY = '   ';
        assert.equal(
            await runtime.resolve('bailian', 'deepseek-flash')?.getApiKey?.('bailian'),
            undefined,
            'whitespace-only key is treated as missing',
        );
    });
});

test('environment runtime provider mismatch does not materialize the API key', async () => {
    await withAgentEnv({
        RPA_AGENT_PROVIDER: 'bailian',
        RPA_AGENT_MODEL: 'deepseek-flash',
        RPA_AGENT_BASE_URL: 'https://example.test/v1',
        RPA_AGENT_API_KEY: 'secret-key',
    }, async () => {
        const runtime = createEnvironmentAgentModelRuntime();
        assert.equal(runtime.resolve('bailian', 'other-model'), null);
        assert.equal(runtime.resolve('other-provider', 'deepseek-flash'), null);

        const binding = runtime.resolve('bailian', 'deepseek-flash');
        assert.ok(binding);
        assert.equal(await binding.getApiKey?.('other-provider'), undefined);
        assert.equal(await binding.getApiKey?.('bailian'), 'secret-key');
    });
});

test('environment runtime stays unbound when provider/model/baseUrl are incomplete', async () => {
    await withAgentEnv({
        RPA_AGENT_PROVIDER: 'bailian',
        RPA_AGENT_MODEL: '',
        RPA_AGENT_BASE_URL: 'https://example.test/v1',
        RPA_AGENT_API_KEY: 'secret-key',
    }, async () => {
        const runtime = createEnvironmentAgentModelRuntime();
        assert.equal(runtime.resolve('bailian', 'anything'), null);
    });

    await withAgentEnv({
        RPA_AGENT_PROVIDER: undefined,
        RPA_AGENT_MODEL: undefined,
        RPA_AGENT_BASE_URL: undefined,
        RPA_AGENT_API_KEY: undefined,
    }, async () => {
        const runtime = createEnvironmentAgentModelRuntime();
        assert.equal(runtime.resolve('anything', 'anything'), null);
    });
});

const sseToolCallResponse = (toolName: string, args: Record<string, unknown>): string => {
    const chunks = [
        {
            id: 'chatcmpl-test',
            object: 'chat.completion.chunk',
            created: 1_700_000_000,
            model: 'test-model',
            choices: [{
                index: 0,
                delta: {
                    role: 'assistant',
                    tool_calls: [{
                        index: 0,
                        id: 'call_1',
                        type: 'function',
                        function: {name: toolName, arguments: ''},
                    }],
                },
                finish_reason: null,
            }],
        },
        {
            id: 'chatcmpl-test',
            object: 'chat.completion.chunk',
            created: 1_700_000_000,
            model: 'test-model',
            choices: [{
                index: 0,
                delta: {
                    tool_calls: [{
                        index: 0,
                        function: {arguments: JSON.stringify(args)},
                    }],
                },
                finish_reason: null,
            }],
        },
        {
            id: 'chatcmpl-test',
            object: 'chat.completion.chunk',
            created: 1_700_000_000,
            model: 'test-model',
            choices: [{
                index: 0,
                delta: {},
                finish_reason: 'tool_calls',
            }],
        },
    ];
    return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
};

const sseTextResponse = (text: string): string => {
    const chunks = [
        {
            id: 'chatcmpl-test',
            object: 'chat.completion.chunk',
            created: 1_700_000_000,
            model: 'test-model',
            choices: [{index: 0, delta: {role: 'assistant', content: text}, finish_reason: null}],
        },
        {
            id: 'chatcmpl-test',
            object: 'chat.completion.chunk',
            created: 1_700_000_000,
            model: 'test-model',
            choices: [{index: 0, delta: {}, finish_reason: 'stop'}],
        },
    ];
    return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
};

test('dotted tool names are encoded and decoded for all OpenAI-compatible models without injecting DeepSeek thinking override', async () => {
    const receivedBodies: Array<Record<string, unknown>> = [];
    const server = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {chunks.push(Buffer.from(chunk));}
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        receivedBodies.push(body);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream');
        res.end(sseToolCallResponse('browser__click', {target: 'submit'}));
    });
    await new Promise<void>((resolve) => {server.listen(0, '127.0.0.1', resolve);});
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${String(address.port)}/v1`;

    try {
        for (const modelId of ['gpt-4.1-mini', 'deepseek-chat', 'deepseek-flash']) {
            receivedBodies.length = 0;
            const runtime = createOpenAICompatibleAgentModelRuntime({
                provider: 'openai-compatible',
                model: modelId,
                baseUrl,
                apiKey: 'test-key',
            });
            const binding = runtime.resolve('openai-compatible', modelId);
            assert.ok(binding);

            const priorAssistant: AssistantMessage = {
                role: 'assistant',
                content: [{type: 'toolCall', id: 'call_prev', name: 'browser.click', arguments: {target: 'prev'}}],
                api: 'openai-completions',
                provider: 'openai-compatible',
                model: modelId,
                usage: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0}},
                stopReason: 'toolUse',
                timestamp: Date.now(),
            };
            const context: Context = {
                systemPrompt: 'Base prompt.',
                tools: [
                    {
                        name: 'browser.click',
                        description: 'Click an element',
                        parameters: Type.Object({target: Type.String()}),
                    },
                    {
                        name: 'agent.request_interaction',
                        description: 'Request interaction',
                        parameters: Type.Object({kind: Type.String()}),
                    },
                    {
                        name: 'plain_tool',
                        description: 'Plain tool',
                        parameters: Type.Object({}),
                    },
                ],
                messages: [
                    {role: 'user', content: 'Click submit', timestamp: Date.now()},
                    priorAssistant,
                    {
                        role: 'toolResult',
                        toolCallId: 'call_prev',
                        toolName: 'browser.click',
                        content: [{type: 'text', text: 'clicked'}],
                        isError: false,
                        timestamp: Date.now(),
                    },
                ],
            };

            const stream = await binding.streamFn(binding.model, context, {apiKey: 'test-key'});
            const events: AssistantMessageEvent[] = [];
            for await (const event of stream) {
                events.push(event);
            }

            assert.equal(receivedBodies.length, 1);
            const payload = receivedBodies[0];
            assert.equal(Object.hasOwn(payload, 'thinking'), false, `${modelId} on custom proxy must not inject thinking:disabled`);

            const advertisedTools = payload.tools as Array<{function?: {name?: string}}>;
            assert.deepEqual(
                advertisedTools.map((item) => item.function?.name),
                ['browser__click', 'agent__request_interaction', 'plain_tool'],
            );

            const wireMessages = payload.messages as Array<Record<string, unknown>>;
            const assistantWire = wireMessages.find((item) => item.role === 'assistant') as {tool_calls?: Array<{function?: {name?: string}}>} | undefined;
            assert.equal(assistantWire?.tool_calls?.[0]?.function?.name, 'browser__click');

            const toolCallEnd = events.find((event) => event.type === 'toolcall_end');
            assert.ok(toolCallEnd && toolCallEnd.type === 'toolcall_end');
            assert.equal(toolCallEnd.toolCall.name, 'browser.click', 'toolcall_end decodes back to canonical dotted name');
            const partialCall = toolCallEnd.partial.content.find((block) => block.type === 'toolCall');
            assert.equal(partialCall?.type === 'toolCall' ? partialCall.name : undefined, 'browser.click');

            const done = events.find((event) => event.type === 'done');
            assert.ok(done && done.type === 'done');
            const finalCall = done.message.content.find((block) => block.type === 'toolCall');
            assert.equal(finalCall?.type === 'toolCall' ? finalCall.name : undefined, 'browser.click');
        }
    } finally {
        await new Promise<void>((resolve) => {server.close(() => {resolve();});});
    }
});

test('non-dotted tools pass through without altering systemPrompt or tool names', async () => {
    const receivedBodies: Array<Record<string, unknown>> = [];
    const server = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {chunks.push(Buffer.from(chunk));}
        receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream');
        res.end(sseTextResponse('ok'));
    });
    await new Promise<void>((resolve) => {server.listen(0, '127.0.0.1', resolve);});
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${String(address.port)}/v1`;

    try {
        const runtime = createOpenAICompatibleAgentModelRuntime({
            provider: 'openai-compatible',
            model: 'gpt-4.1-mini',
            baseUrl,
            apiKey: 'test-key',
        });
        const binding = runtime.resolve('openai-compatible', 'gpt-4.1-mini');
        assert.ok(binding);

        const stream = await binding.streamFn(binding.model, {
            systemPrompt: 'Exact prompt only.',
            tools: [{name: 'read_text', description: 'Read text', parameters: Type.Object({})}],
            messages: [{role: 'user', content: 'hi', timestamp: Date.now()}],
        }, {apiKey: 'test-key'});
        for await (const _event of stream) {
            // drain
        }

        assert.equal(receivedBodies.length, 1);
        const wireMessages = receivedBodies[0].messages as Array<{role?: string; content?: string}>;
        const sysMsg = wireMessages.find((item) => item.role === 'system');
        assert.equal(sysMsg?.content, 'Exact prompt only.');
        const advertisedTools = receivedBodies[0].tools as Array<{function?: {name?: string}}>;
        assert.deepEqual(advertisedTools.map((item) => item.function?.name), ['read_text']);
    } finally {
        await new Promise<void>((resolve) => {server.close(() => {resolve();});});
    }
});

test('deepseek-flash on api.deepseek.com still injects thinking disabled while encoding dotted tools', async () => {
    const capturedPayloads: Array<Record<string, unknown>> = [];
    const runtime = createOpenAICompatibleAgentModelRuntime({
        provider: 'deepseek',
        model: 'deepseek-flash',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'test-key',
    });
    const binding = runtime.resolve('deepseek', 'deepseek-flash');
    assert.ok(binding);

    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
        if (typeof init?.body === 'string') {
            capturedPayloads.push(JSON.parse(init.body) as Record<string, unknown>);
        }
        return new Response(sseToolCallResponse('browser__click', {target: 'go'}), {
            status: 200,
            headers: {'Content-Type': 'text/event-stream'},
        });
    };

    const stream = await binding.streamFn(binding.model, {
        systemPrompt: 'Prompt',
        tools: [{name: 'browser.click', description: 'Click', parameters: Type.Object({target: Type.String()})}],
        messages: [{role: 'user', content: 'Click go', timestamp: Date.now()}],
    }, {apiKey: 'test-key', fetch: mockFetch});
    const events: AssistantMessageEvent[] = [];
    for await (const event of stream) {
        events.push(event);
    }

    assert.equal(capturedPayloads.length, 1);
    assert.deepEqual(capturedPayloads[0].thinking, {type: 'disabled'});
    const advertisedTools = capturedPayloads[0].tools as Array<{function?: {name?: string}}>;
    assert.deepEqual(advertisedTools.map((item) => item.function?.name), ['browser__click']);
    const done = events.find((event) => event.type === 'done');
    assert.ok(done && done.type === 'done');
    const finalCall = done.message.content.find((block) => block.type === 'toolCall');
    assert.equal(finalCall?.type === 'toolCall' ? finalCall.name : undefined, 'browser.click');
});

test('duplicate encoded tool alias throws eagerly', async () => {
    const runtime = createOpenAICompatibleAgentModelRuntime({
        provider: 'openai-compatible',
        model: 'gpt-4.1-mini',
        baseUrl: 'https://custom-proxy.example/v1',
        apiKey: 'test-key',
    });
    const binding = runtime.resolve('openai-compatible', 'gpt-4.1-mini');
    assert.ok(binding);

    assert.throws(
        () => binding.streamFn(binding.model, {
            tools: [
                {name: 'browser.click', description: 'Dotted', parameters: Type.Object({})},
                {name: 'browser__click', description: 'Colliding', parameters: Type.Object({})},
            ],
            messages: [{role: 'user', content: 'hi', timestamp: Date.now()}],
        }, {apiKey: 'test-key'}),
        /Duplicate encoded tool alias: browser__click/u,
    );
});
