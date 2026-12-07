import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
    configuredDataRoot,
    loadRunnerConfig,
    resolveDataPaths,
    resolveOsDataRoot,
    runnerConfigSourcePath,
} from '@rpa/shared/config';
import {workflowsRootDir} from '@rpa/workflow/storage';
import {resolvePaths} from '@rpa/workspace/browser';
import {composeWorkspaceAgentDependencies} from '../../../src/host/agent';

const withEnv = async (
    overrides: Record<string, string | undefined>,
    run: () => Promise<void> | void,
): Promise<void> => {
    const saved = new Map<string, string | undefined>();
    for (const key of Object.keys(overrides)) {
        saved.set(key, process.env[key]);
        const value = overrides[key];
        if (value === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = value;
        }
    }
    try {
        await run();
    } finally {
        for (const [key, value] of saved.entries()) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    }
};

test('resolveOsDataRoot returns standard per-user directories across platforms', () => {
    assert.equal(
        resolveOsDataRoot({
            platform: 'win32',
            env: {LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local'},
            homedir: 'C:\\Users\\Alice',
        }),
        'C:\\Users\\Alice\\AppData\\Local\\RPABrowser',
    );
    assert.equal(
        resolveOsDataRoot({
            platform: 'win32',
            env: {},
            homedir: 'C:\\Users\\Alice',
        }),
        'C:\\Users\\Alice\\AppData\\Local\\RPABrowser',
    );
    assert.equal(
        resolveOsDataRoot({
            platform: 'darwin',
            env: {},
            homedir: '/Users/alice',
        }),
        '/Users/alice/Library/Application Support/RPABrowser',
    );
    assert.equal(
        resolveOsDataRoot({
            platform: 'linux',
            env: {XDG_DATA_HOME: '/custom/xdg'},
            homedir: '/home/alice',
        }),
        '/custom/xdg/rpa-browser',
    );
    assert.equal(
        resolveOsDataRoot({
            platform: 'linux',
            env: {},
            homedir: '/home/alice',
        }),
        '/home/alice/.local/share/rpa-browser',
    );
});

test('RPA_DATA_ROOT unifies config, logs, checkpoints, sessions, workflows, and profile defaults', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-data-root-'));
    try {
        const expected = resolveDataPaths(tempRoot);
        await withEnv({
            RPA_DATA_ROOT: tempRoot,
            RUNNER_CONFIG_PATH: undefined,
            RUNNER_AGENT_SESSION_STORAGE_ROOT: undefined,
            RUNNER_AGENT_REPORT_ROOT: undefined,
            RUNNER_CHECKPOINT_FILE_PATH: undefined,
            RUNNER_ACTION_FILE_PATH: undefined,
            RUNNER_TRACE_FILE_PATH: undefined,
            RPA_WORKFLOW_ROOT: undefined,
            RPA_USER_DATA_DIR: undefined,
        }, () => {
            assert.equal(configuredDataRoot(), expected.dataRoot);
            const config = loadRunnerConfig();
            assert.equal(runnerConfigSourcePath(config), expected.configPath);
            assert.equal(config.agent.sessions.storageRoot, expected.sessionsDir);
            assert.equal(config.agent.reports.root, expected.reportsDir);
            assert.equal(config.checkpointPolicy.filePath, expected.checkpointsFile);
            assert.equal(config.observability.actionFilePath, expected.logFilePath('action'));
            assert.equal(config.observability.traceFilePath, expected.logFilePath('trace'));
            assert.equal(config.observability.extFilePath, expected.logFilePath('ext'));
            assert.equal(workflowsRootDir(), expected.workflowsDir);
            assert.equal(resolvePaths().userDataRoot, expected.profileDir);
        });

        // Explicit per-path environment variables still take precedence over RPA_DATA_ROOT.
        const customWorkflow = path.join(tempRoot, 'custom-workflows');
        const customProfile = path.join(tempRoot, 'custom-profile');
        const customCheckpoint = path.join(tempRoot, 'custom-cp.json');
        await withEnv({
            RPA_DATA_ROOT: tempRoot,
            RPA_WORKFLOW_ROOT: customWorkflow,
            RPA_USER_DATA_DIR: customProfile,
            RUNNER_CHECKPOINT_FILE_PATH: customCheckpoint,
        }, () => {
            const config = loadRunnerConfig();
            assert.equal(config.checkpointPolicy.filePath, customCheckpoint);
            assert.equal(workflowsRootDir(), customWorkflow);
            assert.equal(resolvePaths().userDataRoot, customProfile);
        });
    } finally {
        await fs.rm(tempRoot, {recursive: true, force: true});
    }
});

test('composeWorkspaceAgentDependencies stores both runner_config.json and model API key inside RPA_DATA_ROOT', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-agent-data-root-'));
    const dataRoot = path.join(tempRoot, 'nested-data-root');
    try {
        await withEnv({
            RPA_DATA_ROOT: dataRoot,
            RUNNER_CONFIG_PATH: undefined,
            RUNNER_AGENT_SESSION_STORAGE_ROOT: undefined,
            RUNNER_AGENT_REPORT_ROOT: undefined,
        }, async () => {
            const config = loadRunnerConfig();
            const composed = await composeWorkspaceAgentDependencies(config, {
                env: {...process.env},
            });
            const status = await composed.modelSettings.configure({
                provider: 'openai-compatible',
                model: 'demo-model',
                baseUrl: 'https://example.test/v1',
                apiKey: 'secret-in-data-root',
            });
            assert.equal(status.configured, true);
            assert.equal(status.credentialConfigured, true);

            const expected = resolveDataPaths(dataRoot);
            const persistedConfig = JSON.parse(await fs.readFile(expected.configPath, 'utf8')) as {
                agent: {model: {apiKeyRef: string}};
            };
            assert.equal(persistedConfig.agent.model.apiKeyRef, 'file:.rpa/secrets/model-api-key');

            const secretPath = path.join(expected.secretsDir, 'model-api-key');
            assert.equal((await fs.readFile(secretPath, 'utf8')).trim(), 'secret-in-data-root');
            if (process.platform !== 'win32') {
                assert.equal((await fs.stat(secretPath)).mode & 0o077, 0);
            }
            assert.equal(composed.dataDir, expected.sessionsDir);

            // Re-loading from the same RPA_DATA_ROOT resolves the stored key without restarting or re-entering it.
            const reloadedConfig = loadRunnerConfig();
            const reloaded = await composeWorkspaceAgentDependencies(reloadedConfig, {
                env: {...process.env},
            });
            assert.equal(reloaded.modelSettings.status().credentialConfigured, true);
            const binding = reloaded.modelRuntime?.resolve('openai-compatible', 'demo-model');
            assert.equal(await binding?.getApiKey?.('openai-compatible'), 'secret-in-data-root');
        });
    } finally {
        await fs.rm(tempRoot, {recursive: true, force: true});
    }
});
