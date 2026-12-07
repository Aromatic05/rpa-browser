import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {defaultRunnerConfig} from '@rpa/shared/config';
import {initLogger, resolveLogPath} from '@rpa/shared/logging';
import {
    AgentModelRequestError,
    sanitizeModelFailureSnippet,
    throwIfAgentModelRequestFailed,
    type AgentModelInvocationOutcome,
} from '@rpa/harness/model';

const runFailure = (errorMessage?: string, stopReason = 'error'): {error: AgentModelRequestError; outcomes: AgentModelInvocationOutcome[]} => {
    const outcomes: AgentModelInvocationOutcome[] = [];
    let caught: unknown;
    try {
        throwIfAgentModelRequestFailed({
            messages: [{role: 'assistant', stopReason, ...(errorMessage === undefined ? {} : {errorMessage})}],
            controlledStop: false,
            recordOutcome: (outcome) => {outcomes.push(outcome);},
        });
    } catch (error) {
        caught = error;
    }
    assert.ok(caught instanceof AgentModelRequestError, 'expected AgentModelRequestError to be thrown');
    return {error: caught, outcomes};
};

test('classifies HTTP 5xx, 429, 400, 404, auth, and transport failures with actionable messages and safe details', () => {
    const badGateway = runFailure('502 Bad Gateway');
    assert.equal(badGateway.error.kind, 'provider');
    assert.equal(badGateway.error.detail, 'HTTP 502: Upstream service temporarily unavailable');
    assert.match(badGateway.error.message, /temporary upstream error \(HTTP 502\)/u);
    assert.deepEqual(badGateway.outcomes, [{status: 'failed', kind: 'provider'}]);

    const unavailable = runFailure('HTTP 503 Service Unavailable');
    assert.equal(unavailable.error.kind, 'provider');
    assert.equal(unavailable.error.detail, 'HTTP 503: Service temporarily unavailable');
    assert.match(unavailable.error.message, /temporarily unavailable \(HTTP 503\)/u);

    const gatewayTimeout = runFailure('Request failed with status code 504');
    assert.equal(gatewayTimeout.error.kind, 'provider');
    assert.equal(gatewayTimeout.error.detail, 'HTTP 504: Upstream gateway timed out');
    assert.match(gatewayTimeout.error.message, /timed out.*HTTP 504/u);

    const serverError = runFailure('500 Internal Server Error');
    assert.equal(serverError.error.kind, 'provider');
    assert.equal(serverError.error.detail, 'HTTP 500: Upstream server error');
    assert.match(serverError.error.message, /temporary server error \(HTTP 500\)/u);

    const rateLimited = runFailure('429 Too Many Requests: Rate limit exceeded');
    assert.equal(rateLimited.error.kind, 'provider');
    assert.equal(rateLimited.error.detail, 'HTTP 429: Rate limit exceeded');
    assert.match(rateLimited.error.message, /rate-limited.*HTTP 429/u);

    const badRequest = runFailure('400 Invalid schema for function parameters');
    assert.equal(badRequest.error.kind, 'provider');
    assert.equal(badRequest.error.detail, 'HTTP 400: Invalid request');
    assert.match(badRequest.error.message, /rejected the request \(HTTP 400\)/u);

    const notFound = runFailure('404 The model `missing` does not exist');
    assert.equal(notFound.error.kind, 'provider');
    assert.equal(notFound.error.detail, 'HTTP 404: Endpoint or model not found');
    assert.match(notFound.error.message, /not found \(HTTP 404\)/u);

    const unauthorized = runFailure('401: {"message":"Invalid API-key provided","id":"req-secret"}');
    assert.equal(unauthorized.error.kind, 'authentication');
    assert.equal(unauthorized.error.detail, 'HTTP 401: Authentication rejected');
    assert.equal(unauthorized.error.message, 'Model authentication was rejected. Check the API key in Model Settings.');
    assert.equal(unauthorized.error.message.includes('req-secret'), false);
    assert.equal(unauthorized.error.detail?.includes('req-secret'), false);

    const forbidden = runFailure('403 Forbidden');
    assert.equal(forbidden.error.kind, 'authentication');
    assert.equal(forbidden.error.detail, 'HTTP 403: Access forbidden');

    const refused = runFailure('ECONNREFUSED 127.0.0.1:401');
    assert.equal(refused.error.kind, 'transport', 'port 401 must not be misclassified as HTTP 401');
    assert.equal(refused.error.detail, 'Connection refused by provider endpoint');
    assert.equal(refused.error.message, 'The model provider could not be reached. Check the provider endpoint and network connection.');

    const timedOut = runFailure('Request timed out after 30000ms');
    assert.equal(timedOut.error.kind, 'transport');
    assert.equal(timedOut.error.detail, 'Request timed out before the provider responded');

    const emptyAbort = runFailure(undefined, 'aborted');
    assert.equal(emptyAbort.error.kind, 'provider');
    assert.equal(emptyAbort.error.detail, undefined);
    assert.equal(emptyAbort.error.message, 'The model request failed. Check Model Settings and try again.');
});

test('redacts API keys and bearer tokens from failure snippets, error details, and infra logs', () => {
    const raw = '502 Bad Gateway using Bearer sk-live-secret9876543210 and api_key=superSecretToken123 with sk-proj-abcdef1234567890';
    const snippet = sanitizeModelFailureSnippet(raw);
    assert.equal(snippet.includes('sk-live-secret9876543210'), false);
    assert.equal(snippet.includes('superSecretToken123'), false);
    assert.equal(snippet.includes('sk-proj-abcdef1234567890'), false);
    assert.match(snippet, /Bearer \[REDACTED\]/u);
    assert.match(snippet, /api_key=\[REDACTED\]/u);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpa-model-failure-log-'));
    const template = path.join(tempDir, 'infra-{ts}.log');
    const expectedPath = resolveLogPath(template);
    try {
        initLogger({
            ...defaultRunnerConfig,
            observability: {
                ...defaultRunnerConfig.observability,
                consoleLogLevel: 'error',
                fileLogLevel: 'debug',
                infraConsoleEnabled: false,
                infraFileEnabled: true,
                infraFilePath: template,
            },
        });

        const {error} = runFailure(raw);
        assert.equal(error.kind, 'provider');
        assert.equal(error.detail, 'HTTP 502: Upstream service temporarily unavailable');
        assert.equal(error.message.includes('sk-'), false);

        const genericWithSecret = runFailure('Upstream failed with Bearer sk-verysecret999999999');
        assert.equal(genericWithSecret.error.kind, 'provider');
        assert.equal(genericWithSecret.error.message, 'The model request failed. Check Model Settings and try again.');
        assert.equal(genericWithSecret.error.detail?.includes('sk-verysecret999999999'), false);
        assert.match(genericWithSecret.error.detail ?? '', /Bearer \[REDACTED\]/u);

        assert.equal(fs.existsSync(expectedPath), true, 'infra error log file must be written');
        const content = fs.readFileSync(expectedPath, 'utf8');
        assert.equal(content.includes('sk-live-secret9876543210'), false, 'infra log must never contain raw API keys');
        assert.equal(content.includes('superSecretToken123'), false, 'infra log must never contain api_key values');
        assert.equal(content.includes('sk-proj-abcdef1234567890'), false, 'infra log must never contain sk-proj tokens');
        assert.equal(content.includes('sk-verysecret999999999'), false, 'infra log must never contain bearer tokens');

        const lines = content.trim().split('\n').map((line) => JSON.parse(line) as {type?: string; level?: string; message?: unknown[]});
        assert.ok(lines.length >= 2);
        const firstEntry = lines[0];
        assert.equal(firstEntry.type, 'infra');
        assert.equal(firstEntry.level, 'error');
        const meta = firstEntry.message?.[2] as Record<string, unknown> | undefined;
        assert.equal(meta?.kind, 'provider');
        assert.equal(meta?.statusCode, 502);
        assert.equal(meta?.detail, 'HTTP 502: Upstream service temporarily unavailable');
        assert.match(String(meta?.snippet), /Bearer \[REDACTED\]/u);
    } finally {
        fs.rmSync(tempDir, {recursive: true, force: true});
    }
});
