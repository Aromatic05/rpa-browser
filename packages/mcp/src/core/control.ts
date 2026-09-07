import type {ExecutorActionInput} from '@rpa/executor/context';
import type {ExecutorActionResult} from '@rpa/executor/context';
import { replyAction } from '@rpa/shared/action';
import { ActionError } from '@rpa/shared/action';
import { ERROR_CODES } from '@rpa/shared/action';
import type {
    WorkspaceService,
    WorkspaceServiceStartResult,
    WorkspaceServiceStopResult,
    WorkspaceServiceStatusResult,
} from '@rpa/executor/runtime';

export type McpControl = {
    start: () => Promise<WorkspaceServiceStartResult>;
    stop: () => Promise<WorkspaceServiceStopResult>;
    status: () => WorkspaceServiceStatusResult;
    handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult>;
};

export const createMcpControl = (service: WorkspaceService): McpControl => ({
    start: () => service.start(),
    stop: () => service.stop(),
    status: () => service.status(),

    handle: async (input) => {
        const { action, workspace } = input;

        switch (action.type) {
            case 'mcp.start': {
                const result = await workspace.mcp.start();
                return {
                    reply: replyAction(action, {
                        workspaceName: result.workspaceName,
                        serviceName: result.serviceName,
                        port: result.port,
                        status: result.status,
                    }),
                    events: [],
                };
            }

            case 'mcp.stop': {
                const result = await workspace.mcp.stop();
                return {
                    reply: replyAction(action, {
                        workspaceName: result.workspaceName,
                        serviceName: result.serviceName,
                        status: result.status,
                    }),
                    events: [],
                };
            }

            case 'mcp.status': {
                const result = workspace.mcp.status();
                return {
                    reply: replyAction(action, {
                        workspaceName: result.workspaceName,
                        serviceName: result.serviceName,
                        port: result.port,
                        status: result.status,
                    }),
                    events: [],
                };
            }

            default:
                throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, `unsupported mcp action: ${action.type}`);
        }
    },
});
