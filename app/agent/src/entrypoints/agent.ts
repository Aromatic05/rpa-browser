import assert from 'node:assert/strict';
import {attachTabToRecordingManifest, cleanupRecording, ensureRecorder, isWorkspaceRecordingEnabled} from '@rpa/authoring/recording';
import {installRecorderEventSink, setRecorderRuntimeEnabled} from '@rpa/authoring/capture';
import {ensureWorkflowOnFs} from '@rpa/workflow/storage';
import {getLogger} from '@rpa/shared/logging';
import {createRuntimeLifecycle} from '../host/lifecycle';
import {createRuntimeHost} from '../host/runtime';

const TAB_PING_TIMEOUT_MS = 45_000;
const TAB_PING_WATCHDOG_INTERVAL_MS = 5_000;
const actionLog = getLogger('action');
const log = (...args: unknown[]) => {actionLog.info('[RPA:agent]', ...args);};
const logError = (...args: unknown[]) => {actionLog.error('[RPA:agent]', ...args);};
const WS_TAP_ENABLED = process.env.RPA_WS_TAP === '1';
const wsTap = (stage: string, data: Record<string, unknown>) => {
    if (WS_TAP_ENABLED) {actionLog.warning('[RPA:ws.tap]', {ts: Date.now(), stage, ...data});}
};

const host = await createRuntimeHost({
    watchPluginDev: true,
    wsTap,
    onWorkspaceWsError: (error) => {
        logError('action.dispatch.failed', {
            message: error instanceof Error ? error.message : String(error),
        });
    },
    onWorkspaceWsListening: (workspaceName, url) => {
        log('workspace WS listening', {workspaceName, url});
    },
});
log('agent composition', host.composed.describe());

process.on('unhandledRejection', (reason) => {
    actionLog.error('[RPA:agent]', 'unhandled rejection', {
        message: reason instanceof Error ? reason.message : String(reason),
        stack: reason instanceof Error ? reason.stack : undefined,
    });
});
process.on('uncaughtException', (error) => {
    actionLog.error('[RPA:agent]', 'uncaught exception', {message: error.message, stack: error.stack});
    process.exit(1);
});

const lifecycle = createRuntimeLifecycle({
    workspaceRegistry: host.workspaceRegistry,
    runtimeRegistry: host.runtimeRegistry,
    recordingState: host.recordingState,
    navDedupeWindowMs: host.navDedupeWindowMs,
    pingTimeoutMs: TAB_PING_TIMEOUT_MS,
    pingWatchdogIntervalMs: TAB_PING_WATCHDOG_INTERVAL_MS,
    emit: host.emitAction,
    ensureWorkflow: ensureWorkflowOnFs,
    ensureRecorder,
    setRecorderRuntimeEnabled,
    isWorkspaceRecordingEnabled,
    attachTabToRecordingManifest,
    cleanupRecording,
});
host.setPageHooks(lifecycle);
lifecycle.startWatchdog();

installRecorderEventSink({
    recordingState: host.recordingState,
    navDedupeWindowMs: host.navDedupeWindowMs,
    emit: host.emitAction,
    findWorkspaceNameByTabName: lifecycle.findWorkspaceNameByTabName,
    wsTap,
});

host.registerShutdown(log, lifecycle.stopWatchdog);

try {
    await host.startControl();
    if (host.workspaceRegistry.listWorkspaces().length === 0) {
        const workspace = host.workspaceRegistry.createWorkspace('default', ensureWorkflowOnFs('default'));
        assert.ok(workspace.name, 'bootstrap workspaceName missing');
        host.workspaceRegistry.setActiveWorkspace(workspace.name);
        await workspace.browser.start();
        log('workspace.bootstrap.created', {workspaceName: workspace.name});
    }
    log(`Control RPC listening on ${host.controlEndpoint()}`);
    log('Agent runtime initialized.');
    process.stdout.write(`[rpa-agent] ready: control=${host.controlEndpoint()}\n`);
} catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logError('Fatal startup error:', message);
    console.error(`[rpa-agent] startup failed: ${message}`);
    await host.close(lifecycle.stopWatchdog).catch(() => undefined);
    process.exit(1);
}
