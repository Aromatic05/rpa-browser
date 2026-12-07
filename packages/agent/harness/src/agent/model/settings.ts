import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {AgentModelDefaults} from '@rpa/shared/config';
import type {ThinkingLevel} from '@earendil-works/pi-agent-core';
import {parseSecretRef} from '@rpa/shared/config';
import type {SecretRefResolver} from '@rpa/shared/security';
import {
    createOpenAICompatibleAgentModelRuntimeWithCredential,
    ModelCredentialError,
    type AgentModelRuntime,
} from './runtime';
import type {AgentModelFailureKind, AgentModelInvocationOutcome} from './failure';

export type AgentModelCredentialHealth = 'missing' | 'unknown' | 'accepted' | 'rejected';
export type AgentModelInvocationHealth = 'unknown' | 'healthy' | 'failed';
export type AgentModelTestFailureKind = 'authentication' | 'endpoint' | 'model' | 'rate_limit' | 'transport' | 'provider';

export type AgentModelTestResult = Readonly<{
    ok: boolean;
    kind?: AgentModelTestFailureKind;
    statusCode?: number;
    message: string;
    latencyMs: number;
}>;

export type AgentModelProbeInput = Readonly<{
    provider: string;
    model: string;
    baseUrl: string;
    apiKey: string;
}>;

export type AgentModelProbeFn = (input: AgentModelProbeInput) => Promise<AgentModelTestResult>;

export type AgentModelSetupStatus = Readonly<{
    configured: boolean;
    credentialConfigured: boolean;
    credentialHealth: AgentModelCredentialHealth;
    invocationHealth: AgentModelInvocationHealth;
    lastFailureKind?: AgentModelFailureKind;
    provider?: string;
    model?: string;
    baseUrl?: string;
    thinkingLevel?: ThinkingLevel;
}>;

export type AgentModelSetupInput = Readonly<{
    provider: string;
    model: string;
    baseUrl: string;
    apiKey?: string;
    thinkingLevel?: ThinkingLevel;
}>;

export type AgentModelSettings = Readonly<{
    runtime: AgentModelRuntime;
    status: () => AgentModelSetupStatus;
    defaults: () => Readonly<{provider: string; model: string}> | undefined;
    configure: (input: AgentModelSetupInput) => Promise<AgentModelSetupStatus>;
    test: (input: AgentModelSetupInput) => Promise<AgentModelTestResult>;
}>;

export type CreateAgentModelSettingsOptions = Readonly<{
    initial: AgentModelDefaults;
    secretResolver: SecretRefResolver;
    baseDir: string;
    configPath?: string;
    probeModel?: AgentModelProbeFn;
}>;

type MutableModelConfig = {
    provider: string;
    model: string;
    baseUrl: string;
    apiKeyRef: string;
    thinkingLevel: ThinkingLevel;
};

const THINKING_LEVELS = new Set<ThinkingLevel>(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

const thinkingLevelOf = (value: unknown, fallback: ThinkingLevel): ThinkingLevel =>
    typeof value === 'string' && THINKING_LEVELS.has(value as ThinkingLevel) ? value as ThinkingLevel : fallback;

const persistedModelConfig = (
    root: Record<string, unknown>,
    fallback: AgentModelDefaults,
): MutableModelConfig => {
    const agent = asRecord(root.agent);
    const model = asRecord(agent.model);
    const hasPersistedModel = ['provider', 'model', 'baseUrl', 'apiKeyRef']
        .some((key) => Object.hasOwn(model, key));
    if (!hasPersistedModel) {return {...fallback, thinkingLevel: 'off'};}

    const provider = typeof model.provider === 'string' ? model.provider : '';
    const modelId = typeof model.model === 'string' ? model.model : '';
    const baseUrl = typeof model.baseUrl === 'string' ? model.baseUrl : '';
    const apiKeyRef = typeof model.apiKeyRef === 'string' ? model.apiKeyRef : '';
    const thinkingLevel = thinkingLevelOf(model.thinkingLevel, 'off');
    return {
        provider: requireText(provider, 'persisted agent.model.provider', 120),
        model: requireText(modelId, 'persisted agent.model.model', 240),
        baseUrl: requireBaseUrl(baseUrl),
        apiKeyRef: requireText(apiKeyRef, 'persisted agent.model.apiKeyRef', 2048),
        thinkingLevel,
    };
};

const asRecord = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};

const requireText = (value: string, field: string, maxLength: number): string => {
    const clean = value.trim();
    if (!clean) {throw new Error(`${field} is required`);}
    if (clean.length > maxLength) {throw new Error(`${field} is too long`);}
    return clean;
};

const requireBaseUrl = (value: string): string => {
    const clean = requireText(value, 'baseUrl', 2048);
    let parsed: URL;
    try {
        parsed = new URL(clean);
    } catch {
        throw new Error('baseUrl must be a valid URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('baseUrl must use http or https');
    }
    return clean.replace(/\/+$/, '');
};

const readConfigFile = async (filePath: string): Promise<Record<string, unknown>> => {
    try {
        return asRecord(JSON.parse(await fs.readFile(filePath, 'utf8')));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {return {};}
        throw error;
    }
};

const PROBE_TIMEOUT_MS = 15_000;
const VERIFIED_PROBE_TTL_MS = 120_000;

const probeSignature = (provider: string, model: string, baseUrl: string, apiKey: string): string =>
    createHash('sha256')
        .update(`${provider}\0${model}\0${baseUrl}\0${apiKey}`)
        .digest('hex');

const readBoundedErrorHint = async (response: Response): Promise<string> => {
    try {
        const text = (await response.text()).slice(0, 1024);
        return text.toLowerCase();
    } catch {
        return '';
    }
};

const classifyProbeHttpFailure = (
    statusCode: number,
    hint: string,
    latencyMs: number,
): AgentModelTestResult => {
    if (statusCode === 401 || statusCode === 403) {
        return Object.freeze({
            ok: false,
            kind: 'authentication',
            statusCode,
            message: `Authentication failed (HTTP ${String(statusCode)}). Check your API key and account permissions.`,
            latencyMs,
        });
    }
    if (statusCode === 404) {
        const looksLikeMissingModel = /\bmodel\b/u.test(hint);
        return Object.freeze({
            ok: false,
            kind: looksLikeMissingModel ? 'model' : 'endpoint',
            statusCode,
            message: looksLikeMissingModel
                ? 'Model ID was not found at this endpoint (HTTP 404). Verify the exact Model ID.'
                : 'Endpoint not found (HTTP 404). OpenAI-compatible Base URLs usually end with /v1.',
            latencyMs,
        });
    }
    if (statusCode === 429) {
        return Object.freeze({
            ok: false,
            kind: 'rate_limit',
            statusCode,
            message: 'Rate limit or quota exceeded (HTTP 429). Check provider billing or try again later.',
            latencyMs,
        });
    }
    if (statusCode === 400 || statusCode === 422) {
        const looksLikeMissingModel = /\bmodel\b/u.test(hint);
        return Object.freeze({
            ok: false,
            kind: looksLikeMissingModel ? 'model' : 'provider',
            statusCode,
            message: looksLikeMissingModel
                ? `Provider rejected the Model ID (HTTP ${String(statusCode)}). Verify the exact Model ID.`
                : `Provider rejected the request (HTTP ${String(statusCode)}). Check Model ID and Base URL.`,
            latencyMs,
        });
    }
    return Object.freeze({
        ok: false,
        kind: 'provider',
        statusCode,
        message: `Provider returned HTTP ${String(statusCode)}. Check service status and Base URL.`,
        latencyMs,
    });
};

const sendChatCompletionProbe = async (
    url: string,
    apiKey: string,
    model: string,
    tokenParam: 'max_tokens' | 'max_completion_tokens',
): Promise<Response> => await fetch(url, {
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
        model,
        messages: [{role: 'user', content: 'ping'}],
        stream: false,
        [tokenParam]: tokenParam === 'max_tokens' ? 1 : 16,
    }),
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
});

const defaultProbeOpenAICompatibleModel: AgentModelProbeFn = async (input) => {
    const startedAt = Date.now();
    const url = `${input.baseUrl}/chat/completions`;
    try {
        let response = await sendChatCompletionProbe(url, input.apiKey, input.model, 'max_tokens');
        if (response.ok) {
            return Object.freeze({
                ok: true,
                statusCode: response.status,
                message: 'Connection verified.',
                latencyMs: Math.max(0, Date.now() - startedAt),
            });
        }
        let hint = await readBoundedErrorHint(response);
        if (response.status === 400 && hint.includes('max_completion_tokens')) {
            response = await sendChatCompletionProbe(url, input.apiKey, input.model, 'max_completion_tokens');
            if (response.ok) {
                return Object.freeze({
                    ok: true,
                    statusCode: response.status,
                    message: 'Connection verified.',
                    latencyMs: Math.max(0, Date.now() - startedAt),
                });
            }
            hint = await readBoundedErrorHint(response);
        }
        return classifyProbeHttpFailure(response.status, hint, Math.max(0, Date.now() - startedAt));
    } catch (error) {
        const latencyMs = Math.max(0, Date.now() - startedAt);
        const isTimeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
        return Object.freeze({
            ok: false,
            kind: 'transport',
            message: isTimeout
                ? 'Connection timed out. Check network access, proxy settings, and Base URL.'
                : 'Could not reach the provider endpoint. Check Base URL and network connectivity.',
            latencyMs,
        });
    }
};

const atomicWrite = async (filePath: string, content: string, mode = 0o600): Promise<void> => {
    await fs.mkdir(path.dirname(filePath), {recursive: true});
    const temporary = `${filePath}.${String(process.pid)}.${String(Date.now())}.tmp`;
    await fs.writeFile(temporary, content, {encoding: 'utf8', mode});
    await fs.chmod(temporary, mode);
    await fs.rename(temporary, filePath);
    await fs.chmod(filePath, mode);
};

export const createAgentModelSettings = async (
    options: CreateAgentModelSettingsOptions,
): Promise<AgentModelSettings> => {
    const baseDir = path.resolve(options.baseDir);
    const configPath = path.resolve(
        options.configPath
            ?? process.env.RUNNER_CONFIG_PATH
            ?? path.join(baseDir, '.rpa', 'runner_config.json'),
    );
    // Secret file references are resolved relative to the trusted model
    // settings baseDir. Keep credential material inside that trust root even
    // when RUNNER_CONFIG_PATH points to an external config location.
    const secretPath = path.join(baseDir, '.rpa', 'secrets', 'model-api-key');
    const secretRef = `file:${path.relative(baseDir, secretPath)}`;
    const probeModel = options.probeModel ?? defaultProbeOpenAICompatibleModel;
    let current = persistedModelConfig(await readConfigFile(configPath), options.initial);
    let credentialHealth: Exclude<AgentModelCredentialHealth, 'missing'> = 'unknown';
    let invocationHealth: AgentModelInvocationHealth = 'unknown';
    let lastFailureKind: AgentModelFailureKind | undefined;
    let lastVerifiedProbe: Readonly<{signature: string; at: number}> | null = null;

    const configured = (): boolean =>
        current.provider.trim().length > 0
        && current.model.trim().length > 0
        && current.baseUrl.trim().length > 0;

    const credentialConfigured = (): boolean => {
        try {
            return options.secretResolver.has(parseSecretRef(current.apiKeyRef));
        } catch {
            return false;
        }
    };

    const status = (): AgentModelSetupStatus => {
        const hasCredential = credentialConfigured();
        return Object.freeze({
            configured: configured(),
            credentialConfigured: hasCredential,
            credentialHealth: hasCredential ? credentialHealth : 'missing',
            invocationHealth,
            ...(lastFailureKind === undefined ? {} : {lastFailureKind}),
            ...(configured()
                ? {provider: current.provider, model: current.model, baseUrl: current.baseUrl, thinkingLevel: current.thinkingLevel}
                : {}),
        });
    };

    const recordOutcome = (outcome: AgentModelInvocationOutcome): void => {
        if (outcome.status === 'succeeded') {
            if (credentialConfigured()) {credentialHealth = 'accepted';}
            invocationHealth = 'healthy';
            lastFailureKind = undefined;
            return;
        }
        invocationHealth = 'failed';
        lastFailureKind = outcome.kind;
        if (outcome.kind === 'authentication' && credentialConfigured()) {credentialHealth = 'rejected';}
    };

    const defaults = (): Readonly<{provider: string; model: string}> | undefined =>
        configured() ? Object.freeze({provider: current.provider, model: current.model}) : undefined;

    const runtime: AgentModelRuntime = {
        resolve: (provider, model) => {
            if (!configured() || provider !== current.provider || model !== current.model) {return null;}
            const binding = createOpenAICompatibleAgentModelRuntimeWithCredential({
                provider: current.provider,
                model: current.model,
                baseUrl: current.baseUrl,
                thinkingLevel: current.thinkingLevel,
                getApiKey: async (requestedProvider) => {
                    if (requestedProvider !== current.provider) {return undefined;}
                    try {
                        return (await options.secretResolver.resolve(parseSecretRef(current.apiKeyRef))).value;
                    } catch {
                        throw new ModelCredentialError(
                            'MODEL_API_KEY_UNRESOLVABLE',
                            'model API key is not configured; open the RPA Browser start page to finish setup',
                        );
                    }
                },
            }).resolve(provider, model);
            return binding ? {...binding, recordOutcome} : null;
        },
    };

    const persist = async (next: MutableModelConfig): Promise<void> => {
        const root = await readConfigFile(configPath);
        const agent = asRecord(root.agent);
        root.agent = {
            ...agent,
            model: {
                provider: next.provider,
                model: next.model,
                baseUrl: next.baseUrl,
                apiKeyRef: next.apiKeyRef,
                thinkingLevel: next.thinkingLevel,
            },
        };
        await atomicWrite(configPath, `${JSON.stringify(root, null, 2)}\n`);
    };

    const resolveActiveApiKey = async (): Promise<string | undefined> => {
        try {
            return (await options.secretResolver.resolve(parseSecretRef(current.apiKeyRef))).value;
        } catch {
            return undefined;
        }
    };

    const test = async (input: AgentModelSetupInput): Promise<AgentModelTestResult> => {
        const provider = requireText(input.provider, 'provider', 120);
        const model = requireText(input.model, 'model', 240);
        const baseUrl = requireBaseUrl(input.baseUrl);
        const suppliedKey = input.apiKey ?? '';
        let apiKey = suppliedKey;
        if (suppliedKey) {
            if (suppliedKey.length > 16 * 1024) {throw new Error('apiKey is too long');}
        } else {
            const existingKey = await resolveActiveApiKey();
            if (!existingKey) {throw new Error('apiKey is required to test model connection');}
            apiKey = existingKey;
        }
        const result = await probeModel({provider, model, baseUrl, apiKey});
        const signature = probeSignature(provider, model, baseUrl, apiKey);
        const matchesActive = configured()
            && current.provider === provider
            && current.model === model
            && current.baseUrl === baseUrl
            && suppliedKey.length === 0;
        if (result.ok) {
            lastVerifiedProbe = Object.freeze({signature, at: Date.now()});
            if (matchesActive) {
                recordOutcome({status: 'succeeded'});
            }
        } else {
            if (lastVerifiedProbe?.signature === signature) {lastVerifiedProbe = null;}
            if (matchesActive) {
                const failureKind: AgentModelFailureKind = result.kind === 'authentication'
                    ? 'authentication'
                    : result.kind === 'transport'
                        ? 'transport'
                        : 'provider';
                recordOutcome({status: 'failed', kind: failureKind});
            }
        }
        return result;
    };

    const configure = async (input: AgentModelSetupInput): Promise<AgentModelSetupStatus> => {
        const provider = requireText(input.provider, 'provider', 120);
        const model = requireText(input.model, 'model', 240);
        const baseUrl = requireBaseUrl(input.baseUrl);
        const suppliedKey = input.apiKey ?? '';
        let apiKeyRef = current.apiKeyRef;
        let effectiveKey: string | undefined;
        if (suppliedKey) {
            if (suppliedKey.length > 16 * 1024) {throw new Error('apiKey is too long');}
            await atomicWrite(secretPath, `${suppliedKey}\n`);
            apiKeyRef = secretRef;
            effectiveKey = suppliedKey;
        } else {
            const usable = (() => {
                try {
                    return options.secretResolver.has(parseSecretRef(apiKeyRef));
                } catch {
                    return false;
                }
            })();
            if (!usable) {throw new Error('apiKey is required for first-time model setup');}
            effectiveKey = await resolveActiveApiKey();
        }
        const next = {provider, model, baseUrl, apiKeyRef, thinkingLevel: input.thinkingLevel ?? current.thinkingLevel};
        await persist(next);
        const modelIdentityChanged = current.provider !== next.provider
            || current.model !== next.model
            || current.baseUrl !== next.baseUrl
            || suppliedKey.length > 0;
        current = next;
        const verified = effectiveKey !== undefined
            && lastVerifiedProbe !== null
            && Date.now() - lastVerifiedProbe.at <= VERIFIED_PROBE_TTL_MS
            && lastVerifiedProbe.signature === probeSignature(next.provider, next.model, next.baseUrl, effectiveKey);
        if (verified) {
            credentialHealth = 'accepted';
            invocationHealth = 'healthy';
            lastFailureKind = undefined;
        } else if (modelIdentityChanged) {
            credentialHealth = 'unknown';
            invocationHealth = 'unknown';
            lastFailureKind = undefined;
        }
        return status();
    };

    return Object.freeze({runtime, status, defaults, configure, test});
};
