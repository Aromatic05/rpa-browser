import {
    Agent,
    type AgentMessage,
    type AgentEvent,
    type AgentOptions,
    type AgentTool,
    type StreamFn,
} from '@earendil-works/pi-agent-core';
import type {Api, Model} from '@earendil-works/pi-ai';

const USER_PAUSE_BOUNDARY = 'RPA_USER_PAUSE_BOUNDARY';

export class UserPauseBoundaryError extends Error {
    constructor() {
        super(USER_PAUSE_BOUNDARY);
        this.name = 'UserPauseBoundaryError';
    }
}

const isPauseBoundaryMessage = (message: AgentMessage | undefined): boolean =>
    message?.role === 'assistant'
    && message.stopReason === 'error'
    && message.errorMessage === USER_PAUSE_BOUNDARY;

export const normalizeReactAgentUserPause = (agent: Agent): void => {
    const messages = agent.state.messages.slice();
    while (isPauseBoundaryMessage(messages.at(-1))) {messages.pop();}
    agent.state.messages = messages;
};

export const resumeReactAgentAfterUserPause = async (agent: Agent): Promise<void> => {
    normalizeReactAgentUserPause(agent);
    await agent.continue();
};

export type ReactAgentSessionOptions = {
    model: Model<Api>;
    streamFn: StreamFn;
    /** Stable for the lifetime of one Agent task; forwarded to cache-aware providers. */
    sessionId?: string;
    getApiKey?: (provider: string) => string | undefined | Promise<string | undefined>;
    tools: AgentTool[];
    systemPrompt?: string;
    onEvent?: (event: AgentEvent) => void | Promise<void>;
    prepareNextTurnWithContext?: AgentOptions['prepareNextTurnWithContext'];
    beforeToolCall?: AgentOptions['beforeToolCall'];
    afterToolCall?: AgentOptions['afterToolCall'];
    signal?: AbortSignal;
};

export const REACT_BASELINE_SYSTEM_PROMPT = [
    'You are a browser automation agent.',
    'Use the available browser tools to complete the user task.',
    'Observe the current state when needed, perform actions, and verify the result before finishing.',
].join(' ');

export type ReactAgentSession = {
    agent: Agent;
};

export const createReactAgentSession = (options: ReactAgentSessionOptions): ReactAgentSession => {
    const agent = new Agent({
        initialState: {
            model: options.model,
            tools: options.tools,
            systemPrompt: options.systemPrompt ?? REACT_BASELINE_SYSTEM_PROMPT,
        },
        streamFn: options.streamFn,
        sessionId: options.sessionId,
        getApiKey: options.getApiKey,
        toolExecution: 'sequential',
        prepareNextTurnWithContext: options.prepareNextTurnWithContext,
        beforeToolCall: options.beforeToolCall,
        afterToolCall: options.afterToolCall,
    });
    if (options.onEvent) {agent.subscribe(options.onEvent);}
    if (options.signal) {
        const signal = options.signal;
        signal.addEventListener('abort', () => {agent.abort();}, {once: true});
        agent.subscribe((event) => {
            if (event.type === 'agent_start' && signal.aborted) {agent.abort();}
        });
    }
    return {agent};
};
