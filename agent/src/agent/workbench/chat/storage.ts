/**
 * Chat storage port plus filesystem (atomic write) and in-memory
 * implementations. The storage stores the ordered, immutable event log per
 * chat; reconstruction (projection) is done by the repository/state layer.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

const atomicWriteJsonSync = (filePath: string, value: unknown): void => {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, {recursive: true});
    const tmp = path.join(dir, `.tmp-${crypto.randomUUID()}.json`);
    fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
    fs.renameSync(tmp, filePath);
};

const safeReadJsonSync = (filePath: string): unknown => {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    } catch {
        return null;
    }
};

const isChatEventArray = (value: unknown): value is ReadonlyArray<ChatEvent> =>
    Array.isArray(value)
    && value.every((item) => item !== null && typeof item === 'object'
        && typeof (item as Record<string, unknown>).seq === 'number'
        && typeof (item as Record<string, unknown>).kind === 'string');

export const createFileSystemChatStorage = (
    options: CreateFileSystemChatStorageOptions,
): ChatStorage => {
    const dataDir = path.resolve(options.dataDir);
    const chatsDir = path.join(dataDir, 'chats');
    fs.mkdirSync(chatsDir, {recursive: true});

    const filePath = (chatId: ChatId): string => path.join(chatsDir, `${chatId}.json`);

    return {
        load: (chatId) => {
            const raw = safeReadJsonSync(filePath(chatId));
            if (!isChatEventArray(raw)) {
                if (raw !== null) {
                    options.log?.('agent chat storage skipping corrupt chat log', chatId);
                }
                return [];
            }
            return raw.slice().sort((a, b) => a.seq - b.seq);
        },
        append: (chatId, events) => {
            if (events.length === 0) {return;}
            const existing = safeReadJsonSync(filePath(chatId));
            const current: ChatEvent[] = isChatEventArray(existing) ? [...existing] : [];
            const bySeq = new Map(current.map((event) => [event.seq, event]));
            for (const event of events) {
                if (bySeq.has(event.seq)) {continue;}
                bySeq.set(event.seq, event);
            }
            const merged = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
            atomicWriteJsonSync(filePath(chatId), merged);
        },
        prune: (chatId, minSeq) => {
            const raw = safeReadJsonSync(filePath(chatId));
            if (!isChatEventArray(raw)) {return;}
            const retained = raw.filter((event) => event.seq === 1 || event.seq >= minSeq);
            if (retained.length === raw.length) {return;}
            atomicWriteJsonSync(filePath(chatId), retained);
        },
        delete: (chatId) => {
            try {fs.unlinkSync(filePath(chatId));} catch {
                // ignore missing
            }
        },
        list: () => {
            let files: string[];
            try {
                files = fs.readdirSync(chatsDir);
            } catch {
                return [];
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
            const bySeq = new Map(current.map((event) => [event.seq, event]));
            for (const event of events) {
                if (bySeq.has(event.seq)) {continue;}
                bySeq.set(event.seq, event);
            }
            logs.set(chatId, Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq));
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
