import http from 'node:http';
import {AgentRequestError} from '@rpa/harness/execution';
import type {AgentServiceEndpoint, AgentServiceSecurity} from '../security/contracts';
import {authorizeAgentRequest} from '../security/guard';

export const writeJson = (res: http.ServerResponse, status: number, payload: unknown): void => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(payload));
};

export const writeJsonSafe = (
    res: http.ServerResponse,
    status: number,
    payload: unknown,
    security?: AgentServiceSecurity,
): void => {
    const sanitized = security ? security.redactionPolicy.redact(payload).value : payload;
    writeJson(res, status, sanitized);
};

export const readJsonBody = async (req: http.IncomingMessage): Promise<unknown> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<unknown>) {
        if (Buffer.isBuffer(chunk)) {
            chunks.push(chunk);
        } else if (chunk instanceof Uint8Array) {
            chunks.push(Buffer.from(chunk));
        } else {
            chunks.push(Buffer.from(String(chunk)));
        }
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) {throw new AgentRequestError('request body is required');}
    return JSON.parse(raw);
};

export const authorizeHttpEndpoint = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    security: AgentServiceSecurity | undefined,
    endpoint: AgentServiceEndpoint,
): Promise<boolean> => {
    const authz = await authorizeAgentRequest(security, req.headers.authorization, endpoint);
    if (authz.ok) {return true;}
    writeJsonSafe(res, authz.status, authz.body, security);
    return false;
};
