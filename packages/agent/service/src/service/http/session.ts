import http from 'node:http';
import {AgentRequestError, parseAgentRunRequest} from '@rpa/harness/execution';
import type {SessionManager} from '@rpa/harness/session';
import type {AgentServiceSecurity} from '../security/contracts';
import {authorizeHttpEndpoint, readJsonBody, writeJson, writeJsonSafe} from './io';

type InteractionRoute = Readonly<{
    sessionId: string;
    interactionId: string | null;
    verb: 'approve' | 'deny' | null;
}>;

const parseStatusId = (pathname: string, sessionsPath: string): string | null => {
    const prefix = `${sessionsPath}/`;
    if (!pathname.startsWith(prefix)) {return null;}
    const rest = pathname.slice(prefix.length);
    if (!rest || rest.includes('/')) {return null;}
    return rest;
};

const parseReportId = (pathname: string, sessionsPath: string): string | null => {
    const suffix = '/report';
    if (!pathname.endsWith(suffix)) {return null;}
    return parseStatusId(pathname.slice(0, -suffix.length), sessionsPath);
};

const parseCancelId = (pathname: string, sessionsPath: string): string | null => {
    if (!pathname.endsWith('/cancel')) {return null;}
    return parseStatusId(pathname.slice(0, -'/cancel'.length), sessionsPath);
};

const parseInteractionRoute = (pathname: string, sessionsPath: string): InteractionRoute | null => {
    const prefix = `${sessionsPath}/`;
    if (!pathname.startsWith(prefix)) {return null;}
    const segments = pathname.slice(prefix.length).split('/');
    if (segments.length < 2 || segments[0] === '' || segments[1] !== 'interactions') {return null;}
    const sessionId = decodeURIComponent(segments[0]);
    if (segments.length === 2) {return {sessionId, interactionId: null, verb: null};}
    if (!segments[2]) {return null;}
    const interactionId = decodeURIComponent(segments[2]);
    if (segments.length === 3) {return {sessionId, interactionId, verb: null};}
    if (segments.length === 4 && (segments[3] === 'approve' || segments[3] === 'deny')) {
        return {sessionId, interactionId, verb: segments[3]};
    }
    return null;
};

const requireRevision = (body: Record<string, unknown>): number => {
    if (typeof body.revision !== 'number' || !Number.isInteger(body.revision) || body.revision < 0) {
        throw new AgentRequestError('revision must be a non-negative integer');
    }
    return body.revision;
};

const requireActor = (body: Record<string, unknown>, field: string): string => {
    if (typeof body[field] !== 'string' || body[field].trim().length === 0) {
        throw new AgentRequestError(`${field} is required`);
    }
    return body[field].trim();
};

export const handleSessionHttpRequest = async (input: Readonly<{
    req: http.IncomingMessage;
    res: http.ServerResponse;
    pathname: string;
    sessionsPath: string;
    manager: SessionManager;
    security?: AgentServiceSecurity;
}>): Promise<boolean> => {
    const {req, res, pathname, sessionsPath, manager, security} = input;

    if (pathname === sessionsPath) {
        if (req.method === 'POST') {
            if (!await authorizeHttpEndpoint(req, res, security, 'sessionStart')) {return true;}
            const request = parseAgentRunRequest(await readJsonBody(req));
            writeJson(res, 202, manager.start(request));
            return true;
        }
        if (req.method === 'GET') {
            if (!await authorizeHttpEndpoint(req, res, security, 'sessionList')) {return true;}
            writeJson(res, 200, {sessions: manager.list()});
            return true;
        }
        writeJsonSafe(res, 405, {error: 'method not allowed'}, security);
        return true;
    }

    const reportId = parseReportId(pathname, sessionsPath);
    if (reportId !== null && req.method === 'GET') {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionReport')) {return true;}
        const report = manager.report(reportId);
        if (!report) {writeJsonSafe(res, 404, {error: 'session report not found'}, security); return true;}
        writeJson(res, 200, report);
        return true;
    }

    const statusId = parseStatusId(pathname, sessionsPath);
    if (statusId !== null && req.method === 'GET') {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionStatus')) {return true;}
        const snapshot = manager.status(statusId);
        if (!snapshot) {writeJsonSafe(res, 404, {error: 'session not found'}, security); return true;}
        writeJson(res, 200, snapshot);
        return true;
    }

    const cancelId = parseCancelId(pathname, sessionsPath);
    if (cancelId !== null && req.method === 'POST') {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionCancel')) {return true;}
        const snapshot = manager.cancel(cancelId);
        if (!snapshot) {writeJsonSafe(res, 404, {error: 'session not found'}, security); return true;}
        writeJson(res, 200, snapshot);
        return true;
    }

    const interactionRoute = parseInteractionRoute(pathname, sessionsPath);
    if (interactionRoute !== null) {
        if (req.method === 'GET' && interactionRoute.interactionId === null) {
            if (!await authorizeHttpEndpoint(req, res, security, 'sessionStatus')) {return true;}
            const interactions = manager.listInteractions(interactionRoute.sessionId);
            if (interactions === null) {
                writeJsonSafe(res, 404, {error: 'session not found'}, security);
                return true;
            }
            writeJsonSafe(res, 200, {sessionId: interactionRoute.sessionId, interactions}, security);
            return true;
        }
        if (req.method === 'GET' && interactionRoute.interactionId !== null) {
            if (!await authorizeHttpEndpoint(req, res, security, 'sessionStatus')) {return true;}
            const record = manager.getInteraction(interactionRoute.sessionId, interactionRoute.interactionId);
            if (!record) {writeJsonSafe(res, 404, {error: 'interaction not found'}, security); return true;}
            writeJsonSafe(res, 200, record, security);
            return true;
        }
        if (req.method === 'POST' && interactionRoute.verb !== null && interactionRoute.interactionId !== null) {
            const endpoint = interactionRoute.verb === 'approve' ? 'run' : 'sessionCancel';
            if (!await authorizeHttpEndpoint(req, res, security, endpoint)) {return true;}
            const body = (await readJsonBody(req)) as Record<string, unknown>;
            const revision = requireRevision(body);
            const decided = interactionRoute.verb === 'approve'
                ? await manager.approveInteraction(
                    interactionRoute.sessionId,
                    interactionRoute.interactionId,
                    revision,
                    requireActor(body, 'approvedBy'),
                )
                : await manager.denyInteraction(
                    interactionRoute.sessionId,
                    interactionRoute.interactionId,
                    revision,
                    requireActor(body, 'deniedBy'),
                    requireActor(body, 'reason'),
                );
            if (!decided) {writeJsonSafe(res, 404, {error: 'interaction not found'}, security); return true;}
            writeJsonSafe(res, 200, decided, security);
            return true;
        }
        writeJsonSafe(res, 405, {error: 'method not allowed'}, security);
        return true;
    }

    if (pathname === `${sessionsPath}/prune` && req.method === 'POST') {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionPrune')) {return true;}
        const body = await readJsonBody(req) as Record<string, unknown>;
        const policy: {maxAgeMs?: number; maxCount?: number} = {};
        if (body.maxAgeMs !== undefined) {
            if (typeof body.maxAgeMs !== 'number' || !Number.isFinite(body.maxAgeMs) || body.maxAgeMs < 0) {
                throw new AgentRequestError('maxAgeMs must be a non-negative number');
            }
            policy.maxAgeMs = body.maxAgeMs;
        }
        if (body.maxCount !== undefined) {
            if (typeof body.maxCount !== 'number' || !Number.isInteger(body.maxCount) || body.maxCount < 0) {
                throw new AgentRequestError('maxCount must be a non-negative integer');
            }
            policy.maxCount = body.maxCount;
        }
        writeJson(res, 200, {pruned: manager.prune(policy)});
        return true;
    }

    return false;
};
