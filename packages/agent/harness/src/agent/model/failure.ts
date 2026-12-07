import {getLogger} from '@rpa/shared/logging';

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

const redactSecrets = (text: string): string => text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, 'Bearer [REDACTED]')
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9._-]{8,}\b/gu, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/gu, '[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/gu, '[REDACTED]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/gu, '[REDACTED]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/gu, '[REDACTED]')
    .replace(/((?:api[_-]?key|authorization|x-api-key)["']?\s*[:=]\s*["']?)([^\s"',;}\]]+)/giu, '$1[REDACTED]');

export const sanitizeModelFailureSnippet = (text: string, maxLength = 240): string => {
    const cleaned = redactSecrets(text).replace(/\s+/gu, ' ').trim();
    if (cleaned.length <= maxLength) {return cleaned;}
    return `${cleaned.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
};

const extractHttpStatusCode = (message: string): number | undefined => {
    const leading = /^\s*(?:HTTP\/[\d.]+\s+|HTTP\s+)?([45]\d{2})(?:\b|[:\s])/iu.exec(message);
    if (leading?.[1]) {return Number(leading[1]);}
    const tagged = /\b(?:HTTP|status(?:\s+code)?|error)\s*[:=([]*\s*([45]\d{2})\b/iu.exec(message);
    if (tagged?.[1]) {return Number(tagged[1]);}
    return undefined;
};

const classifyFailure = (message: string, statusCode?: number): AgentModelFailureKind => {
    if (
        statusCode === 401
        || statusCode === 403
        || /invalid[_ -]?api[_ -]?key|api[- ]?key[^\n]{0,40}(?:invalid|incorrect|expired)|\bunauthenticated\b|authentication (?:failed|rejected)/iu.test(message)
    ) {
        return 'authentication';
    }
    if (/\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|TimeoutError)\b|fetch failed|network (?:error|failure)|connection (?:refused|reset)|socket hang up|(?:request|connection|network|socket)\s+timed?\s*out/iu.test(message)) {
        return 'transport';
    }
    return 'provider';
};

const diagnoseFailure = (
    kind: AgentModelFailureKind,
    rawMessage: string,
    hasRawMessage: boolean,
    statusCode?: number,
): Readonly<{message: string; detail?: string}> => {
    if (kind === 'authentication') {
        const detail = statusCode === 401
            ? 'HTTP 401: Authentication rejected'
            : statusCode === 403
                ? 'HTTP 403: Access forbidden'
                : 'Authentication rejected';
        return {message: SAFE_FAILURE_MESSAGES.authentication, detail};
    }

    if (kind === 'transport') {
        const detail = /\b(?:ETIMEDOUT|TimeoutError)\b|(?:request|connection|network|socket)\s+timed?\s*out/iu.test(rawMessage)
            ? 'Request timed out before the provider responded'
            : /\bECONNREFUSED\b|connection refused/iu.test(rawMessage)
                ? 'Connection refused by provider endpoint'
                : /\b(?:ENOTFOUND|EAI_AGAIN)\b/iu.test(rawMessage)
                    ? 'Provider hostname could not be resolved'
                    : /\b(?:ECONNRESET|ECONNABORTED)\b|connection reset|socket hang up/iu.test(rawMessage)
                        ? 'Connection closed unexpectedly by provider'
                        : 'Network transport failure';
        return {message: SAFE_FAILURE_MESSAGES.transport, detail};
    }

    if (statusCode === 429 || /\brate[_ -]?limit|too many requests|quota exceeded/iu.test(rawMessage)) {
        return {
            message: statusCode === 429
                ? 'The model provider rate-limited this request (HTTP 429). Wait a moment and try again.'
                : 'The model provider rate-limited this request. Wait a moment and try again.',
            detail: statusCode === 429 ? 'HTTP 429: Rate limit exceeded' : 'Rate limit exceeded',
        };
    }
    if (statusCode === 502) {
        return {
            message: 'The model provider returned a temporary upstream error (HTTP 502). Try again shortly.',
            detail: 'HTTP 502: Upstream service temporarily unavailable',
        };
    }
    if (statusCode === 503) {
        return {
            message: 'The model provider is temporarily unavailable (HTTP 503). Try again shortly.',
            detail: 'HTTP 503: Service temporarily unavailable',
        };
    }
    if (statusCode === 504) {
        return {
            message: 'The model provider timed out waiting for an upstream response (HTTP 504). Try again shortly.',
            detail: 'HTTP 504: Upstream gateway timed out',
        };
    }
    if (statusCode !== undefined && statusCode >= 500 && statusCode <= 599) {
        return {
            message: `The model provider returned a temporary server error (HTTP ${String(statusCode)}). Try again shortly.`,
            detail: `HTTP ${String(statusCode)}: Upstream server error`,
        };
    }
    if (statusCode === 400 || statusCode === 422) {
        return {
            message: `The model provider rejected the request (HTTP ${String(statusCode)}). Check the configured model or try again.`,
            detail: `HTTP ${String(statusCode)}: Invalid request`,
        };
    }
    if (statusCode === 404) {
        return {
            message: 'The configured model or endpoint was not found (HTTP 404). Check Model Settings and try again.',
            detail: 'HTTP 404: Endpoint or model not found',
        };
    }
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
        return {
            message: `The model request failed (HTTP ${String(statusCode)}). Check Model Settings and try again.`,
            detail: `HTTP ${String(statusCode)}: Provider rejected the request`,
        };
    }
    const detail = hasRawMessage ? sanitizeModelFailureSnippet(rawMessage, 160) : undefined;
    return {
        message: SAFE_FAILURE_MESSAGES.provider,
        ...(detail ? {detail} : {}),
    };
};

export class AgentModelRequestError extends Error {
    readonly code = 'ERR_AGENT_MODEL_REQUEST_FAILED';
    readonly kind: AgentModelFailureKind;
    readonly detail?: string;

    constructor(kind: AgentModelFailureKind, options?: Readonly<{message?: string; detail?: string}>) {
        super(options?.message ?? SAFE_FAILURE_MESSAGES[kind]);
        this.name = 'AgentModelRequestError';
        this.kind = kind;
        if (options?.detail !== undefined) {
            this.detail = options.detail;
        }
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
    const rawError = errorText(latest?.errorMessage) ?? errorText(input.stateErrorMessage);
    const message = rawError ?? 'model request failed';

    const fail = (): never => {
        const statusCode = extractHttpStatusCode(message);
        const kind = classifyFailure(message, statusCode);
        const diagnostic = diagnoseFailure(kind, message, rawError !== undefined, statusCode);
        const snippet = sanitizeModelFailureSnippet(message);
        getLogger('infra').error('[RPA:model]', 'Agent model request failed', {
            kind,
            ...(statusCode === undefined ? {} : {statusCode}),
            ...(diagnostic.detail === undefined ? {} : {detail: diagnostic.detail}),
            stopReason: stopReason ?? 'unknown',
            snippet,
        });
        input.recordOutcome?.({status: 'failed', kind});
        throw new AgentModelRequestError(kind, diagnostic);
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
