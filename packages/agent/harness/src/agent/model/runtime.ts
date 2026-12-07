import type {Api, Model} from '@earendil-works/pi-ai';
import {createAssistantMessageEventStream, type AssistantMessage} from '@earendil-works/pi-ai';
import {streamSimple as streamOpenAICompletions} from '@earendil-works/pi-ai/api/openai-completions';
import type {StreamFn, ThinkingLevel} from '@earendil-works/pi-agent-core';
import type {AgentModelInvocationOutcome} from './failure';

export type AgentModelBinding = {
    model: Model<Api>;
    streamFn: StreamFn;
    thinkingLevel?: ThinkingLevel;
    getApiKey?: (provider: string) => string | undefined | Promise<string | undefined>;
    recordOutcome?: (outcome: AgentModelInvocationOutcome) => void;
};

export type AgentModelRuntime = {
    resolve: (provider: string, model: string) => AgentModelBinding | null;
};

export type OpenAICompatibleModelConfig = {
    provider: string;
    model: string;
    baseUrl: string;
    contextWindow?: number;
    maxTokens?: number;
    thinkingLevel?: ThinkingLevel;
};

export type OpenAICompatibleModelConfigWithApiKey = OpenAICompatibleModelConfig & {
    apiKey: string;
};

export type OpenAICompatibleModelConfigWithCredential = OpenAICompatibleModelConfig & {
    getApiKey: (provider: string) => string | undefined | Promise<string | undefined>;
};

export class ModelCredentialError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'ModelCredentialError';
        this.code = code;
    }
}

const buildModel = (config: OpenAICompatibleModelConfig): Model<'openai-completions'> => ({
    id: config.model,
    name: config.model,
    api: 'openai-completions',
    provider: config.provider,
    baseUrl: config.baseUrl,
    reasoning: config.thinkingLevel !== undefined && config.thinkingLevel !== 'off',
    input: ['text'],
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
    contextWindow: config.contextWindow ?? 128_000,
    maxTokens: config.maxTokens ?? 8_192,
});

const buildStreamFn = (): StreamFn => (resolvedModel, context, options) => {
    const model = resolvedModel as Model<'openai-completions'>;
    if (model.id !== 'deepseek-flash' || new URL(model.baseUrl).hostname !== 'api.deepseek.com') {
        return streamOpenAICompletions(model, context, options);
    }
    // Only translate the protocol names. DSL code and the runner's governance hooks use canonical names.
    const encode = (name: string): string => name.replaceAll('.', '__');
    const names = new Map<string, string>();
    const tools = Array.from(new Map(context.tools?.map((tool) => [tool.name, tool])).values());
    for (const tool of tools) {
        const alias = encode(tool.name);
        if (names.has(alias)) {throw new Error('Duplicate DeepSeek tool alias: ' + alias);}
        names.set(alias, tool.name);
    }
    const rename = (message: AssistantMessage, convert: (name: string) => string): AssistantMessage => ({
        ...message,
        content: message.content.map((block) => block.type === 'toolCall' ? {...block, name: convert(block.name)} : block),
    });
    const decode = (name: string): string => names.get(name) ?? name;
    const source = streamOpenAICompletions(model, {
        ...context,
        systemPrompt: (context.systemPrompt ?? '') + '\nFunction names in the API use double underscores for dots. Use the advertised function names in tool calls. Keep dotted names inside DSL programs.',
        tools: tools.map((tool) => ({...tool, name: encode(tool.name)})),
        messages: context.messages.map((message) => message.role === 'assistant'
            ? rename(message, encode)
            : message.role === 'toolResult' ? {...message, toolName: encode(message.toolName)} : message),
    }, {
        ...options,
        onPayload: async (payload, target) => {
            const body: unknown = await options?.onPayload?.(payload, target) ?? payload;
            return {...(body as object), thinking: {type: 'disabled'}};
        },
    });
    const output = createAssistantMessageEventStream();
    void (async () => {
        for await (const event of source) {
            if (event.type === 'done') {output.push({...event, message: rename(event.message, decode)});}
            else if (event.type === 'error') {output.push({...event, error: rename(event.error, decode)});}
            else if (event.type === 'toolcall_end') {
                output.push({...event, partial: rename(event.partial, decode), toolCall: {...event.toolCall, name: decode(event.toolCall.name)}});
            } else {output.push({...event, partial: rename(event.partial, decode)});}
        }
    })();
    return output;
};

export const createOpenAICompatibleAgentModelRuntimeWithCredential = (
    config: OpenAICompatibleModelConfigWithCredential,
): AgentModelRuntime => {
    const model = buildModel(config);
    const streamFn = buildStreamFn();
    return {
        resolve: (provider, modelId) =>
            provider === config.provider && modelId === config.model
                ? {
                    model,
                    streamFn,
                    ...(config.thinkingLevel === undefined ? {} : {thinkingLevel: config.thinkingLevel}),
                    getApiKey: (requestedProvider) =>
                        requestedProvider === config.provider
                            ? config.getApiKey(requestedProvider)
                            : undefined,
                }
                : null,
    };
};

export const createOpenAICompatibleAgentModelRuntime = (
    config: OpenAICompatibleModelConfigWithApiKey,
): AgentModelRuntime =>
    createOpenAICompatibleAgentModelRuntimeWithCredential({
        provider: config.provider,
        model: config.model,
        baseUrl: config.baseUrl,
        contextWindow: config.contextWindow,
        maxTokens: config.maxTokens,
        getApiKey: (provider) => (provider === config.provider ? config.apiKey : undefined),
    });

const emptyModelRuntime: AgentModelRuntime = {resolve: () => null};

export const createEnvironmentAgentModelRuntime = (): AgentModelRuntime => {
    const provider = process.env.RPA_AGENT_PROVIDER?.trim();
    const model = process.env.RPA_AGENT_MODEL?.trim();
    const baseUrl = process.env.RPA_AGENT_BASE_URL?.trim();
    const rawThinkingLevel = process.env.RPA_AGENT_THINKING_LEVEL?.trim();
    const thinkingLevel = rawThinkingLevel && ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(rawThinkingLevel)
        ? rawThinkingLevel as ThinkingLevel
        : undefined;
    if (!provider || !model || !baseUrl) {return emptyModelRuntime;}
    return createOpenAICompatibleAgentModelRuntimeWithCredential({
        provider,
        model,
        baseUrl,
        ...(thinkingLevel === undefined ? {} : {thinkingLevel}),
        getApiKey: (requestedProvider) => {
            if (requestedProvider !== provider) {return undefined;}
            const apiKey = process.env.RPA_AGENT_API_KEY?.trim();
            return apiKey !== undefined && apiKey.length > 0 ? apiKey : undefined;
        },
    });
};

let defaultRuntime: AgentModelRuntime | undefined;

export const getDefaultAgentModelRuntime = (): AgentModelRuntime =>
    defaultRuntime ??= createEnvironmentAgentModelRuntime();
