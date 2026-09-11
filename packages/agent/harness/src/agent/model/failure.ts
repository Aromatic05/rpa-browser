type AssistantTermination = Readonly<{
    role?: unknown;
    stopReason?: unknown;
    errorMessage?: unknown;
}>;

export type AgentModelFailureKind = 'authentication' | 'transport' | 'provider';

export type AgentModelInvocationOutcome =
    | Readonly<{status: 'succeeded'}>
    | Readonly<{status: 'failed'; kind: AgentModelFailureKind}>;

const SAFE_FAILURE_MESSAGES: Readonly<Record<AgentModelFailureKind, string>> = Object.freeze({
    authentication: 'Model authentication was rejected. Check the API key in Model Settings.',
    transport: 'The model provider could not be reached. Check the provider endpoint and network connection.',
    provider: 'The model request failed. Check Model Settings and try again.',
});

const classifyFailure = (message: string): AgentModelFailureKind => {
    if (/\b401\b|invalid[_ -]?api[_ -]?key|api[- ]?key[^\n]{0,40}(?:invalid|incorrect|expired)|\bunauthenticated\b|authentication (?:failed|rejected)/iu.test(message)) {
        return 'authentication';
    }
    if (/\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT)\b|fetch failed|network (?:error|failure)|connection (?:refused|reset)|socket hang up/iu.test(message)) {
        return 'transport';
    }
    return 'provider';
};

export class AgentModelRequestError extends Error {
    readonly code = 'ERR_AGENT_MODEL_REQUEST_FAILED';
    readonly kind: AgentModelFailureKind;

    constructor(kind: AgentModelFailureKind) {
        super(SAFE_FAILURE_MESSAGES[kind]);
        this.name = 'AgentModelRequestError';
        this.kind = kind;
    }
}

export class AgentModelOutputLimitError extends Error {
    readonly code = 'ERR_AGENT_MODEL_OUTPUT_LIMIT';
    readonly continuations: number;

    constructor(continuations = 0) {
        super(`agent model output limit prevented task completion after ${String(continuations)} continuation attempt${continuations === 1 ? '' : 's'}`);
        this.name = 'AgentModelOutputLimitError';
        this.continuations = continuations;
    }
}

const latestAssistant = (messages: readonly unknown[]): AssistantTermination | null => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index];
        if (typeof message !== 'object' || message === null) {continue;}
        const candidate = message as AssistantTermination;
        if (candidate.role === 'assistant') {return candidate;}
    }
    return null;
};

const errorText = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;

/**
 * pi-agent-core deliberately resolves prompt()/continue() on provider/runtime
 * failures and reports them through the terminal assistant message instead.
 * Promote those failures back into the runner contract, while preserving
 * intentional aborts used for governance, interaction, user pause and Task stop.
 */
export const throwIfAgentModelRequestFailed = (input: Readonly<{
    messages: readonly unknown[];
    stateErrorMessage?: string;
    controlledStop: boolean;
    recordOutcome?: (outcome: AgentModelInvocationOutcome) => void;
}>): void => {
    const latest = latestAssistant(input.messages);
    const stopReason = typeof latest?.stopReason === 'string' ? latest.stopReason : undefined;
    const message = errorText(latest?.errorMessage)
        ?? errorText(input.stateErrorMessage)
        ?? 'model request failed';

    const fail = (): never => {
        const kind = classifyFailure(message);
        input.recordOutcome?.({status: 'failed', kind});
        throw new AgentModelRequestError(kind);
    };

    if (stopReason === 'error') {
        fail();
    }
    if (stopReason === 'aborted' && !input.controlledStop) {
        fail();
    }
    if (stopReason === 'length' && !input.controlledStop) {
        input.recordOutcome?.({status: 'succeeded'});
        throw new AgentModelOutputLimitError();
    }
    if (!latest && errorText(input.stateErrorMessage) && !input.controlledStop) {
        fail();
    }
    if (latest && stopReason !== 'aborted') {input.recordOutcome?.({status: 'succeeded'});}
};
