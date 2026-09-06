import type {Action} from './protocol.js';
import {classifyActionType, isDispatchActionType} from './types.js';
import {summarizeActionEnvelope, type ActionTransportTap} from './trace.js';

export type ActionClient = {
    connect(): Promise<void>;
    reconnect(wsPort: number): Promise<void>;
    sendAction(action: Action, options?: {timeoutMs?: number}): Promise<Action>;
    sendFireAndForget(action: Action): void;
};

export type ActionClientOptions = {
    onAction(action: Action): void;
    wsPort: number;
    onError?(error: Error): void;
    tap?: ActionTransportTap;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

const failedTransportReply = (requestId: string, code: string, message: string): Action => ({
    v: 1,
    id: crypto.randomUUID(),
    type: 'action.transport.failed',
    payload: {code, message},
    at: Date.now(),
    replyTo: requestId,
});

export const createActionClient = (options: ActionClientOptions): ActionClient => {
    const tap = options.tap ?? (() => undefined);
    const reportError = (message: string) => options.onError?.(new Error(message));
    let currentWsPort = options.wsPort;
    let socketRef: WebSocket | null = null;
    let ready: Promise<void> | null = null;
    const pending = new Map<string, (reply: Action) => void>();

    const connect = () => {
        if (socketRef && (socketRef.readyState === WebSocket.OPEN || socketRef.readyState === WebSocket.CONNECTING)) {
            return ready ?? Promise.resolve();
        }
        const socket = new WebSocket(`ws://127.0.0.1:${String(currentWsPort)}`);
        socketRef = socket;
        ready = new Promise((resolve, reject) => {
            let settled = false;
            const succeed = () => {
                if (settled) {return;}
                settled = true;
                resolve();
            };
            const fail = (message: string) => {
                if (settled) {return;}
                settled = true;
                reportError(message);
                reject(new Error(message));
            };
            const timeoutId = setTimeout(() => fail('ws connect timeout'), 4000);
            socket.addEventListener('open', () => {
                clearTimeout(timeoutId);
                succeed();
            });
            socket.addEventListener('error', () => {
                clearTimeout(timeoutId);
                fail('ws connect error');
            });
            socket.addEventListener('close', () => {
                clearTimeout(timeoutId);
                fail('ws closed before open');
            });
        });
        socket.addEventListener('message', (event) => {
            let payload: unknown = event.data;
            if (typeof payload === 'string') {
                const rawText = payload;
                try {
                    tap('client.inbound.raw', {bytes: rawText.length, preview: rawText.slice(0, 300)});
                    payload = JSON.parse(rawText);
                } catch {
                    tap('client.inbound.parse_failed', {bytes: rawText.length, preview: rawText.slice(0, 300)});
                    return;
                }
            }
            if (!isRecord(payload) || payload.v !== 1 || typeof payload.id !== 'string' || typeof payload.type !== 'string') {
                return;
            }
            const action = payload as Action;
            tap('client.inbound.parsed', summarizeActionEnvelope(action));
            const kind = classifyActionType(action.type);
            if (kind === 'reply' && action.replyTo) {
                const resolve = pending.get(action.replyTo);
                if (resolve) {
                    pending.delete(action.replyTo);
                    resolve(action);
                    return;
                }
            }
            if (kind !== 'reply' && isDispatchActionType(action.type)) {
                options.onAction(action);
            }
        });
        socket.addEventListener('close', () => {
            if (socketRef !== socket) {return;}
            socketRef = null;
            ready = null;
            pending.forEach((resolve, requestId) => resolve(failedTransportReply(requestId, 'ERR_CLOSED', 'ws closed')));
            pending.clear();
        });
        socket.addEventListener('error', () => reportError('ws error'));
        return ready;
    };

    const reconnect = async (wsPort: number) => {
        if (!Number.isInteger(wsPort) || wsPort <= 0) {throw new Error(`invalid ws port: ${String(wsPort)}`);}
        if (currentWsPort === wsPort && socketRef && (socketRef.readyState === WebSocket.OPEN || socketRef.readyState === WebSocket.CONNECTING)) {
            await connect();
            return;
        }
        const previous = socketRef;
        socketRef = null;
        ready = null;
        pending.forEach((resolve, requestId) => resolve(failedTransportReply(requestId, 'ERR_RECONNECT', 'ws reconfigured')));
        pending.clear();
        currentWsPort = wsPort;
        previous?.close();
        await connect();
    };

    const sendAction = (action: Action, requestOptions?: {timeoutMs?: number}) => {
        const requestId = action.id;
        const timeoutMs = requestOptions?.timeoutMs ?? 20000;
        return new Promise<Action>((resolve) => {
            const timeoutId = setTimeout(() => {
                pending.delete(requestId);
                resolve(failedTransportReply(requestId, 'ERR_TIMEOUT', 'ws timeout'));
            }, timeoutMs);
            pending.set(requestId, (reply) => {
                clearTimeout(timeoutId);
                resolve(reply);
            });
            connect().then(() => {
                tap('client.outbound.send', summarizeActionEnvelope(action));
                socketRef?.send(JSON.stringify(action));
            }).catch(() => {
                clearTimeout(timeoutId);
                pending.delete(requestId);
                resolve(failedTransportReply(requestId, 'ERR_CONNECT', 'ws connect failed'));
            });
        });
    };

    const sendFireAndForget = (action: Action) => {
        connect().then(() => socketRef?.send(JSON.stringify(action))).catch(() => undefined);
    };

    return {connect, reconnect, sendAction, sendFireAndForget};
};
