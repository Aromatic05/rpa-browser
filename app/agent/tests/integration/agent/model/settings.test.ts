import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createAgentModelSettings} from '@rpa/harness/model';
import {createSecretRefResolver, envOf, nodeFileSystem} from '@rpa/shared/security';

const emptyModel = {
    provider: '',
    model: '',
    baseUrl: '',
    apiKeyRef: 'env:RPA_AGENT_API_KEY',
};

test('first-run model setup persists only a secret reference and updates the live runtime', async () => {
    const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-model-setup-'));
    try {
        const resolver = createSecretRefResolver({
            env: envOf({}),
            fs: nodeFileSystem(),
            baseDir,
            requirePrivateFileMode: true,
        });
        const settings = await createAgentModelSettings({initial: emptyModel, secretResolver: resolver, baseDir});
        assert.deepEqual(settings.status(), {
            configured: false,
            credentialConfigured: false,
            credentialHealth: 'missing',
            invocationHealth: 'unknown',
        });

        const status = await settings.configure({
            provider: 'openai-compatible',
            model: 'model-x',
            baseUrl: 'https://example.test/v1/',
            apiKey: 'secret-value',
        });
        assert.deepEqual(status, {
            configured: true,
            credentialConfigured: true,
            credentialHealth: 'unknown',
            invocationHealth: 'unknown',
            provider: 'openai-compatible',
            model: 'model-x',
            baseUrl: 'https://example.test/v1',
            thinkingLevel: 'off',
        });

        const configText = await fs.readFile(path.join(baseDir, '.rpa', 'runner_config.json'), 'utf8');
        assert.equal(configText.includes('secret-value'), false, 'runner config must never contain the API key');
        const persisted = JSON.parse(configText) as any;
        assert.match(persisted.agent.model.apiKeyRef, /^file:/);
        assert.equal(persisted.agent.model.thinkingLevel, 'off');

        const secretPath = path.join(baseDir, '.rpa', 'secrets', 'model-api-key');
        assert.equal((await fs.stat(secretPath)).mode & 0o077, 0, 'model secret must not be group/world readable');
        assert.equal((await fs.readFile(secretPath, 'utf8')).trim(), 'secret-value');

        const binding = settings.runtime.resolve('openai-compatible', 'model-x');
        assert.ok(binding, 'new model is available without restarting the Agent');
        assert.equal(await binding.getApiKey?.('openai-compatible'), 'secret-value');
        binding.recordOutcome?.({status: 'failed', kind: 'authentication'});
        assert.equal(settings.status().credentialHealth, 'rejected');
        assert.equal(settings.status().invocationHealth, 'failed');
        assert.equal(settings.status().lastFailureKind, 'authentication');
        binding.recordOutcome?.({status: 'succeeded'});
        assert.equal(settings.status().credentialHealth, 'accepted');
        assert.equal(settings.status().invocationHealth, 'healthy');
        assert.equal(settings.status().lastFailureKind, undefined);
        assert.deepEqual(settings.defaults(), {provider: 'openai-compatible', model: 'model-x'});
    } finally {
        await fs.rm(baseDir, {recursive: true, force: true});
    }
});

test('external runner config keeps model credentials inside the trusted baseDir', async () => {
    const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-model-trusted-base-'));
    const externalConfigDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-model-external-config-'));
    const configPath = path.join(externalConfigDir, 'runner_config.json');
    try {
        const createResolver = () => createSecretRefResolver({
            env: envOf({}),
            fs: nodeFileSystem(),
            baseDir,
            requirePrivateFileMode: true,
        });
        const settings = await createAgentModelSettings({
            initial: emptyModel,
            secretResolver: createResolver(),
            baseDir,
            configPath,
        });
        const status = await settings.configure({
            provider: 'openai-compatible',
            model: 'external-config-model',
            baseUrl: 'https://example.test/v1',
            apiKey: 'external-config-secret',
        });
        assert.equal(status.credentialConfigured, true);

        const persisted = JSON.parse(await fs.readFile(configPath, 'utf8')) as any;
        assert.equal(persisted.agent.model.apiKeyRef, 'file:.rpa/secrets/model-api-key');
        assert.equal(
            (await fs.readFile(path.join(baseDir, '.rpa', 'secrets', 'model-api-key'), 'utf8')).trim(),
            'external-config-secret',
        );
        await assert.rejects(
            fs.stat(path.join(externalConfigDir, 'secrets', 'model-api-key')),
            (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT',
        );

        const restarted = await createAgentModelSettings({
            initial: emptyModel,
            secretResolver: createResolver(),
            baseDir,
            configPath,
        });
        assert.equal(restarted.status().credentialConfigured, true);
        assert.equal(
            await restarted.runtime.resolve('openai-compatible', 'external-config-model')?.getApiKey?.('openai-compatible'),
            'external-config-secret',
        );
    } finally {
        await fs.rm(baseDir, {recursive: true, force: true});
        await fs.rm(externalConfigDir, {recursive: true, force: true});
    }
});

test('updating model identity can retain an already configured credential', async () => {
    const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-model-setup-retain-'));
    try {
        const resolver = createSecretRefResolver({
            env: envOf({}),
            fs: nodeFileSystem(),
            baseDir,
            requirePrivateFileMode: true,
        });
        const settings = await createAgentModelSettings({initial: emptyModel, secretResolver: resolver, baseDir});
        await settings.configure({provider: 'p', model: 'm1', baseUrl: 'https://example.test/v1', apiKey: 'secret'});
        const status = await settings.configure({provider: 'p', model: 'm2', baseUrl: 'https://example.test/v1'});
        assert.equal(status.credentialConfigured, true);
        assert.equal(await settings.runtime.resolve('p', 'm2')?.getApiKey?.('p'), 'secret');
    } finally {
        await fs.rm(baseDir, {recursive: true, force: true});
    }
});

test('saved model setup is restored by a fresh settings instance after process restart', async () => {
    const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-model-setup-restart-'));
    try {
        const createResolver = () => createSecretRefResolver({
            env: envOf({}),
            fs: nodeFileSystem(),
            baseDir,
            requirePrivateFileMode: true,
        });
        const first = await createAgentModelSettings({
            initial: emptyModel,
            secretResolver: createResolver(),
            baseDir,
        });
        await first.configure({
            provider: 'openai-compatible',
            model: 'persisted-model',
            baseUrl: 'https://example.test/v1',
            apiKey: 'persisted-secret',
        });

        const restarted = await createAgentModelSettings({
            initial: emptyModel,
            secretResolver: createResolver(),
            baseDir,
        });
        assert.deepEqual(restarted.status(), {
            configured: true,
            credentialConfigured: true,
            credentialHealth: 'unknown',
            invocationHealth: 'unknown',
            provider: 'openai-compatible',
            model: 'persisted-model',
            baseUrl: 'https://example.test/v1',
            thinkingLevel: 'off',
        });
        assert.deepEqual(restarted.defaults(), {provider: 'openai-compatible', model: 'persisted-model'});
        assert.equal(
            await restarted.runtime.resolve('openai-compatible', 'persisted-model')?.getApiKey?.('openai-compatible'),
            'persisted-secret',
        );
    } finally {
        await fs.rm(baseDir, {recursive: true, force: true});
    }
});

test('thinking level is persisted, restored, and enables reasoning on the live Pi model binding', async () => {
    const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-model-thinking-'));
    try {
        const createResolver = () => createSecretRefResolver({
            env: envOf({}),
            fs: nodeFileSystem(),
            baseDir,
            requirePrivateFileMode: true,
        });
        const settings = await createAgentModelSettings({initial: emptyModel, secretResolver: createResolver(), baseDir});
        const configured = await settings.configure({
            provider: 'openai-compatible',
            model: 'reasoning-model',
            baseUrl: 'https://example.test/v1',
            apiKey: 'secret',
            thinkingLevel: 'medium',
        });
        assert.equal(configured.thinkingLevel, 'medium');
        const binding = settings.runtime.resolve('openai-compatible', 'reasoning-model');
        assert.equal(binding?.thinkingLevel, 'medium');
        assert.equal(binding?.model.reasoning, true);

        const restarted = await createAgentModelSettings({initial: emptyModel, secretResolver: createResolver(), baseDir});
        assert.equal(restarted.status().thinkingLevel, 'medium');
        assert.equal(restarted.runtime.resolve('openai-compatible', 'reasoning-model')?.thinkingLevel, 'medium');
    } finally {
        await fs.rm(baseDir, {recursive: true, force: true});
    }
});

test('model connection test verifies credentials via OpenAI-compatible endpoint and carries verified health into configure', async () => {
    const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-model-probe-'));
    let mode: 'ok' | 'auth' | 'missing-endpoint' | 'missing-model' | 'max-completion' = 'ok';
    let receivedPayloads: Array<Record<string, unknown>> = [];
    const server = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {chunks.push(Buffer.from(chunk));}
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
        receivedPayloads.push(body);
        res.setHeader('Content-Type', 'application/json');
        if (mode === 'auth') {
            res.statusCode = 401;
            res.end(JSON.stringify({error: {message: 'Invalid API key'}}));
            return;
        }
        if (mode === 'missing-endpoint') {
            res.statusCode = 404;
            res.end('Not Found');
            return;
        }
        if (mode === 'missing-model') {
            res.statusCode = 404;
            res.end(JSON.stringify({error: {message: 'The model `bad-model` does not exist'}}));
            return;
        }
        if (mode === 'max-completion' && 'max_tokens' in body) {
            res.statusCode = 400;
            res.end(JSON.stringify({error: {message: 'Unsupported parameter: max_tokens. Use max_completion_tokens instead.'}}));
            return;
        }
        res.statusCode = 200;
        res.end(JSON.stringify({id: 'cmpl-1', choices: [{message: {role: 'assistant', content: 'ok'}}]}));
    });
    await new Promise<void>((resolve) => {server.listen(0, '127.0.0.1', resolve);});
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${String(address.port)}/v1`;
    try {
        const resolver = createSecretRefResolver({
            env: envOf({}),
            fs: nodeFileSystem(),
            baseDir,
            requirePrivateFileMode: true,
        });
        const settings = await createAgentModelSettings({initial: emptyModel, secretResolver: resolver, baseDir});

        mode = 'auth';
        const authFailed = await settings.test({
            provider: 'openai-compatible',
            model: 'gpt-4.1-mini',
            baseUrl,
            apiKey: 'bad-key',
        });
        assert.equal(authFailed.ok, false);
        assert.equal(authFailed.kind, 'authentication');
        assert.equal(authFailed.statusCode, 401);
        assert.equal(settings.status().configured, false, 'failed test must not persist config');

        mode = 'missing-endpoint';
        const endpointFailed = await settings.test({
            provider: 'openai-compatible',
            model: 'gpt-4.1-mini',
            baseUrl,
            apiKey: 'good-key',
        });
        assert.equal(endpointFailed.ok, false);
        assert.equal(endpointFailed.kind, 'endpoint');
        assert.match(endpointFailed.message, /\/v1/u);

        mode = 'missing-model';
        const modelFailed = await settings.test({
            provider: 'openai-compatible',
            model: 'bad-model',
            baseUrl,
            apiKey: 'good-key',
        });
        assert.equal(modelFailed.ok, false);
        assert.equal(modelFailed.kind, 'model');

        mode = 'max-completion';
        receivedPayloads = [];
        const verified = await settings.test({
            provider: 'openai-compatible',
            model: 'o3-mini',
            baseUrl,
            apiKey: 'good-key',
        });
        assert.equal(verified.ok, true);
        assert.equal(receivedPayloads.length, 2, 'retries once with max_completion_tokens when required');
        assert.equal('max_completion_tokens' in receivedPayloads[1], true);

        const saved = await settings.configure({
            provider: 'openai-compatible',
            model: 'o3-mini',
            baseUrl,
            apiKey: 'good-key',
        });
        assert.equal(saved.credentialHealth, 'accepted', 'verified probe carries accepted health into immediate save');
        assert.equal(saved.invocationHealth, 'healthy');

        // Re-testing without re-entering the API key uses the stored secret and updates active health.
        mode = 'auth';
        const retest = await settings.test({
            provider: 'openai-compatible',
            model: 'o3-mini',
            baseUrl,
        });
        assert.equal(retest.ok, false);
        assert.equal(settings.status().credentialHealth, 'rejected');
        assert.equal(settings.status().invocationHealth, 'failed');
    } finally {
        await new Promise<void>((resolve) => {server.close(() => {resolve();});});
        await fs.rm(baseDir, {recursive: true, force: true});
    }
});
