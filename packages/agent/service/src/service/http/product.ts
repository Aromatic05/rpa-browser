import http from 'node:http';
import {AgentRequestError} from '@rpa/harness/execution';
import type {ProductController} from '../../product';
import {makeProductFault} from '../../product/fault';
import type {AgentServiceEndpoint, AgentServiceSecurity} from '../security/contracts';
import {authorizeHttpEndpoint, readJsonBody, writeJsonSafe} from './io';

type ProductRoute = Readonly<{taskId: string; verb?: string}>;

const parseProductRoute = (pathname: string, productPath: string): ProductRoute | null => {
    const prefix = `${productPath}/tasks/`;
    if (!pathname.startsWith(prefix)) {return null;}
    const segments = pathname.slice(prefix.length).split('/');
    if (segments.length === 1 && segments[0] !== '') {
        return {taskId: decodeURIComponent(segments[0])};
    }
    if (segments.length === 2 && segments[0] !== '' && segments[1] !== '') {
        return {taskId: decodeURIComponent(segments[0]), verb: segments[1]};
    }
    return null;
};

const requireField = (body: Record<string, unknown>, field: string): string => {
    if (typeof body[field] !== 'string' || body[field].trim().length === 0) {
        throw new AgentRequestError(`${field} is required`);
    }
    return body[field].trim();
};

export const handleProductHttpRequest = async (input: Readonly<{
    req: http.IncomingMessage;
    res: http.ServerResponse;
    pathname: string;
    productPath: string;
    product: ProductController;
    security?: AgentServiceSecurity;
}>): Promise<boolean> => {
    const {req, res, pathname, productPath, product, security} = input;

    if (pathname === productPath && req.method === 'GET') {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionList')) {return true;}
        writeJsonSafe(res, 200, product.workspaceView(), security);
        return true;
    }

    if (pathname === `${productPath}/library` && req.method === 'GET') {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionList')) {return true;}
        const summary = await product.librarySummary();
        if (summary === null) {
            writeJsonSafe(res, 404, {
                fault: makeProductFault(
                    'ERR_LIBRARY_UNAVAILABLE',
                    'Resource index is unavailable in this workspace.',
                    'product',
                    {category: 'unsupported'},
                ),
            }, security);
            return true;
        }
        writeJsonSafe(res, 200, summary, security);
        return true;
    }

    if (pathname === `${productPath}/authoring/begin` && req.method === 'POST') {
        if (!await authorizeHttpEndpoint(req, res, security, 'run')) {return true;}
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const activity = requireField(body, 'activity');
        if (activity === 'annotate') {
            writeJsonSafe(res, 200, product.beginAuthoring({activity: 'annotate'}), security);
            return true;
        }
        if (activity === 'teach') {
            const teachKind = requireField(body, 'teachKind');
            if (teachKind !== 'procedure' && teachKind !== 'recovery' && teachKind !== 'demonstration') {
                throw new AgentRequestError("teachKind must be 'procedure', 'recovery' or 'demonstration'");
            }
            writeJsonSafe(res, 200, product.beginAuthoring({activity: 'teach', teachKind}), security);
            return true;
        }
        throw new AgentRequestError("activity must be 'teach' or 'annotate'");
    }

    if (pathname === `${productPath}/authoring/end` && req.method === 'POST') {
        if (!await authorizeHttpEndpoint(req, res, security, 'run')) {return true;}
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const outcome = requireField(body, 'outcome');
        if (outcome !== 'saved' && outcome !== 'discarded') {
            throw new AgentRequestError("outcome must be 'saved' or 'discarded'");
        }
        writeJsonSafe(res, 200, product.endAuthoring({outcome}), security);
        return true;
    }

    if (pathname === `${productPath}/tasks`) {
        if (req.method === 'POST') {
            if (!await authorizeHttpEndpoint(req, res, security, 'sessionStart')) {return true;}
            const body = (await readJsonBody(req)) as Record<string, unknown>;
            const prompt = requireField(body, 'prompt');
            const view = product.startTask({
                prompt,
                ...(typeof body.tabName === 'string' ? {tabName: body.tabName} : {}),
                ...(typeof body.provider === 'string' ? {provider: body.provider} : {}),
                ...(typeof body.model === 'string' ? {model: body.model} : {}),
                ...(body.executionMode === 'program' || body.executionMode === 'react-baseline'
                    ? {executionMode: body.executionMode}
                    : {}),
            });
            writeJsonSafe(res, 202, view, security);
            return true;
        }
        if (req.method === 'GET') {
            if (!await authorizeHttpEndpoint(req, res, security, 'sessionList')) {return true;}
            writeJsonSafe(res, 200, product.listTasks(), security);
            return true;
        }
        writeJsonSafe(res, 405, {fault: makeProductFault('ERR_UNSUPPORTED', 'This product endpoint does not support that method.')}, security);
        return true;
    }

    const route = parseProductRoute(pathname, productPath);
    if (route === null) {return false;}

    if (req.method === 'GET' && route.verb === undefined) {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionList')) {return true;}
        const view = product.taskView(route.taskId);
        if (!view) {writeJsonSafe(res, 404, {fault: makeProductFault('ERR_NOT_FOUND', 'The task is no longer available.')}, security); return true;}
        writeJsonSafe(res, 200, view, security);
        return true;
    }
    if (req.method === 'GET' && route.verb === 'diagnostics') {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionList')) {return true;}
        const diagnostics = product.taskDiagnostics(route.taskId);
        if (!diagnostics) {writeJsonSafe(res, 404, {fault: makeProductFault('ERR_NOT_FOUND', 'The task is no longer available.')}, security); return true;}
        writeJsonSafe(res, 200, diagnostics, security);
        return true;
    }
    if (req.method === 'GET' && route.verb === 'events') {
        if (!await authorizeHttpEndpoint(req, res, security, 'sessionList')) {return true;}
        const url = new URL(req.url || '/', 'http://localhost');
        const afterSeq = Number(url.searchParams.get('afterSeq') ?? '0');
        if (!Number.isInteger(afterSeq) || afterSeq < 0) {
            writeJsonSafe(res, 400, {fault: makeProductFault('ERR_BAD_ARGS', 'The event cursor is not valid.')}, security);
            return true;
        }
        writeJsonSafe(res, 200, product.events(route.taskId, afterSeq), security);
        return true;
    }
    if (req.method !== 'POST' || route.verb === undefined) {
        writeJsonSafe(res, 405, {fault: makeProductFault('ERR_UNSUPPORTED', 'This product endpoint does not support that method.')}, security);
        return true;
    }

    const endpoint: AgentServiceEndpoint = route.verb === 'stop'
        ? 'sessionCancel'
        : route.verb === 'pause'
            || route.verb === 'resume'
            || route.verb === 'retry'
            || route.verb === 'save'
            || route.verb === 'approve'
            || route.verb === 'deny'
            || route.verb === 'answer'
            || route.verb === 'recovery'
            || route.verb === 'takeover'
            || route.verb === 'return-control'
            ? 'run'
            : 'sessionList';
    if (!await authorizeHttpEndpoint(req, res, security, endpoint)) {return true;}
    const body = route.verb === 'stop'
        || route.verb === 'pause'
        || route.verb === 'resume'
        || route.verb === 'retry'
        ? {}
        : (await readJsonBody(req)) as Record<string, unknown>;
    const taskId = route.taskId;
    if (route.verb === 'save') {
        const saved = await product.saveAutomation({taskId, name: requireField(body, 'name')});
        writeJsonSafe(res, 200, saved, security);
        return true;
    }

    let view: ReturnType<typeof product.taskView>;
    switch (route.verb) {
        case 'pause': view = product.pauseTask({taskId}); break;
        case 'resume': view = await product.resumeTask({taskId}); break;
        case 'stop': view = product.stopTask({taskId}); break;
        case 'retry': view = product.retryTask({taskId}); break;
        case 'approve':
            view = await product.approveTask({taskId, interactionToken: requireField(body, 'interactionToken')});
            break;
        case 'deny':
            view = await product.denyTask({
                taskId,
                interactionToken: requireField(body, 'interactionToken'),
                reason: requireField(body, 'reason'),
                ...(typeof body.requestedAlternative === 'string' ? {requestedAlternative: body.requestedAlternative} : {}),
            });
            break;
        case 'answer':
            view = await product.answerTask({
                taskId,
                interactionToken: requireField(body, 'interactionToken'),
                value: body.value,
            });
            break;
        case 'recovery':
            view = await product.chooseRecoveryTask({
                taskId,
                interactionToken: requireField(body, 'interactionToken'),
                optionId: requireField(body, 'optionId'),
            });
            break;
        case 'takeover':
            view = product.beginGuidanceTask({
                taskId,
                interactionToken: requireField(body, 'interactionToken'),
                mode: requireField(body, 'mode') as 'manual' | 'teach' | 'annotate',
            });
            break;
        case 'return-control':
            view = await product.returnControlTask({
                taskId,
                interactionToken: requireField(body, 'interactionToken'),
                mode: requireField(body, 'mode') as 'manual' | 'teach' | 'annotate',
                ...(typeof body.savedReference === 'string' ? {savedReference: body.savedReference} : {}),
            });
            break;
        default:
            writeJsonSafe(res, 404, {fault: makeProductFault('ERR_UNSUPPORTED', 'This task action is not supported.')}, security);
            return true;
    }
    if (!view) {writeJsonSafe(res, 404, {fault: makeProductFault('ERR_NOT_FOUND', 'The task is no longer available.')}, security); return true;}
    writeJsonSafe(res, 200, view, security);
    return true;
};
