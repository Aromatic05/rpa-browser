import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {promises as fs} from 'node:fs';
import {sendControlEval} from '@rpa/control/channel';
import {dispatch, runStep} from '../e2e_multitab_helper';
import {e2eControlEndpoint, stopE2eAgent} from '../e2e_agent_process';
import {e2eRuntimePortEnv} from '../e2e_runtime_env';
import type {StepUnion} from '@rpa/script/steps';
import type {Action} from '@rpa/shared/action';
import type {ClosedBetaModelHandle} from './faux_model_server';

/**
 * Closed-beta product acceptance session — extension-transport layer.
 *
 * Spawns the REAL headless agent (production composition) which loads the REAL
 * extension bundle into a real Chromium, then drives the product exclusively
 * through the Workspace WS Action plane (`agent.product` — the exact transport
 * the extension SW speaks) plus `browser.*` runSteps against the real page.
 * No product HTTP base URL and no bearer token enter the extension path; the
 * extension storage carries only workspaceName/wsPort (see fresh_config).
 */

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const chromiumProfileDir = (userDataDir: string): string =>
    path.join(userDataDir, 'workspaces', WORKSPACE_NAME);

const waitForChromiumProfileRelease = async (userDataDir: string, timeoutMs = 5000): Promise<boolean> => {
    const lockPath = path.join(chromiumProfileDir(userDataDir), 'SingletonLock');
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await fs.lstat(lockPath).catch(() => null) === null) {return true;}
        await sleep(50);
    }
    return await fs.lstat(lockPath).catch(() => null) === null;
};

const processGroupAlive = (pid: number | undefined): boolean => {
    if (process.platform === 'win32' || pid === undefined) {return false;}
    try {
        process.kill(-pid, 0);
        return true;
    } catch {
        return false;
    }
};

const waitForProcessGroupExit = async (pid: number | undefined, timeoutMs = 3000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (!processGroupAlive(pid)) {return true;}
        await sleep(50);
    }
    return !processGroupAlive(pid);
};

const removeStaleChromiumSingletons = async (userDataDir: string): Promise<void> => {
    const profileDir = chromiumProfileDir(userDataDir);
    await Promise.all(['SingletonLock', 'SingletonCookie', 'SingletonSocket'].map((name) =>
        fs.rm(path.join(profileDir, name), {force: true, recursive: true}).catch(() => undefined)));
};

export const WORKSPACE_NAME = 'default';

export type ClosedBetaSessionOptions = {
    modelServer?: ClosedBetaModelHandle;
    workflowRoot?: string;
    /** Optional durable Chromium profile for process-restart product journeys. */
    userDataDir?: string;
    interaction?: 'interactive' | 'headless';
    irreversibleApproval?: 'deny' | 'require-human' | 'allow';
    /** Enables the HTTP bearer-authenticated agent service. */
    auth?: {token: string};
    sessionStorageRoot?: string;
};

export type ClosedBetaSession = {
    endpoint: string;
    workspaceName: string;
    workflowRoot: string;
    sessionStorageRoot: string;
    model: {provider: string; model: string; baseUrl: string} | null;
    close: () => Promise<void>;
    product: (command: Record<string, unknown>) => Promise<unknown>;
    dispatch: (type: string, payload?: Record<string, unknown>) => Promise<Action>;
    runStep: (step: StepUnion) => Promise<{ok: boolean; data?: unknown; error?: {code?: string; message?: string}}>;
    evaluate: <T>(expression: string) => Promise<T>;
    /** Opens a new tab, activates it, and navigates to url. Returns the tab name. */
    openTab: (url: string) => Promise<string>;
};

const assertExtensionBuildReady = async (cwd: string): Promise<void> => {
    const rootStamp = path.resolve(cwd, '..', '..', '.dev', 'extension-build.json');
    const stamp = await fs.readFile(rootStamp, 'utf8');
    const parsed = JSON.parse(stamp) as {mainExtensionPath?: unknown};
    if (typeof parsed.mainExtensionPath !== 'string') {
        throw new Error('extension build stamp is incomplete; run `pnpm build:extension` again');
    }
    const mainStat = await fs.stat(parsed.mainExtensionPath).catch(() => null);
    if (!mainStat?.isDirectory()) {
        throw new Error(`extension build main path is missing: ${parsed.mainExtensionPath}`);
    }
};

export const startClosedBetaSession = async (
    options: ClosedBetaSessionOptions = {},
): Promise<ClosedBetaSession> => {
    const cwd = path.resolve(process.cwd());
    await assertExtensionBuildReady(cwd);

    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-closed-beta-'));
    const userDataDir = options.userDataDir ?? path.join(tempRoot, 'user-data');
    const endpoint = e2eControlEndpoint(tempRoot);
    const workflowRoot = options.workflowRoot ?? path.join(tempRoot, 'workflow');
    const sessionStorageRoot = options.sessionStorageRoot ?? path.join(tempRoot, 'session-storage');
    const reportRoot = path.join(sessionStorageRoot, 'reports');
    const runnerConfigPath = path.join(tempRoot, 'runner_config.json');
    await fs.mkdir(userDataDir, {recursive: true});
    await fs.mkdir(workflowRoot, {recursive: true});
    await fs.mkdir(sessionStorageRoot, {recursive: true});

    const provider = options.modelServer?.provider ?? 'closed-beta';
    const model = options.modelServer?.model ?? 'closed-beta-model';

    const modelEnv = options.modelServer
        ? {
            RUNNER_AGENT_PROVIDER: provider,
            RUNNER_AGENT_MODEL: model,
            RUNNER_AGENT_BASE_URL: options.modelServer.baseUrl,
          }
        : {};

    // Run the same Agent entrypoint as `pnpm dev:headless` directly under Node.
    // Keeping the Agent itself as the process-group leader lets SIGTERM reach
    // its registered graceful shutdown handler instead of terminating pnpm and
    // Chromium concurrently.
    const proc = spawn(process.execPath, ['--import', 'tsx', 'src/entrypoints/agent.ts'], {
        cwd,
        // Keep the full Agent -> Chromium tree in an isolated process
        // group so test teardown can release persistent Chromium profiles
        // deterministically if graceful shutdown ever needs a fallback.
        detached: process.platform !== 'win32',
        env: {
            ...process.env,
            ...e2eRuntimePortEnv(),
            // Product acceptance exercises the persistent extension path used
            // by `dev:headless`. Do not let an ambient developer setting switch
            // this harness into CDP mode with different profile semantics.
            RPA_BROWSER_MODE: 'extension',
            RPA_BROWSER_LANG: 'en-US',
            LANG: 'en_US.UTF-8',
            LC_ALL: 'en_US.UTF-8',
            LANGUAGE: 'en_US:en',
            RPA_HEADLESS: 'true',
            RPA_CONTROL_EVAL: '1',
            RPA_CONTROL_ENDPOINT: endpoint,
            RPA_USER_DATA_DIR: userDataDir,
            RPA_WORKFLOW_ROOT: workflowRoot,
            RUNNER_CONFIG_PATH: runnerConfigPath,
            RPA_AGENT_API_KEY: 'closed-beta-key',
            ...modelEnv,
            RUNNER_AGENT_INTERACTION: options.interaction ?? 'interactive',
            RUNNER_AGENT_SESSION_STORAGE_ROOT: sessionStorageRoot,
            RUNNER_AGENT_REPORT_ROOT: reportRoot,
            ...(options.irreversibleApproval
                ? {RUNNER_AGENT_GOVERNANCE_IRREVERSIBLE_APPROVAL: options.irreversibleApproval}
                : {}),
            ...(options.auth
                ? {RUNNER_AGENT_AUTH_ENABLED: 'true', RPA_AGENT_AUTH_TOKEN: options.auth.token}
                : {}),
        },
        stdio: 'pipe',
    });
    const signalProcessTree = (signal: NodeJS.Signals): void => {
        try {
            if (process.platform !== 'win32' && proc.pid !== undefined) {
                process.kill(-proc.pid, signal);
                return;
            }
            if (process.platform === 'win32') {
                void stopE2eAgent(proc);
                return;
            }
            proc.kill(signal);
        } catch {
            // The process group already exited.
        }
    };

    let stderr = '';
    let stdout = '';
    proc.stderr.on('data', (chunk) => {
        stderr += String(chunk);
        if (stderr.length > 16_000) {
            stderr = stderr.slice(-16_000);
        }
    });
    proc.stdout.on('data', (chunk) => {
        stdout += String(chunk);
        if (stdout.length > 16_000) {
            stdout = stdout.slice(-16_000);
        }
    });

    const deadline = Date.now() + 45_000;
    let ready = false;
    let lastProbe: unknown = null;
    while (Date.now() < deadline) {
        if (proc.exitCode !== null) {
            throw new Error(`closed-beta agent exited during startup (${String(proc.exitCode)})\n${stderr}\n${stdout}`);
        }
        try {
            const probe = await sendControlEval(
                {source: 'const w = ctx?.resolveWorkspace?.("default"); const tabs = w?.tabs?.listTabs?.() ?? []; return { ready: !!ctx?.dispatch && !!ctx?.runStep && w?.browserSession?.status === "running" && tabs.length > 0, browserStatus: w?.browserSession?.status ?? null, wsPort: w?.browserSession?.wsPort ?? null, cdpPort: w?.browserSession?.cdpPort ?? null, tabCount: tabs.length };', timeoutMs: 2000},
                {endpoint, timeoutMs: 2000},
            );
            lastProbe = probe.result;
            if (probe.ok && (probe.result as {ready?: boolean})?.ready) {
                ready = true;
                break;
            }
        } catch {
            // agent still booting
        }
        await sleep(100);
    }
    if (!ready) {
        signalProcessTree('SIGKILL');
        throw new Error(`closed-beta agent startup timeout; lastProbe=${JSON.stringify(lastProbe)}\n${stderr}\n${stdout}`);
    }

    const endpointValue = endpoint;
    return {
        endpoint: endpointValue,
        workspaceName: WORKSPACE_NAME,
        workflowRoot,
        sessionStorageRoot,
        model: options.modelServer
            ? {provider, model, baseUrl: options.modelServer.baseUrl}
            : null,
        close: async () => {
            if (proc.exitCode === null) {
                // Signal only the Agent first. Its registered shutdown path
                // closes the workspace browser/context and waits for the
                // persistent profile to be released before exiting.
                proc.kill('SIGTERM');
                await new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, 10_000);
                    proc.once('exit', () => {
                        clearTimeout(timer);
                        resolve();
                    });
                });
            }
            // Give structured shutdown a grace window before escalating to the
            // isolated process group. This avoids killing Chromium while the
            // Agent is still closing its persistent context.
            let released = await waitForChromiumProfileRelease(userDataDir, 5000);
            if (!released) {
                signalProcessTree('SIGTERM');
                await waitForProcessGroupExit(proc.pid, 2000);
                released = await waitForChromiumProfileRelease(userDataDir, 2000);
            }
            if (!released) {
                signalProcessTree('SIGKILL');
                await waitForProcessGroupExit(proc.pid, 3000);
                released = await waitForChromiumProfileRelease(userDataDir, 1000);
            }
            if (!released && !processGroupAlive(proc.pid)) {
                // SIGKILL cannot run Chromium's singleton cleanup. This profile
                // belongs exclusively to the test session, and the owning
                // process group is gone, so removing only stale singleton
                // artifacts is safe before a deliberate process restart.
                await removeStaleChromiumSingletons(userDataDir);
            }
            await fs.rm(tempRoot, {recursive: true, force: true}).catch(() => undefined);
        },
        product: async (command) => {
            const reply = await dispatch(endpointValue, productAction(command));
            if (reply.type !== 'agent.product.result') {
                throw new Error(`agent.product failed (${reply.type}): ${JSON.stringify(reply.payload ?? {})}`);
            }
            return reply.payload;
        },
        dispatch: async (type, payload = {}) => dispatch(endpointValue, workspaceAction(type, payload)),
        runStep: async (step) => {
            const result = await runStep(endpointValue, WORKSPACE_NAME, step);
            return result;
        },
        evaluate: async <T>(expression: string) => {
            const result = await runStep(endpointValue, WORKSPACE_NAME, {
                id: `evaluate-${Math.random().toString(36).slice(2)}`,
                name: 'browser.evaluate',
                args: {expression},
            } as StepUnion);
            if (!result.ok) {
                throw new Error(`browser.evaluate failed: ${JSON.stringify(result.error || {})}`);
            }
            return result.data as T;
        },
        openTab: async (url) => {
            const opened = await dispatch(endpointValue, workspaceAction('tab.open', {startUrl: url, source: 'e2e.closed-beta'}));
            if (opened.type !== 'tab.open.result') {
                throw new Error(`tab.open failed (${opened.type}): ${JSON.stringify(opened.payload ?? {})}`);
            }
            const tabName = typeof (opened.payload as {createId?: unknown} | undefined)?.createId === 'string'
                ? ((opened.payload as {createId: string}).createId).trim()
                : '';
            if (!tabName) {
                throw new Error('tab.open did not return createId');
            }
            const openedDeadline = Date.now() + 30_000;
            let discovered = false;
            while (Date.now() < openedDeadline) {
                const listed = await dispatch(endpointValue, workspaceAction('tab.list', {}));
                const tabs = ((listed.payload ?? {}) as {tabs?: Array<{tabName: string}>}).tabs ?? [];
                if (tabs.some((tab) => tab.tabName === tabName)) {
                    discovered = true;
                    break;
                }
                await sleep(200);
            }
            if (!discovered) {
                throw new Error(`opened closed-beta tab was not discovered: ${tabName}`);
            }
            const switched = await runStep(
                endpointValue,
                WORKSPACE_NAME,
                stepOf('switch-tab', 'browser.switch_tab', {tabName}),
            );
            if (!switched.ok) {
                throw new Error(`browser.switch_tab failed: ${JSON.stringify(switched.error || {})}`);
            }
            const navigated = await runStep(endpointValue, WORKSPACE_NAME, stepOf('goto', 'browser.goto', {url}));
            if (!navigated.ok) {
                throw new Error(`browser.goto failed: ${JSON.stringify(navigated.error || {})}`);
            }
            return tabName;
        },
    };
};

const workspaceAction = (type: string, payload: Record<string, unknown>): Action => ({
    v: 1,
    id: crypto.randomUUID(),
    type,
    workspaceName: WORKSPACE_NAME,
    payload,
    at: Date.now(),
});

const productAction = (command: Record<string, unknown>): Action => ({
    v: 1,
    id: crypto.randomUUID(),
    type: 'agent.product',
    workspaceName: WORKSPACE_NAME,
    payload: command,
    at: Date.now(),
});

const stepOf = <T extends StepUnion['name']>(
    id: string,
    name: T,
    args: Extract<StepUnion, {name: T}>['args'],
): Extract<StepUnion, {name: T}> => ({id, name, args} as unknown as Extract<StepUnion, {name: T}>);

/** Polls a predicate against the product surface until it settles. */
export const pollProduct = async <T>(
    fn: () => Promise<T | null | false>,
    timeoutMs: number,
    intervalMs = 250,
): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    let last: T | null | false = null;
    while (Date.now() < deadline) {
        last = await fn();
        if (last) {
            return last as T;
        }
        await sleep(intervalMs);
    }
    throw new Error(`product surface did not settle within ${String(timeoutMs)}ms (last=${JSON.stringify(last)})`);
};