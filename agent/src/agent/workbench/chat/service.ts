/**
 * Chat document service. Facade over the ChatRepository that produces the
 * sanitized, product-facing document view and offers a streaming assistant
 * lifecycle (start/delta/finish) that updates ONE stable AssistantMessage.
 */
import crypto from 'node:crypto';
import {
    type BrowserAction,
    type ChatBlock,
    type ChatDocument,
    type ChatDocumentView,
    type ChatId,
    type ChatTurn,
    type MessageId,
    type ProgramChange,
} from './contracts';
import {createChatRepository, type ChatRepository, type UserMessageInput} from './repository';
import type {ChatStorage} from './storage';

export type ChatServiceOptions = Readonly<{
    storage?: ChatStorage;
    now?: () => number;
    defaultTitle?: string;
}>;

export type CreateChatServiceInput = Readonly<{
    chatId?: ChatId;
    title?: string;
    createdAt?: number;
}>;

export type ChatService = Readonly<{
    create: (input?: CreateChatServiceInput) => ChatDocumentView;
    get: (chatId: ChatId) => ChatDocumentView | null;
    list: () => ReadonlyArray<ChatId>;
    appendUserMessage: (chatId: ChatId, input: UserMessageInput) => ChatTurn;
    /** Returns the stable message id for streaming updates. */
    beginAssistant: (chatId: ChatId, startedAt?: number, messageId?: MessageId) => MessageId;
    /** Backend-only durable links used to reconcile restored Agent Sessions. */
    /** Marks streaming assistants with no durable Agent Session as interrupted.
     * Call once when a Workbench process starts; active Build proposals are
     * process-local, so an unbound streaming block after restart has no owner. */
    recoverInterruptedUnboundAssistants: (error?: Readonly<{code: string; message: string}>) => number;
    sessionLinks: () => ReadonlyArray<Readonly<{
        chatId: ChatId;
        turnId: string;
        sessionId: string;
        assistantMessageId: MessageId;
        assistantStatus: 'missing' | 'streaming' | 'complete' | 'failed';
    }>>;
    streamAssistant: (chatId: ChatId, messageId: MessageId, delta: string) => void;
    /** Add or update ONE semantic BrowserAction block by presentation identity. */
    upsertBrowserAction: (chatId: ChatId, action: BrowserAction, at?: number) => void;
    addProgramChange: (chatId: ChatId, change: Omit<ProgramChange, 'changeId'>) => ProgramChange;
    endAssistant: (chatId: ChatId, messageId: MessageId, finishedAt?: number) => void;
    failAssistant: (
        chatId: ChatId,
        messageId: MessageId,
        error: Readonly<{code: string; message: string}>,
        finishedAt?: number,
    ) => void;
    delete: (chatId: ChatId) => void;
    prune: (chatId: ChatId, maxEventsPerChat: number) => void;
}>;

/**
 * Produces the sanitized public view. The block payloads are already bounded
 * and free of hidden chain-of-thought / raw tool internals by construction;
 * this view additionally strips the derived document fields that are purely
 * internal (e.g. full turn linkage) down to what a product surface needs.
 */
export const toChatView = (chat: ChatDocument): ChatDocumentView =>
    Object.freeze({
        chatId: chat.chatId,
        title: chat.title,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        lastSeq: chat.lastSeq,
        turns: Object.freeze(chat.turns.map((turn) => Object.freeze({turnId: turn.turnId}))),
        blocks: Object.freeze(chat.blocks.map((block): ChatBlock => Object.freeze({...block}))),
    });

export const createChatService = (options: ChatServiceOptions = {}): ChatService => {
    const repository: ChatRepository = createChatRepository({
        storage: options.storage,
        now: options.now,
    });
    const titleOf = (input?: CreateChatServiceInput): string =>
        input?.title?.trim().length ? input.title.trim() : (options.defaultTitle ?? 'Untitled chat');

    const requireGet = (chatId: ChatId): ChatDocument => {
        const chat = repository.get(chatId);
        if (chat === null) {
            throw new Error(`chat ${chatId} does not exist`);
        }
        return chat;
    };

    return {
        create: (input) => {
            const chat = repository.create({
                ...(input?.chatId === undefined ? {} : {chatId: input.chatId}),
                title: titleOf(input),
                ...(input?.createdAt === undefined ? {} : {createdAt: input.createdAt}),
            });
            return toChatView(chat);
        },
        get: (chatId) => {
            const chat = repository.get(chatId);
            return chat === null ? null : toChatView(chat);
        },
        list: () => repository.list(),
        appendUserMessage: (chatId, input) => {
            requireGet(chatId);
            return repository.appendUserMessage(chatId, input);
        },
        beginAssistant: (chatId, startedAt, messageId) => {
            requireGet(chatId);
            return repository.startAssistantMessage(chatId, startedAt, messageId);
        },
        recoverInterruptedUnboundAssistants: (error) => {
            const failure = error ?? {
                code: 'ERR_BUILD_INTERRUPTED',
                message: 'Build authoring was interrupted before the proposed Automation source could be applied.',
            };
            let recovered = 0;
            for (const chatId of repository.list()) {
                const document = repository.get(chatId);
                if (!document) {continue;}
                for (const turn of document.turns) {
                    if (turn.sessionId) {continue;}
                    const assistant = document.blocks.find((block) =>
                        block.kind === 'assistant_message' && block.blockId === turn.assistantMessageId);
                    if (assistant?.kind !== 'assistant_message' || assistant.status !== 'streaming') {continue;}
                    repository.failAssistantMessage(chatId, assistant.blockId, failure);
                    recovered += 1;
                }
            }
            return recovered;
        },
        sessionLinks: () => repository.list().flatMap((chatId) => {
            const document = repository.get(chatId);
            if (!document) {return [];}
            return document.turns.flatMap((turn) => {
                if (!turn.sessionId) {return [];}
                const direct = document.blocks.find((block) =>
                    block.kind === 'assistant_message' && block.blockId === turn.assistantMessageId);
                const userIndex = document.blocks.findIndex((block) => block.blockId === turn.userMessageId);
                const legacy = direct ?? document.blocks.slice(userIndex + 1).find((block) => block.kind === 'assistant_message');
                const assistant = legacy?.kind === 'assistant_message' ? legacy : undefined;
                return [{
                    chatId,
                    turnId: turn.turnId,
                    sessionId: turn.sessionId,
                    assistantMessageId: assistant?.blockId ?? turn.assistantMessageId,
                    assistantStatus: assistant?.status ?? 'missing',
                }];
            });
        }),
        streamAssistant: (chatId, messageId, delta) => {
            requireGet(chatId);
            repository.deltaAssistantMessage(chatId, messageId, delta);
        },
        upsertBrowserAction: (chatId, action, at) => {
            const document = requireGet(chatId);
            const existing = document.blocks.find((block) =>
                block.kind === 'browser_action'
                && block.action.presentationActionId === action.presentationActionId);
            if (existing?.kind === 'browser_action') {
                repository.updateBrowserAction(chatId, existing.blockId, action, at);
                return;
            }
            repository.addBrowserAction(chatId, `action:${crypto.randomUUID()}`, action, at);
        },
        addProgramChange: (chatId, change) => {
            requireGet(chatId);
            const value: ProgramChange = Object.freeze({changeId: crypto.randomUUID(), ...change});
            repository.addProgramChange(chatId, `change:${crypto.randomUUID()}`, value);
            return structuredClone(value);
        },
        endAssistant: (chatId, messageId, finishedAt) => {
            requireGet(chatId);
            repository.finishAssistantMessage(chatId, messageId, finishedAt);
        },
        failAssistant: (chatId, messageId, error, finishedAt) => {
            requireGet(chatId);
            repository.failAssistantMessage(chatId, messageId, error, finishedAt);
        },
        delete: (chatId) => {
            repository.delete(chatId);
        },
        prune: (chatId, maxEventsPerChat) => {
            repository.prune(chatId, {maxEventsPerChat});
        },
    };
};
