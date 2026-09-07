import crypto from 'node:crypto';
import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {WebSocketServer, type WebSocket} from 'ws';
import {ERROR_CODES} from './result.js';
import {failedAction, type Action} from './protocol.js';
import {isDerivedEventActionType, isRequestActionType} from './types.js';
import {summarizeActionEnvelope, type ActionTransportTap} from './trace.js';

export type ActionServerHttpHandler = (request: IncomingMessage, response: ServerResponse) => boolean;

export type StartActionServerOptions = {
    port: number;
    host?: string;
    dispatchAction(action: Action): Promise<Action>;
    onError(error: unknown): void;
    onListening?(url: string): void;
    projectReply?(action: Action, reply: Action): readonly Action[];
    projectBroadcast?(action: Action): readonly Action[];
    handleHttp?: ActionServerHttpHandler;
    tap?: ActionTransportTap;
};

export type ActionServer = {
    broadcastAction(action: Action): void;
    waitForListening(timeoutMs?: number): Promise<void>;
    waitForClient(timeoutMs?: number): Promise<void>;
    close(): Promise<void>;
};

const DEFAULT_HOST = '127.0.0.1';

const parseInboundAction = (raw: unknown): Action => {
    if (!raw || typeof raw !== 'object') {throw new Error('invalid action: not an object');}
    const record = raw as Record<string, unknown>;
    if (record.v !== 1 || typeof record.id !== 'string' || typeof record.type !== 'string' || !record.id) {
        throw new Error('invalid action: missing or invalid fields');
    }
    if ('scope' in record || 'tabName' in record) {throw new Error('invalid action: legacy address fields are not allowed');}
    if (!isRequestActionType(record.type) && !isDerivedEventActionType(record.type)) {
        throw new Error(`invalid action: unsupported type '${record.type}'`);
    }
    return record as Action;
};

const readMessageText = (data: unknown): string => {
    if (typeof data === 'string') {return data;}
    if (Buffer.isBuffer(data)) {return data.toString('utf8');}
    if (Array.isArray(data)) {return Buffer.concat(data).toString('utf8');}
    if (data instanceof ArrayBuffer) {return Buffer.from(data).toString('utf8');}
    return '';
};

const safeSend = (socket: WebSocket, action: Action) => socket.send(JSON.stringify(action));

export const startActionServer = (options: StartActionServerOptions): ActionServer => {
    const tap = options.tap ?? (() => undefined);
    const host = options.host ?? DEFAULT_HOST;
    const clients = new Set<WebSocket>();
    const clientWaiters = new Set<{resolve(): void; reject(error: Error): void; timer: NodeJS.Timeout}>();
    let closed = false;
    let listening = false;
    let listeningError: Error | null = null;
    let resolveListening!: () => void;
    let rejectListening!: (error: Error) => void;
    const listeningPromise = new Promise<void>((resolve, reject) => {
        resolveListening = resolve;
        rejectListening = reject;
    });

    const resolveClientWaiters = () => {
        const waiters = [...clientWaiters];
        clientWaiters.clear();
        waiters.forEach((waiter) => {clearTimeout(waiter.timer); waiter.resolve();});
    };
    const rejectClientWaiters = (error: Error) => {
        const waiters = [...clientWaiters];
        clientWaiters.clear();
        waiters.forEach((waiter) => {clearTimeout(waiter.timer); waiter.reject(error);});
    };
    const hasOpenClient = () => [...clients].some((client) => client.readyState === client.OPEN);
    const sendToAll = (action: Action) => {
        tap('server.broadcast', summarizeActionEnvelope(action));
        const payload = JSON.stringify(action);
        clients.forEach((client) => {
            if (client.readyState === client.OPEN) {client.send(payload);}
        });
    };
    const broadcastAction = (action: Action) => {
        sendToAll(action);
        for (const projected of options.projectBroadcast?.(action) ?? []) {sendToAll(projected);}
    };

    const httpServer = createServer((request, response) => {
        if (options.handleHttp?.(request, response)) {return;}
        response.writeHead(404, {'content-type': 'text/plain; charset=utf-8'});
        response.end('not found');
    });
    const webSocketServer = new WebSocketServer({server: httpServer});

    httpServer.on('listening', () => {
        listening = true;
        resolveListening();
        options.onListening?.(`ws://${host}:${options.port}`);
    });
    const handleServerError = (error: unknown) => {
        const normalized = error instanceof Error ? error : new Error(String(error));
        listeningError = normalized;
        if (!listening) {rejectListening(normalized);}
        rejectClientWaiters(normalized);
        options.onError(normalized);
    };
    httpServer.on('error', handleServerError);
    webSocketServer.on('error', handleServerError);
    httpServer.listen(options.port, host);

    webSocketServer.on('connection', (socket) => {
        clients.add(socket);
        resolveClientWaiters();
        socket.on('message', (data) => {
            let raw: unknown;
            let rawText = '';
            try {
                rawText = readMessageText(data);
                tap('server.inbound.raw', {bytes: rawText.length, preview: rawText.slice(0, 300)});
                raw = JSON.parse(rawText);
                tap('server.inbound.parsed', summarizeActionEnvelope(raw));
            } catch {
                safeSend(socket, {
                    v: 1,
                    id: crypto.randomUUID(),
                    type: 'action.dispatch.failed',
                    payload: {code: 'ERR_BAD_JSON', message: 'invalid json'},
                    at: Date.now(),
                });
                tap('server.inbound.parse_failed', {bytes: rawText.length, preview: rawText.slice(0, 300)});
                return;
            }
            void (async () => {
                try {
                    const action = parseInboundAction(raw);
                    const reply = await options.dispatchAction(action);
                    tap('server.reply', summarizeActionEnvelope(reply));
                    safeSend(socket, reply);
                    for (const projected of options.projectReply?.(action, reply) ?? []) {sendToAll(projected);}
                } catch (error) {
                    options.onError(error);
                    safeSend(socket, failedAction(
                        {id: crypto.randomUUID(), type: 'action.dispatch'},
                        ERROR_CODES.ERR_BAD_ARGS,
                        error instanceof Error ? error.message : String(error),
                        undefined,
                        'action.dispatch.failed',
                    ));
                }
            })();
        });
        socket.on('close', () => clients.delete(socket));
    });

    const waitForListening = async (timeoutMs = 5000) => {
        if (listening) {return;}
        if (listeningError) {throw listeningError;}
        if (closed) {throw new Error('action websocket server closed');}
        let timer: NodeJS.Timeout | undefined;
        try {
            await Promise.race([
                listeningPromise,
                new Promise<void>((_resolve, reject) => {
                    timer = setTimeout(() => reject(new Error(`action websocket server did not listen within ${timeoutMs}ms`)), timeoutMs);
                }),
            ]);
        } finally {
            if (timer) {clearTimeout(timer);}
        }
    };
    const waitForClient = async (timeoutMs = 5000) => {
        if (hasOpenClient()) {return;}
        if (closed) {throw new Error('action websocket server closed');}
        await new Promise<void>((resolve, reject) => {
            const waiter = {
                resolve,
                reject,
                timer: setTimeout(() => {
                    clientWaiters.delete(waiter);
                    reject(new Error(`action websocket client did not connect within ${timeoutMs}ms`));
                }, timeoutMs),
            };
            clientWaiters.add(waiter);
        });
    };
    let closePromise: Promise<void> | null = null;
    const close = async () => {
        if (closePromise) {await closePromise; return;}
        closePromise = (async () => {
            closed = true;
            const closeError = new Error('action websocket server closed');
            if (!listening) {rejectListening(closeError);}
            rejectClientWaiters(closeError);
            clients.forEach((client) => client.terminate());
            clients.clear();
            await new Promise<void>((resolve) => {
                try {webSocketServer.close(() => resolve());} catch {resolve();}
            });
            httpServer.closeAllConnections();
            await new Promise<void>((resolve) => {
                if (!httpServer.listening) {resolve(); return;}
                httpServer.close(() => resolve());
            });
        })();
        await closePromise;
    };
    return {broadcastAction, waitForListening, waitForClient, close};
};
