import os from 'node:os';
import path from 'node:path';

export type LogCategory = 'action' | 'record' | 'trace' | 'step' | 'entity' | 'dsl' | 'infra' | 'ext';

export type DataRootPaths = Readonly<{
    dataRoot: string;
    configPath: string;
    secretsDir: string;
    profileDir: string;
    workflowsDir: string;
    sessionsDir: string;
    reportsDir: string;
    checkpointsFile: string;
    logsDir: string;
    screenshotsDir: string;
    runtimeLockDir: string;
    logFilePath: (category: LogCategory) => string;
}>;

export type ResolveOsDataRootOptions = Readonly<{
    platform?: NodeJS.Platform;
    env?: Readonly<Record<string, string | undefined>>;
    homedir?: string;
}>;

const nonEmpty = (value: string | undefined): string | undefined => {
    const trimmed = value?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : undefined;
};

/**
 * Resolve the OS-standard per-user application data directory for RPA Browser.
 * Used by product (`pnpm start`) and offline bundle runtimes when `RPA_DATA_ROOT`
 * is not explicitly configured.
 */
export const resolveOsDataRoot = (options: ResolveOsDataRootOptions = {}): string => {
    const platform = options.platform ?? process.platform;
    const env = options.env ?? process.env;
    const home = options.homedir ?? os.homedir();
    const pathImpl = platform === 'win32' ? path.win32 : path.posix;
    if (platform === 'win32') {
        const localAppData = nonEmpty(env.LOCALAPPDATA) ?? pathImpl.join(home, 'AppData', 'Local');
        return pathImpl.join(localAppData, 'RPABrowser');
    }
    if (platform === 'darwin') {
        return pathImpl.join(home, 'Library', 'Application Support', 'RPABrowser');
    }
    const xdgDataHome = nonEmpty(env.XDG_DATA_HOME) ?? pathImpl.join(home, '.local', 'share');
    return pathImpl.join(xdgDataHome, 'rpa-browser');
};

/**
 * Return the explicit `RPA_DATA_ROOT` directory when set in the environment.
 * Returns `undefined` when unset so standalone callers and tests keep their
 * explicit cwd-relative defaults.
 */
export const configuredDataRoot = (
    env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined => {
    const raw = env.RPA_DATA_ROOT?.trim();
    return raw ? path.resolve(raw) : undefined;
};

/**
 * Derive the canonical directory layout under a single RPA Browser `dataRoot`.
 */
export const resolveDataPaths = (dataRoot: string): DataRootPaths => {
    const root = path.resolve(dataRoot);
    const sessionsDir = path.join(root, 'sessions');
    const logsDir = path.join(root, 'logs');
    return Object.freeze({
        dataRoot: root,
        configPath: path.join(root, 'runner_config.json'),
        secretsDir: path.join(root, '.rpa', 'secrets'),
        profileDir: path.join(root, 'profile'),
        workflowsDir: path.join(root, 'workflows'),
        sessionsDir,
        reportsDir: path.join(sessionsDir, 'reports'),
        checkpointsFile: path.join(root, 'checkpoints', 'task_runs.json'),
        logsDir,
        screenshotsDir: path.join(root, 'screenshots'),
        runtimeLockDir: path.join(root, 'runtime.lock'),
        logFilePath: (category: LogCategory): string =>
            path.join(logsDir, category, `${category}-{ts}.log`),
    });
};

export const resolveConfiguredDataPaths = (
    env: Readonly<Record<string, string | undefined>> = process.env,
): DataRootPaths | undefined => {
    const root = configuredDataRoot(env);
    return root ? resolveDataPaths(root) : undefined;
};
