/**
 * 配置加载器：负责读取本地配置文件并合并环境变量覆盖。
 *
 * 约定：
 * - 默认读取 .rpa/runner_config.json（可用 RUNNER_CONFIG_PATH 覆盖）
 * - 环境变量以 RUNNER_ 前缀覆盖默认值（仅支持常用字段）
 * - 采用浅层对象递归合并（仅 JSON）
 */

import fs from 'node:fs';
import path from 'node:path';
import { defaultRunnerConfig } from './defaults';
import { resolveConfiguredDataPaths, type DataRootPaths } from './data_paths';
import { assertValidAgentConfig } from './validate';
import type { RunnerConfig } from './config_schema';

const defaultConfigPath = () =>
    path.resolve(process.cwd(), '.rpa/runner_config.json');

const configSourcePaths = new WeakMap<RunnerConfig, string>();

/** Preserve configuration provenance without adding transport-visible fields. */
export const runnerConfigSourcePath = (config: RunnerConfig): string | undefined =>
    configSourcePaths.get(config);

const readJsonIfExists = (filePath: string): Partial<RunnerConfig> | null => {
    try {
        if (!fs.existsSync(filePath)) {return null;}
        const raw = fs.readFileSync(filePath, 'utf-8');
        return JSON.parse(raw) as Partial<RunnerConfig>;
    } catch {
        return null;
    }
};

const asRecord = (value: unknown): Record<string, unknown> =>
    (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;

const mergeDeep = <T extends Record<string, unknown>>(base: T, patch?: Partial<T>): T => {
    if (!patch) {return base;}
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [key, value] of Object.entries(patch)) {
        if (!Object.hasOwn(base, key)) {continue;}
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            out[key] = mergeDeep(asRecord(out[key]), value as Record<string, unknown>);
        } else if (value !== undefined) {
            out[key] = value;
        }
    }
    return out as T;
};

const envNumber = (name: string) =>
    process.env[name] !== undefined ? Number(process.env[name]) : undefined;

const envBool = (name: string) =>
    process.env[name] !== undefined ? process.env[name] === 'true' : undefined;

const envCsv = (name: string) =>
    process.env[name] !== undefined
        ? process.env[name]
              .split(',')
              .map((item) => item.trim())
              .filter((item) => item.length > 0)
        : undefined;

const applyEnvOverrides = (config: RunnerConfig): RunnerConfig => {
    const patch: Partial<RunnerConfig> = {};
    const set = (path: string[], value: unknown) => {
        if (value === undefined) {return;}
        let cursor: Record<string, unknown> = patch;
        for (let i = 0; i < path.length - 1; i += 1) {
            const key = path[i];
            const next = cursor[key];
            const nextObject = next && typeof next === 'object' ? next as Record<string, unknown> : {};
            cursor[key] = nextObject;
            cursor = nextObject;
        }
        cursor[path[path.length - 1]] = value;
    };

    set(['waitPolicy', 'defaultTimeoutMs'], envNumber('RUNNER_DEFAULT_TIMEOUT_MS'));
    set(['waitPolicy', 'interactionTimeoutMs'], envNumber('RUNNER_INTERACTION_TIMEOUT_MS'));
    set(['waitPolicy', 'navigationTimeoutMs'], envNumber('RUNNER_NAVIGATION_TIMEOUT_MS'));
    set(['waitPolicy', 'a11ySnapshotTimeoutMs'], envNumber('RUNNER_A11Y_SNAPSHOT_TIMEOUT_MS'));
    set(['waitPolicy', 'visibleTimeoutMs'], envNumber('RUNNER_VISIBLE_TIMEOUT_MS'));
    set(['waitPolicy', 'pageReadyTimeoutMs'], envNumber('RUNNER_PAGE_READY_TIMEOUT_MS'));
    set(['waitPolicy', 'candidateClickTimeoutMs'], envNumber('RUNNER_CANDIDATE_CLICK_TIMEOUT_MS'));
    set(['waitPolicy', 'highlightBeforeActionMs'], envNumber('RUNNER_HIGHLIGHT_BEFORE_ACTION_MS'));
    set(['waitPolicy', 'settleTimeoutMs'], envNumber('RUNNER_SETTLE_TIMEOUT_MS'));
    set(['retryPolicy', 'enabled'], envBool('RUNNER_RETRY_ENABLED'));
    set(['retryPolicy', 'maxAttempts'], envNumber('RUNNER_RETRY_MAX_ATTEMPTS'));
    set(['retryPolicy', 'backoffMs'], envNumber('RUNNER_RETRY_BACKOFF_MS'));
    set(['humanPolicy', 'enabled'], envBool('RUNNER_HUMAN_ENABLED'));
    set(['humanPolicy', 'clickDelayMsRange', 'min'], envNumber('RUNNER_CLICK_DELAY_MIN_MS'));
    set(['humanPolicy', 'clickDelayMsRange', 'max'], envNumber('RUNNER_CLICK_DELAY_MAX_MS'));
    set(['humanPolicy', 'typeDelayMsRange', 'min'], envNumber('RUNNER_TYPE_DELAY_MIN_MS'));
    set(['humanPolicy', 'typeDelayMsRange', 'max'], envNumber('RUNNER_TYPE_DELAY_MAX_MS'));
    set(['observability', 'traceEnabled'], envBool('RUNNER_TRACE_ENABLED'));
    set(['observability', 'traceLogArgs'], envBool('RUNNER_TRACE_LOG_ARGS'));
    set(['observability', 'consoleLogLevel'], process.env.RUNNER_CONSOLE_LOG_LEVEL);
    set(['observability', 'fileLogLevel'], process.env.RUNNER_FILE_LOG_LEVEL);
    set(['observability', 'traceConsoleEnabled'], envBool('RUNNER_TRACE_CONSOLE_ENABLED'));
    set(['observability', 'traceFileEnabled'], envBool('RUNNER_TRACE_FILE_ENABLED'));
    set(['observability', 'traceFilePath'], process.env.RUNNER_TRACE_FILE_PATH);
    set(['observability', 'stepConsoleEnabled'], envBool('RUNNER_STEP_CONSOLE_ENABLED'));
    set(['observability', 'stepFileEnabled'], envBool('RUNNER_STEP_FILE_ENABLED'));
    set(['observability', 'stepFilePath'], process.env.RUNNER_STEP_FILE_PATH);
    set(['observability', 'actionConsoleEnabled'], envBool('RUNNER_ACTION_CONSOLE_ENABLED'));
    set(['observability', 'actionFileEnabled'], envBool('RUNNER_ACTION_FILE_ENABLED'));
    set(['observability', 'actionFilePath'], process.env.RUNNER_ACTION_FILE_PATH);
    set(['observability', 'recordConsoleEnabled'], envBool('RUNNER_RECORD_CONSOLE_ENABLED'));
    set(['observability', 'recordFileEnabled'], envBool('RUNNER_RECORD_FILE_ENABLED'));
    set(['observability', 'recordFilePath'], process.env.RUNNER_RECORD_FILE_PATH);
    set(['observability', 'infraConsoleEnabled'], envBool('RUNNER_INFRA_CONSOLE_ENABLED'));
    set(['observability', 'infraFileEnabled'], envBool('RUNNER_INFRA_FILE_ENABLED'));
    set(['observability', 'infraFilePath'], process.env.RUNNER_INFRA_FILE_PATH);
    set(['observability', 'extConsoleEnabled'], envBool('RUNNER_EXT_CONSOLE_ENABLED'));
    set(['observability', 'extFileEnabled'], envBool('RUNNER_EXT_FILE_ENABLED'));
    set(['observability', 'extFilePath'], process.env.RUNNER_EXT_FILE_PATH);
    set(['observability', 'entityConsoleEnabled'], envBool('RUNNER_ENTITY_CONSOLE_ENABLED'));
    set(['observability', 'entityFileEnabled'], envBool('RUNNER_ENTITY_FILE_ENABLED'));
    set(['observability', 'entityFilePath'], process.env.RUNNER_ENTITY_FILE_PATH);
    set(['observability', 'dslConsoleEnabled'], envBool('RUNNER_DSL_CONSOLE_ENABLED'));
    set(['observability', 'dslFileEnabled'], envBool('RUNNER_DSL_FILE_ENABLED'));
    set(['observability', 'dslFilePath'], process.env.RUNNER_DSL_FILE_PATH);
    set(['checkpointPolicy', 'enabled'], envBool('RUNNER_CHECKPOINT_ENABLED'));
    set(['checkpointPolicy', 'filePath'], process.env.RUNNER_CHECKPOINT_FILE_PATH);
    set(['checkpointPolicy', 'flushIntervalMs'], envNumber('RUNNER_CHECKPOINT_FLUSH_INTERVAL_MS'));
    set(['mcpPolicy', 'enabledToolGroups'], envCsv('RUNNER_MCP_TOOL_GROUPS'));
    set(['mcpPolicy', 'enableTools'], envCsv('RUNNER_MCP_ENABLE_TOOLS'));
    set(['mcpPolicy', 'disableTools'], envCsv('RUNNER_MCP_DISABLE_TOOLS'));

    set(['agent', 'model', 'provider'], process.env.RUNNER_AGENT_PROVIDER);
    set(['agent', 'model', 'model'], process.env.RUNNER_AGENT_MODEL);
    set(['agent', 'model', 'baseUrl'], process.env.RUNNER_AGENT_BASE_URL);
    set(['agent', 'model', 'apiKeyRef'], process.env.RUNNER_AGENT_API_KEY_REF);
    set(['agent', 'service', 'host'], process.env.RUNNER_AGENT_SERVICE_HOST);
    set(['agent', 'service', 'port'], envNumber('RUNNER_AGENT_SERVICE_PORT'));
    set(['agent', 'service', 'agentPath'], process.env.RUNNER_AGENT_SERVICE_PATH);
    set(['agent', 'service', 'healthPath'], process.env.RUNNER_AGENT_SERVICE_HEALTH_PATH);
    set(['agent', 'governance', 'maxToolCalls'], envNumber('RUNNER_AGENT_GOVERNANCE_MAX_TOOL_CALLS'));
    set(['agent', 'governance', 'maxWorldEffects'], envNumber('RUNNER_AGENT_GOVERNANCE_MAX_WORLD_EFFECTS'));
    set(['agent', 'governance', 'maxPostErrorEffects'], envNumber('RUNNER_AGENT_GOVERNANCE_MAX_POST_ERROR_EFFECTS'));
    set(['agent', 'governance', 'maxRecoveryAttempts'], envNumber('RUNNER_AGENT_GOVERNANCE_MAX_RECOVERY_ATTEMPTS'));
    set(['agent', 'governance', 'wallClockDeadlineMs'], envNumber('RUNNER_AGENT_GOVERNANCE_WALL_CLOCK_DEADLINE_MS'));
    set(['agent', 'governance', 'irreversibleApproval'], process.env.RUNNER_AGENT_IRREVERSIBLE_APPROVAL);
    set(['agent', 'sessions', 'storageRoot'], process.env.RUNNER_AGENT_SESSION_STORAGE_ROOT);
    set(['agent', 'sessions', 'retention', 'maxAgeMs'], envNumber('RUNNER_AGENT_SESSION_MAX_AGE_MS'));
    set(['agent', 'sessions', 'retention', 'maxCount'], envNumber('RUNNER_AGENT_SESSION_MAX_COUNT'));
    set(['agent', 'reports', 'root'], process.env.RUNNER_AGENT_REPORT_ROOT);
    set(['agent', 'reports', 'retention', 'maxAgeMs'], envNumber('RUNNER_AGENT_REPORT_MAX_AGE_MS'));
    set(['agent', 'reports', 'retention', 'maxCount'], envNumber('RUNNER_AGENT_REPORT_MAX_COUNT'));
    set(['agent', 'auth', 'enabled'], envBool('RUNNER_AGENT_AUTH_ENABLED'));
    set(['agent', 'auth', 'tokenRef'], process.env.RUNNER_AGENT_AUTH_TOKEN_REF);
    set(['agent', 'interaction'], process.env.RUNNER_AGENT_INTERACTION);

    return mergeDeep(config, patch);
};

const dataRootDefaults = (paths: DataRootPaths): Partial<RunnerConfig> => ({
    observability: {
        ...defaultRunnerConfig.observability,
        traceFilePath: paths.logFilePath('trace'),
        stepFilePath: paths.logFilePath('step'),
        actionFilePath: paths.logFilePath('action'),
        recordFilePath: paths.logFilePath('record'),
        infraFilePath: paths.logFilePath('infra'),
        extFilePath: paths.logFilePath('ext'),
        entityFilePath: paths.logFilePath('entity'),
        dslFilePath: paths.logFilePath('dsl'),
    },
    checkpointPolicy: {
        ...defaultRunnerConfig.checkpointPolicy,
        filePath: paths.checkpointsFile,
    },
    agent: {
        ...defaultRunnerConfig.agent,
        sessions: {
            ...defaultRunnerConfig.agent.sessions,
            storageRoot: paths.sessionsDir,
        },
        reports: {
            ...defaultRunnerConfig.agent.reports,
            root: paths.reportsDir,
        },
    },
});

export const loadRunnerConfig = (opts?: { configPath?: string }): RunnerConfig => {
    const dataPaths = resolveConfiguredDataPaths();
    const filePath = opts?.configPath || process.env.RUNNER_CONFIG_PATH || dataPaths?.configPath || defaultConfigPath();
    const baseConfig = dataPaths ? mergeDeep(defaultRunnerConfig, dataRootDefaults(dataPaths)) : defaultRunnerConfig;
    const fileConfig = readJsonIfExists(filePath);
    const merged = mergeDeep(baseConfig, fileConfig || undefined);
    const config = applyEnvOverrides(merged);
    assertValidAgentConfig(config.agent);
    configSourcePaths.set(config, path.resolve(filePath));
    return config;
};
