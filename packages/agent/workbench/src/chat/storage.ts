/**
 * Chat storage port plus filesystem (atomic write) and in-memory
 * implementations. The storage stores the ordered, immutable event log per
 * chat; reconstruction (projection) is done by the repository/state layer.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import type {ChatEvent, ChatId} from './contracts';

/** Bounded persistence policy: how many events (oldest first) to retain. */
export type ChatRetentionPolicy = Readonly<{
    maxEventsPerChat?: number;
}>;

export type ChatStorage = Readonly<{
    /** Returns stored events for a chat, in seq order. Empty array if absent. */
    load: (chatId: ChatId) => ReadonlyArray<ChatEvent>;
    /** Atomically append events to a chat's durable log (idempotent by seq). */
    append: (chatId: ChatId, events: ReadonlyArray<ChatEvent>) => void;
    /** Atomically prune a chat's log to a bounded tail (by seq). The leading
     *  `chat_created` event (seq 1) is always retained so the log can always be
     *  re-projected. */
    prune: (chatId: ChatId, minSeq: number) => void;
    delete: (chatId: ChatId) => void;
    list: () => ReadonlyArray<ChatId>;
}>;

export type CreateFileSystemChatStorageOptions = Readonly<{
    dataDir: string;
    log?: (...args: unknown[]) => void;
}>;

export class ChatStorageError extends Error {
    readonly code = 'ERR_CHAT_STORAGE';

    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'ChatStorageError';
    }
}

const errorCode = (error: unknown): string | null =>
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : null;

const atomicWriteJsonSync = (filePath: string, value: unknown): void => {
    const dir = path.dirname(filePath);
    const tmp = path.join(dir, `.tmp-${crypto.randomUUID()}.json`);
    try {
        fs.mkdirSync(dir, {recursive: true});
        fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
        fs.renameSync(tmp, filePath);
    } catch (error) {
        try {fs.rmSync(tmp, {force: true});} catch { /* best-effort temp cleanup */ }
        throw new ChatStorageError(`failed to persist Chat log: ${filePath}`, {cause: error});
    }
};

const readJsonSync = (filePath: string): unknown | null => {
    let source: string;
    try {
        source = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
        if (errorCode(error) === 'ENOENT') {return null;}
        throw new ChatStorageError(`failed to read Chat log: ${filePath}`, {cause: error});
    }
    try {
        return JSON.parse(source) as unknown;
    } catch (error) {
        throw new ChatStorageError(`corrupt Chat log: ${filePath}`, {cause: error});
    }
};

const isChatEventArray = (value: unknown): value is ReadonlyArray<ChatEvent> =>
    Array.isArray(value)
    && value.every((item) => item !== null && typeof item === 'object'
        && typeof (item as Record<string, unknown>).seq === 'number'
        && typeof (item as Record<string, unknown>).kind === 'string');

const mergeEvents = (
    chatId: ChatId,
    current: ReadonlyArray<ChatEvent>,
    events: ReadonlyArray<ChatEvent>,
): ChatEvent[] => {
    const bySeq = new Map(current.map((event) => [event.seq, event]));
    for (const event of events) {
        const previous = bySeq.get(event.seq);
        if (previous) {
            if (!isDeepStrictEqual(previous, event)) {
                throw new ChatStorageError(`Chat event sequence conflict for ${chatId}: ${String(event.seq)}`);
            }
            continue;
        }
        bySeq.set(event.seq, event);
    }
    return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
};

export const createFileSystemChatStorage = (
    options: CreateFileSystemChatStorageOptions,
): ChatStorage => {
    const dataDir = path.resolve(options.dataDir);
    const chatsDir = path.join(dataDir, 'chats');
    try {
        fs.mkdirSync(chatsDir, {recursive: true});
    } catch (error) {
        throw new ChatStorageError(`failed to initialize Chat storage: ${chatsDir}`, {cause: error});
    }

    const filePath = (chatId: ChatId): string => path.join(chatsDir, `${chatId}.json`);

    return {
        load: (chatId) => {
            const target = filePath(chatId);
            const raw = readJsonSync(target);
            if (raw === null) {return [];}
            if (!isChatEventArray(raw)) {
                options.log?.('agent chat storage rejected invalid chat log', chatId);
                throw new ChatStorageError(`invalid Chat log: ${target}`);
            }
            return raw.slice().sort((a, b) => a.seq - b.seq);
        },
        append: (chatId, events) => {
            if (events.length === 0) {return;}
            const target = filePath(chatId);
            const existing = readJsonSync(target);
            if (existing !== null && !isChatEventArray(existing)) {
                options.log?.('agent chat storage rejected invalid chat log', chatId);
                throw new ChatStorageError(`invalid Chat log: ${target}`);
            }
            const current: ChatEvent[] = existing === null ? [] : [...existing];
            const merged = mergeEvents(chatId, current, events);
            atomicWriteJsonSync(target, merged);
        },
        prune: (chatId, minSeq) => {
            const target = filePath(chatId);
            const raw = readJsonSync(target);
            if (raw === null) {return;}
            if (!isChatEventArray(raw)) {
                options.log?.('agent chat storage rejected invalid chat log', chatId);
                throw new ChatStorageError(`invalid Chat log: ${target}`);
            }
            const retained = raw.filter((event) => event.seq === 1 || event.seq >= minSeq);
            if (retained.length === raw.length) {return;}
            atomicWriteJsonSync(target, retained);
        },
        delete: (chatId) => {
            const target = filePath(chatId);
            try {fs.unlinkSync(target);} catch (error) {
                if (errorCode(error) === 'ENOENT') {return;}
                throw new ChatStorageError(`failed to delete Chat log: ${target}`, {cause: error});
            }
        },
        list: () => {
            let files: string[];
            try {
                files = fs.readdirSync(chatsDir);
            } catch (error) {
                if (errorCode(error) === 'ENOENT') {return [];}
                throw new ChatStorageError(`failed to list Chat logs: ${chatsDir}`, {cause: error});
            }
            return files
                .filter((file) => file.endsWith('.json'))
                .map((file) => file.slice(0, -'.json'.length));
        },
    };
};

export const createInMemoryChatStorage = (): ChatStorage => {
    const logs = new Map<ChatId, ChatEvent[]>();

    return {
        load: (chatId) => Object.freeze([...(logs.get(chatId) ?? [])]),
        append: (chatId, events) => {
            if (events.length === 0) {return;}
            const current = logs.get(chatId) ?? [];
            logs.set(chatId, mergeEvents(chatId, current, events));
        },
        prune: (chatId, minSeq) => {
            const current = logs.get(chatId);
            if (!current) {return;}
            const retained = current.filter((event) => event.seq === 1 || event.seq >= minSeq);
            logs.set(chatId, retained);
        },
        delete: (chatId) => {logs.delete(chatId);},
        list: () => Object.freeze([...logs.keys()]),
    };
};
