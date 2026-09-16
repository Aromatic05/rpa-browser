import {
    createAgentSession,
    DefaultResourceLoader,
    ModelRuntime,
    SettingsManager,
    SessionManager,
    type AgentSession,
    type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type {
    AgentEvent,
    AgentOptions,
    AgentTool,
    BeforeToolCallContext,
    PrepareNextTurnContext,
} from '@earendil-works/pi-agent-core';
import type {Api, Model} from '@earendil-works/pi-ai';
import type {AgentModelBinding} from '../model/runtime';
import {AgentModelOutputLimitError} from '../model/failure';
import type {AgentConversation} from '../conversation';
import {REACT_BASELINE_SYSTEM_PROMPT} from './react';

export type PiAgentSessionOptions = Readonly<{
    binding: AgentModelBinding;
    conversation?: AgentConversation;
    tools: AgentTool[];
    systemPrompt?: string;
    onEvent?: (event: AgentEvent) => void | Promise<void>;
    prepareNextTurnWithContext?: AgentOptions['prepareNextTurnWithContext'];
    beforeToolCall?: AgentOptions['beforeToolCall'];
    afterToolCall?: AgentOptions['afterToolCall'];
    signal?: AbortSignal;
}>;

export type PiAgentSession = AgentSession;

export const PI_OUTPUT_LIMIT_CONTINUATION_LIMIT = 3;

const latestAssistantStopReason = (messages: readonly unknown[]): string | undefined => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index];
        if (typeof message !== 'object' || message === null) {continue;}
        const candidate = message as {role?: unknown; stopReason?: unknown};
        if (candidate.role !== 'assistant') {continue;}
        return typeof candidate.stopReason === 'string' ? candidate.stopReason : undefined;
    }
    return undefined;
};

export const continuePiAgentAfterOutputLimit = async (
    session: PiAgentSession,
    options: Readonly<{
        canContinue?: () => boolean;
        maxContinuations?: number;
    }> = {},
): Promise<number> => {
    const maxContinuations = options.maxContinuations ?? PI_OUTPUT_LIMIT_CONTINUATION_LIMIT;
    let continuations = 0;
    while (latestAssistantStopReason(session.messages) === 'length') {
        if (options.canContinue?.() === false) {return continuations;}
        if (continuations >= maxContinuations) {
            throw new AgentModelOutputLimitError(continuations);
        }
        continuations += 1;
        await session.sendCustomMessage({
            customType: 'rpa-browser.output-limit-continuation',
            content: 'The previous assistant response reached the model output limit. Continue the same user task from the current conversation state. Preserve completed work and do not restart the task.',
            display: false,
            details: {kind: 'output-limit-continuation', attempt: continuations},
        }, {triggerTurn: true});
    }
    return continuations;
};

const providerModel = (model: Model<Api>) => ({
    id: model.id,
    name: model.name,
    api: model.api,
    baseUrl: model.baseUrl,
    reasoning: model.reasoning,
    ...(model.thinkingLevelMap === undefined ? {} : {thinkingLevelMap: model.thinkingLevelMap}),
    input: [...model.input],
    cost: model.cost,
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    ...(model.headers === undefined ? {} : {headers: model.headers}),
    ...(model.compat === undefined ? {} : {compat: model.compat}),
});

const createModelRuntime = async (binding: AgentModelBinding): Promise<{runtime: ModelRuntime; model: Model<Api>}> => {
    const runtime = await ModelRuntime.create({modelsPath: null, allowModelNetwork: false});
    // Resolve the credential before provider registration and keep it in the
    // in-memory provider config. ModelRuntime.setRuntimeApiKey() performs a
    // full availability refresh; in Pi 0.83 that refresh probes every
    // provider and can add ~25s to every Agent session even though this host
    // runtime is explicitly offline. The registered provider is private to
    // this session, so using its supported apiKey field preserves Pi's normal
    // request-auth path without a global/runtime refresh.
    const apiKey = binding.getApiKey
        ? await binding.getApiKey(binding.model.provider)
        : '__rpa_host_managed_stream__';
    runtime.registerProvider(binding.model.provider, {
        api: binding.model.api,
        baseUrl: binding.model.baseUrl,
        streamSimple: binding.streamFn as never,
        ...(apiKey ? {apiKey} : {}),
        models: [providerModel(binding.model)],
    });
    const model = runtime.getModel(binding.model.provider, binding.model.id);
    if (!model) {throw new Error(`pi model registration failed: ${binding.model.provider}/${binding.model.id}`);}
    return {runtime, model};
};

const wrapHostHooks = (session: AgentSession, options: PiAgentSessionOptions): void => {
    const agent = session.agent;
    const piBefore = agent.beforeToolCall;
    agent.beforeToolCall = async (context: BeforeToolCallContext) => {
        const host = await options.beforeToolCall?.(context);
        if (host?.block) {return host;}
        return await piBefore?.(context);
    };

    const piAfter = agent.afterToolCall;
    agent.afterToolCall = async (context) => {
        const host = await options.afterToolCall?.(context);
        if (host) {return host;}
        return await piAfter?.(context);
    };

    const piPrepare = agent.prepareNextTurnWithContext;
    agent.prepareNextTurnWithContext = async (turn: PrepareNextTurnContext, signal?: AbortSignal) => {
        const prepared = await piPrepare?.(turn, signal);
        const context = prepared?.context ?? turn.context;
        if (!options.prepareNextTurnWithContext) {return prepared;}
        const host = await options.prepareNextTurnWithContext({...turn, context}, signal);
        if (!host) {return prepared;}
        return {
            ...prepared,
            ...host,
            context: host.context ?? context,
        };
    };
};

export const createPiAgentSession = async (options: PiAgentSessionOptions): Promise<PiAgentSession> => {
    const {runtime, model} = await createModelRuntime(options.binding);
    const settingsManager = SettingsManager.inMemory({
        compaction: {enabled: true},
        retry: {enabled: false},
        steeringMode: 'one-at-a-time',
        followUpMode: 'one-at-a-time',
    }, {projectTrusted: true});
    const sessionManager = options.conversation?.sessionManager ?? SessionManager.inMemory(process.cwd());
    const cwd = sessionManager.getCwd();
    const resourceLoader = new DefaultResourceLoader({
        cwd,
        agentDir: cwd,
        settingsManager,
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        systemPrompt: options.systemPrompt ?? REACT_BASELINE_SYSTEM_PROMPT,
    });
    await resourceLoader.reload();
    const customTools = options.tools.map((tool) => ({
        ...tool,
        // Preserve Pi's native multi-tool batch protocol. Tools that have not
        // been proven pure/read-only remain conservative by default; explicit
        // `parallel` declarations opt safe tools into concurrent execution.
        executionMode: tool.executionMode ?? 'sequential' as const,
    }));
    const created = await createAgentSession({
        cwd,
        modelRuntime: runtime,
        model,
        ...(options.binding.thinkingLevel === undefined ? {} : {thinkingLevel: options.binding.thinkingLevel}),
        tools: options.tools.map((tool) => tool.name),
        customTools: customTools as ToolDefinition[],
        resourceLoader,
        sessionManager,
        settingsManager,
    });
    wrapHostHooks(created.session, options);
    if (options.onEvent) {created.session.agent.subscribe(options.onEvent);}
    if (options.signal) {
        const signal = options.signal;
        signal.addEventListener('abort', () => {void created.session.abort();}, {once: true});
        created.session.agent.subscribe((event) => {
            if (event.type === 'agent_start' && signal.aborted) {created.session.agent.abort();}
        });
        if (signal.aborted) {created.session.agent.abort();}
    }
    return created.session;
};
