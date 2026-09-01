/**
 * Event log repository for a Chat. Owns the mapping between the durable event
 * log (via ChatStorage) and the projected Chat document. Append is idempotent
 * by seq, so a reconnect/replay never duplicates a block or fragments an
 * assistant message.
 */
import crypto from 'node:crypto';
import {
    ChatError,
    type BrowserAction,
    type ChatDocument,
    type ChatEvent,
    type ChatId,
    type ChatTurn,
    type Interaction,
    type MessageId,
    type ProgramChange,
    type SessionId,
    type TurnId,
} from './contracts';
import {projectChat} from './state';
import type {ChatStorage} from './storage';

export type CreateChatInput = Readonly<{
    chatId?: ChatId;
    title: string;
    createdAt?: number;
}>;

export type UserMessageInput = Readonly<{
    text: string;
    turnId?: TurnId;
    sessionId?: SessionId;
    createdAt?: number;
}>;

export type ChatRepository = Readonly<{
    create: (input: CreateChatInput) => ChatDocument;
    get: (chatId: ChatId) => ChatDocument | null;
    events: (chatId: ChatId) => ReadonlyArray<ChatEvent>;
    list: () => ReadonlyArray<ChatId>;
    appendUserMessage: (chatId: ChatId, input: UserMessageInput) => ChatTurn;
    startAssistantMessage: (chatId: ChatId, startedAt?: number, messageId?: MessageId) => MessageId;
    deltaAssistantMessage: (chatId: ChatId, blockId: MessageId, delta: string) => void;
    finishAssistantMessage: (chatId: ChatId, blockId: MessageId, finishedAt?: number) => void;
    failAssistantMessage: (
        chatId: ChatId,
        blockId: MessageId,
        error: Readonly<{code: string; message: string}>,
        finishedAt?: number,
    ) => void;
    addBrowserAction: (chatId: ChatId, blockId: string, action: BrowserAction, at?: number) => void;
    updateBrowserAction: (chatId: ChatId, blockId: string, action: BrowserAction, at?: number) => void;
    addProgramChange: (chatId: ChatId, blockId: string, change: ProgramChange) => void;
    addInteraction: (chatId: ChatId, blockId: string, interaction: Interaction) => void;
    resolveInteraction: (chatId: ChatId, blockId: string, interaction: Interaction) => void;
    addSystemNotice: (
        chatId: ChatId,
        blockId: string,
        text: string,
        level: 'info' | 'warning' | 'error',
        at?: number,
    ) => void;
    prune: (chatId: ChatId, policy: Readonly<{maxEventsPerChat?: number}>) => void;
    delete: (chatId: ChatId) => void;
}>;

export type ChatRepositoryOptions = Readonly<{
    storage?: ChatStorage;
    now?: () => number;
}>;

const newId = (): string => crypto.randomUUID();

export const createChatRepository = (options: ChatRepositoryOptions = {}): ChatRepository => {
    const storage = options.storage;
    const now = options.now ?? Date.now;
    /** In-memory event log mirror; always the projection source. */
    const logs = new Map<ChatId, ChatEvent[]>();
    const cache = new Map<ChatId, ChatDocument>();

    const refreshLog = (chatId: ChatId): void => {
        if (!storage) {return;}
        logs.set(chatId, [...storage.load(chatId)]);
    };

    const loadProjected = (chatId: ChatId): ChatDocument | null => {
        const cached = cache.get(chatId);
        if (cached) {return cached;}
        if (!logs.has(chatId) && storage) {refreshLog(chatId);}
        const events = logs.get(chatId);
        if (!events || events.length === 0) {return null;}
        const chat = projectChat(events);
        cache.set(chatId, chat);
        return chat;
    };

    const nextSeq = (chatId: ChatId): number => (loadProjected(chatId)?.lastSeq ?? 0) + 1;

    /** Appends a batch of events to the local log, mirrors to storage, then
     *  re-projects the chat once. */
    const persist = (chatId: ChatId, events: ReadonlyArray<ChatEvent>): void => {
        const current = loadProjected(chatId);
        if (current === null) {
            throw new ChatError('ERR_CHAT_NOT_FOUND', `chat ${chatId} does not exist`);
        }
        const log = [...(logs.get(chatId) ?? []), ...events];
        logs.set(chatId, log);
        if (storage) {storage.append(chatId, events);}
        cache.set(chatId, projectChat(log));
    };

    return {
        create: (input) => {
            const chatId = input.chatId ?? newId();
            if (loadProjected(chatId) !== null) {
                throw new ChatError('ERR_CHAT_EXISTS', `chat ${chatId} already exists`);
            }
            const createdAt = input.createdAt ?? now();
            const event: ChatEvent = Object.freeze({
                seq: 1,
                kind: 'chat_created',
                chatId,
                title: input.title,
                createdAt,
            });
            logs.set(chatId, [event]);
            if (storage) {storage.append(chatId, [event]);}
            const chat = projectChat([event]);
            cache.set(chatId, chat);
            return chat;
        },
        get: loadProjected,
        events: (chatId) => {
            if (!logs.has(chatId) && storage) {refreshLog(chatId);}
            return Object.freeze([...(logs.get(chatId) ?? [])]);
        },
        list: () => {
            if (storage) {
                return Object.freeze([...storage.list()]);
            }
            return Object.freeze([...logs.keys()]);
        },
        appendUserMessage: (chatId, input) => {
            const blockId: MessageId = newId();
            const assistantMessageId: MessageId = newId();
            const turnId = input.turnId ?? newId();
            const createdAt = input.createdAt ?? now();
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'user_message_added',
                chatId,
                blockId,
                turnId,
                ...(input.sessionId === undefined ? {} : {sessionId: input.sessionId}),
                assistantMessageId,
                text: input.text,
                createdAt,
            });
            persist(chatId, [event]);
            return Object.freeze({
                turnId,
                ...(input.sessionId === undefined ? {} : {sessionId: input.sessionId}),
                userMessageId: blockId,
                assistantMessageId,
                createdAt,
            });
        },
        startAssistantMessage: (chatId, startedAt, messageId) => {
            const blockId: MessageId = messageId ?? newId();
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'assistant_message_started',
                chatId,
                blockId,
                startedAt: startedAt ?? now(),
            });
            persist(chatId, [event]);
            return blockId;
        },
        deltaAssistantMessage: (chatId, blockId, delta) => {
            if (delta.length === 0) {return;}
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'assistant_message_delta',
                chatId,
                blockId,
                delta,
            });
            persist(chatId, [event]);
        },
        finishAssistantMessage: (chatId, blockId, finishedAt) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'assistant_message_finished',
                chatId,
                blockId,
                finishedAt: finishedAt ?? now(),
            });
            persist(chatId, [event]);
        },
        failAssistantMessage: (chatId, blockId, error, finishedAt) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'assistant_message_failed',
                chatId,
                blockId,
                error,
                finishedAt: finishedAt ?? now(),
            });
            persist(chatId, [event]);
        },
        addBrowserAction: (chatId, blockId, action, at) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'browser_action_added',
                chatId,
                blockId,
                action,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        updateBrowserAction: (chatId, blockId, action, at) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'browser_action_updated',
                chatId,
                blockId,
                action,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        addProgramChange: (chatId, blockId, change) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'program_change_added',
                chatId,
                blockId,
                change,
            });
            persist(chatId, [event]);
        },
        addInteraction: (chatId, blockId, interaction) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'interaction_added',
                chatId,
                blockId,
                interaction,
            });
            persist(chatId, [event]);
        },
        resolveInteraction: (chatId, blockId, interaction) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'interaction_resolved',
                chatId,
                blockId,
                interaction,
            });
            persist(chatId, [event]);
        },
        addSystemNotice: (chatId, blockId, text, level, at) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'system_notice_added',
                chatId,
                blockId,
                text,
                level,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        prune: (chatId, policy) => {
            if (!policy.maxEventsPerChat) {return;}
            const lastSeq = loadProjected(chatId)?.lastSeq ?? 0;
            // Always retain seq 1 (chat_created); storage keeps it. The tail is
            // bounded to maxEventsPerChat - 1 additional events.
            const minSeq = Math.max(2, lastSeq - policy.maxEventsPerChat + 2);
            const log = (logs.get(chatId) ?? []).filter((event) => event.seq === 1 || event.seq >= minSeq);
            logs.set(chatId, log);
            if (storage) {
                storage.prune(chatId, minSeq);
                refreshLog(chatId);
            }
            cache.delete(chatId);
        },
        delete: (chatId) => {
            cache.delete(chatId);
            logs.delete(chatId);
            storage?.delete(chatId);
        },
    };
};