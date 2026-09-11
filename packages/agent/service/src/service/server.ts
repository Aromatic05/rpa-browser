import http from 'node:http';
import {AgentRequestError, parseAgentRunRequest} from '@rpa/harness/execution';
import {
    InteractionConcurrencyError,
    InteractionStateError,
    InteractionValidationError,
} from '@rpa/harness/interaction';
import {SessionCancelledError, ActivityConflictError, type SessionManager} from '@rpa/harness/session';
import {ProductFaultError} from '@rpa/shared/product';
import type {ProductController} from '../product';
import {makeProductFault, productFaultHttpStatus} from '../product/fault';
import type {AgentServiceSecurity} from './security/contracts';
import {authorizeHttpEndpoint, readJsonBody, writeJson, writeJsonSafe} from './http/io';
import {handleProductHttpRequest} from './http/product';
import {handleSessionHttpRequest} from './http/session';

export type AgentHttpServerOptions = {
    manager: SessionManager;
    /** The single service-owned ProductController. The HTTP product routes are a
     *  thin adapter over this exact controller so events/read cursors stay
     *  coherent with the `agent.product` Action plane. */
    product: ProductController;
    workspaceName: string;
    port: number;
    host?: string;
    agentPath?: string;
    healthPath?: string;
    log?: (...args: unknown[]) => void;
    security?: AgentServiceSecurity;
};

export const createAgentHttpServer = async (
    options: AgentHttpServerOptions,
): Promise<{stop: () => Promise<void>}> => {
    const host = options.host || process.env.RPA_AGENT_HOST || '127.0.0.1';
    const agentPath = options.agentPath || process.env.RPA_AGENT_PATH || '/agent';
    const healthPath = options.healthPath || process.env.RPA_AGENT_HEALTH_PATH || '/health';
    const sessionsPath = `${agentPath}/sessions`;
    const productPath = `${agentPath}/product`;
    const security = options.security;

    const server = http.createServer((req, res) => {
        let pathname = '';
        void (async () => {
            const url = new URL(req.url || '/', `http://${req.headers.host || `${host}:${String(options.port)}`}`);
            pathname = url.pathname;

            if (req.method === 'GET' && pathname === healthPath) {
                writeJson(res, 200, {
                    ok: true,
                    serviceName: 'agent',
                    workspaceName: options.workspaceName,
                    agentPath,
                });
                return;
            }

            if (req.method === 'POST' && pathname === agentPath) {
                if (!await authorizeHttpEndpoint(req, res, security, 'run')) {return;}
                const request = parseAgentRunRequest(await readJsonBody(req));
                const {sessionId, result} = await options.manager.runTracked(request);
                res.setHeader('x-session-id', sessionId);
                writeJson(res, 200, result);
                return;
            }

            if (await handleSessionHttpRequest({
                req,
                res,
                pathname,
                sessionsPath,
                manager: options.manager,
                ...(security ? {security} : {}),
            })) {return;}

            if (await handleProductHttpRequest({
                req,
                res,
                pathname,
                productPath,
                product: options.product,
                ...(security ? {security} : {}),
            })) {return;}

            writeJsonSafe(res, 404, {error: 'not found'}, security);
        })().catch((error) => {
            options.log?.('agent http handler error', error);
            if (res.headersSent) {
                res.end();
                return;
            }
            if (error instanceof ProductFaultError) {
                writeJsonSafe(res, productFaultHttpStatus(error.fault), {fault: error.fault}, security);
                return;
            }
            if (pathname === productPath || pathname.startsWith(`${productPath}/`)) {
                const fault = error instanceof AgentRequestError || error instanceof SyntaxError || error instanceof InteractionValidationError
                    ? makeProductFault('ERR_BAD_ARGS', 'The product request is not valid.')
                    : error instanceof ActivityConflictError
                        ? makeProductFault('ERR_ACTIVITY_CONFLICT', 'The workspace is already in use by another activity.', 'workspace')
                        : error instanceof SessionCancelledError
                            ? makeProductFault('ERR_CANCELLED', 'The task was cancelled.')
                            : error instanceof InteractionConcurrencyError
                                ? makeProductFault('ERR_STALE', 'The interaction changed before this action could be applied. Refresh and try again.')
                                : error instanceof InteractionStateError
                                    ? makeProductFault('ERR_BAD_STATE', 'This interaction action is not available in the current state.')
                                    : makeProductFault('ERR_INTERNAL', 'The product action failed.');
                writeJsonSafe(res, productFaultHttpStatus(fault), {fault}, security);
                return;
            }
            if (error instanceof AgentRequestError || error instanceof SyntaxError || error instanceof InteractionValidationError) {
                writeJsonSafe(res, 400, {error: error.message}, security);
                return;
            }
            if (error instanceof ActivityConflictError) {
                writeJsonSafe(res, 409, {error: error.message, code: error.code}, security);
                return;
            }
            if (error instanceof SessionCancelledError) {
                writeJsonSafe(res, 409, {error: error.message}, security);
                return;
            }
            if (error instanceof InteractionConcurrencyError || error instanceof InteractionStateError) {
                writeJsonSafe(res, 409, {error: error.message, code: error.code}, security);
                return;
            }
            writeJsonSafe(res, 500, {error: error instanceof Error ? error.message : String(error)}, security);
        });
    });

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(options.port, host, resolve);
    });

    return {
        stop: async () => {
            await new Promise<void>((resolve, reject) => {
                server.close((error) => {
                    if (error) {reject(error); return;}
                    resolve();
                });
            });
        },
    };
};
