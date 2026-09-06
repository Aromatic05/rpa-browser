import path from 'node:path';
import {
    cleanupRecording,
    ensureRecorder,
    isWorkspaceRecordingEnabled,
} from '@rpa/executor/recording';
import {ensureWorkflowOnFs} from '@rpa/executor/workflow';
import {getLogger} from '@rpa/platform/logging';
import {createMcpPageLifecycle} from '../host/lifecycle';
import {createRuntimeHost} from '../host/runtime';

if (!process.env.RPA_USER_DATA_DIR) {
    process.env.RPA_USER_DATA_DIR = path.resolve(process.cwd(), '.user-data-mcp');
}

const actionLog = getLogger('action');
const logNotice = (...args: unknown[]) => {actionLog.warning('[RPA:mcp]', ...args);};
const logError = (...args: unknown[]) => {actionLog.error('[RPA:mcp]', ...args);};

const host = await createRuntimeHost({
    onWorkspaceWsError: (error) => {
        logError('action.dispatch.failed', error instanceof Error ? error.message : String(error));
    },
    onWorkspaceWsListening: (workspaceName, url) => {
        logNotice('workspace WS listening', {workspaceName, url});
    },
});
logNotice('agent composition', host.composed.describe());

host.setPageHooks(createMcpPageLifecycle({
    workspaceRegistry: host.workspaceRegistry,
    runtimeRegistry: host.runtimeRegistry,
    recordingState: host.recordingState,
    navDedupeWindowMs: host.navDedupeWindowMs,
    log: logNotice,
    ensureRecorder,
    isWorkspaceRecordingEnabled,
    cleanupRecording,
}));
host.registerShutdown(logNotice);

try {
    await host.startControl();
    logNotice(`Control RPC listening on ${host.controlEndpoint()}`);
    const workspace = host.workspaceRegistry.createWorkspace('default', ensureWorkflowOnFs('default'));
    await workspace.executor.browser.start();
    logNotice('Playwright Chromium launched with extension.');
    const mcpResult = await workspace.executor.mcp.start();
    logNotice('Workspace MCP server started', {
        workspaceName: mcpResult.workspaceName,
        serviceName: mcpResult.serviceName,
        port: mcpResult.port,
        status: mcpResult.status,
    });
} catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logError('Failed to launch MCP server:', message);
    await host.close().catch(() => undefined);
    process.exit(1);
}
