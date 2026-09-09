/**
 * Event log repository for a Chat. Owns the mapping between the durable event
 * log (via ChatStorage) and the projected Chat document. Append is idempotent
 * by seq, so a reconnect/replay never duplicates a block or fragments an
 * assistant message.
 */
import crypto from 'node:crypto';
import {
    ChatError,
    MAIN_CHAT_BRANCH_ID,
    type BranchId,
    type BrowserAction,
    type ChatBlock,
    type ChatDocument,
    type ChatAttachmentPayload,
    type ChatEvent,
    type ChatId,
    type ChatTurn,
    type Interaction,
    type MessageId,
    type ProgramChange,
    type SessionId,
    type ToolCallPresentation,
    type ToolOutputPresentation,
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
    attachments?: readonly ChatAttachmentPayload[];
    branchId?: BranchId;
    turnId?: TurnId;
    sessionId?: SessionId;
    createdAt?: number;
}>;

export type UserAmendmentInput = Readonly<{
    turnId: TurnId;
    text: string;
    branchId?: BranchId;
    createdAt?: number;
}>;

export type CreateChatBranchInput = Readonly<{
    branchId?: BranchId;
    parentBranchId: BranchId;
    forkedFromTurnId: TurnId;
    turns: ReadonlyArray<ChatTurn>;
    blocks: ReadonlyArray<ChatBlock>;
    createdAt?: number;
}>;

export type ChatRepository = Readonly<{
    create: (input: CreateChatInput) => ChatDocument;
    get: (chatId: ChatId) => ChatDocument | null;
    events: (chatId: ChatId) => ReadonlyArray<ChatEvent>;
    list: () => ReadonlyArray<ChatId>;
    rename: (chatId: ChatId, title: string, at?: number) => ChatDocument;
    archive: (chatId: ChatId, at?: number) => ChatDocument;
    createBranch: (chatId: ChatId, input: CreateChatBranchInput) => ChatDocument;
    selectBranch: (chatId: ChatId, branchId: BranchId, at?: number) => ChatDocument;
    appendUserMessage: (chatId: ChatId, input: UserMessageInput) => ChatTurn;
    appendUserAmendment: (chatId: ChatId, input: UserAmendmentInput) => MessageId;
    userAttachments: (chatId: ChatId, blockId: MessageId) => readonly ChatAttachmentPayload[];
    startAssistantMessage: (chatId: ChatId, startedAt?: number, messageId?: MessageId, branchId?: BranchId) => MessageId;
    deltaAssistantMessage: (chatId: ChatId, blockId: MessageId, delta: string, branchId?: BranchId) => void;
    finishAssistantMessage: (chatId: ChatId, blockId: MessageId, finishedAt?: number, branchId?: BranchId) => void;
    failAssistantMessage: (
        chatId: ChatId,
        blockId: MessageId,
        error: Readonly<{code: string; message: string}>,
        finishedAt?: number,
        branchId?: BranchId,
    ) => void;
    startThinking: (chatId: ChatId, blockId: string, startedAt?: number, branchId?: BranchId) => void;
    deltaThinking: (chatId: ChatId, blockId: string, delta: string, branchId?: BranchId) => void;
    finishThinking: (chatId: ChatId, blockId: string, finishedAt?: number, branchId?: BranchId) => void;
    addToolCall: (chatId: ChatId, blockId: string, call: ToolCallPresentation, at?: number, branchId?: BranchId) => void;
    updateToolCall: (chatId: ChatId, blockId: string, call: ToolCallPresentation, at?: number, branchId?: BranchId) => void;
    addToolOutput: (chatId: ChatId, blockId: string, output: ToolOutputPresentation, at?: number, branchId?: BranchId) => void;
    updateToolOutput: (chatId: ChatId, blockId: string, output: ToolOutputPresentation, at?: number, branchId?: BranchId) => void;
    addBrowserAction: (chatId: ChatId, blockId: string, action: BrowserAction, at?: number, branchId?: BranchId) => void;
    updateBrowserAction: (chatId: ChatId, blockId: string, action: BrowserAction, at?: number, branchId?: BranchId) => void;
    addProgramChange: (chatId: ChatId, blockId: string, change: ProgramChange, branchId?: BranchId) => void;
    addInteraction: (chatId: ChatId, blockId: string, interaction: Interaction, branchId?: BranchId) => void;
    resolveInteraction: (chatId: ChatId, blockId: string, interaction: Interaction, branchId?: BranchId) => void;
    addSystemNotice: (
        chatId: ChatId,
        blockId: string,
        text: string,
        level: 'info' | 'warning' | 'error',
        at?: number,
        branchId?: BranchId,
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
    const resolveBranchId = (chatId: ChatId, branchId?: BranchId): BranchId =>
        branchId ?? loadProjected(chatId)?.activeBranchId ?? MAIN_CHAT_BRANCH_ID;
    const branchField = (chatId: ChatId, branchId?: BranchId): Readonly<{branchId?: BranchId}> => {
        const resolved = resolveBranchId(chatId, branchId);
        return resolved === MAIN_CHAT_BRANCH_ID ? {} : {branchId: resolved};
    };

    /** Validates the candidate projection, commits it durably, then advances
     *  the in-memory mirror. A failed storage append must leave memory at the
     *  last durable sequence. */
    const persist = (chatId: ChatId, events: ReadonlyArray<ChatEvent>): void => {
        const current = loadProjected(chatId);
        if (current === null) {
            throw new ChatError('ERR_CHAT_NOT_FOUND', `chat ${chatId} does not exist`);
        }
        const log = [...(logs.get(chatId) ?? []), ...events];
        const projected = projectChat(log);
        if (storage) {storage.append(chatId, events);}
        logs.set(chatId, log);
        cache.set(chatId, projected);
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
            const projected = projectChat([event]);
            if (storage) {storage.append(chatId, [event]);}
            logs.set(chatId, [event]);
            cache.set(chatId, projected);
            return projected;
        },
        get: loadProjected,
        events: (chatId) => {
            if (!logs.has(chatId) && storage) {refreshLog(chatId);}
            return Object.freeze([...(logs.get(chatId) ?? [])]);
        },
        list: () => {
            const ids = storage ? [...storage.list()] : [...logs.keys()];
            return Object.freeze(ids.filter((chatId) => loadProjected(chatId)?.archived !== true));
        },
        rename: (chatId, title, at) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'chat_renamed',
                chatId,
                title,
                at: at ?? now(),
            });
            persist(chatId, [event]);
            return loadProjected(chatId) as ChatDocument;
        },
        archive: (chatId, at) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'chat_archived',
                chatId,
                at: at ?? now(),
            });
            persist(chatId, [event]);
            return loadProjected(chatId) as ChatDocument;
        },
        createBranch: (chatId, input) => {
            const branchId = input.branchId ?? newId();
            const createdAt = input.createdAt ?? now();
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'chat_branch_created',
                chatId,
                branchId,
                parentBranchId: input.parentBranchId,
                forkedFromTurnId: input.forkedFromTurnId,
                turns: Object.freeze(input.turns.map((turn) => Object.freeze({...turn}))),
                blocks: Object.freeze(input.blocks.map((block) => Object.freeze({...block}))),
                createdAt,
            });
            persist(chatId, [event]);
            return loadProjected(chatId) as ChatDocument;
        },
        selectBranch: (chatId, branchId, at) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'chat_branch_selected',
                chatId,
                branchId,
                at: at ?? now(),
            });
            persist(chatId, [event]);
            return loadProjected(chatId) as ChatDocument;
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
                ...branchField(chatId, input.branchId),
                blockId,
                turnId,
                ...(input.sessionId === undefined ? {} : {sessionId: input.sessionId}),
                assistantMessageId,
                text: input.text,
                ...(input.attachments?.length ? {attachments: structuredClone(input.attachments)} : {}),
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
        appendUserAmendment: (chatId, input) => {
            const text = input.text.trim();
            if (!text) {throw new ChatError('ERR_CHAT_BAD_ARGS', 'chat amendment text is required');}
            const blockId: MessageId = newId();
            const createdAt = input.createdAt ?? now();
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'user_amendment_added',
                chatId,
                ...branchField(chatId, input.branchId),
                blockId,
                turnId: input.turnId,
                text,
                createdAt,
            });
            persist(chatId, [event]);
            return blockId;
        },
        userAttachments: (chatId, blockId) => {
            if (!logs.has(chatId) && storage) {refreshLog(chatId);}
            const event = (logs.get(chatId) ?? []).find((candidate) =>
                candidate.kind === 'user_message_added' && candidate.blockId === blockId);
            return event?.kind === 'user_message_added' && event.attachments
                ? Object.freeze(structuredClone(event.attachments))
                : Object.freeze([]);
        },
        startAssistantMessage: (chatId, startedAt, messageId, branchId) => {
            const blockId: MessageId = messageId ?? newId();
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'assistant_message_started',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                startedAt: startedAt ?? now(),
            });
            persist(chatId, [event]);
            return blockId;
        },
        deltaAssistantMessage: (chatId, blockId, delta, branchId) => {
            if (delta.length === 0) {return;}
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'assistant_message_delta',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                delta,
            });
            persist(chatId, [event]);
        },
        finishAssistantMessage: (chatId, blockId, finishedAt, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'assistant_message_finished',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                finishedAt: finishedAt ?? now(),
            });
            persist(chatId, [event]);
        },
        failAssistantMessage: (chatId, blockId, error, finishedAt, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'assistant_message_failed',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                error,
                finishedAt: finishedAt ?? now(),
            });
            persist(chatId, [event]);
        },
        startThinking: (chatId, blockId, startedAt, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'thinking_started',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                startedAt: startedAt ?? now(),
            });
            persist(chatId, [event]);
        },
        deltaThinking: (chatId, blockId, delta, branchId) => {
            if (delta.length === 0) {return;}
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'thinking_delta',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                delta,
            });
            persist(chatId, [event]);
        },
        finishThinking: (chatId, blockId, finishedAt, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'thinking_finished',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                finishedAt: finishedAt ?? now(),
            });
            persist(chatId, [event]);
        },
        addToolCall: (chatId, blockId, call, at, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'tool_call_added',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                call,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        updateToolCall: (chatId, blockId, call, at, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'tool_call_updated',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                call,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        addToolOutput: (chatId, blockId, output, at, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'tool_output_added',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                output,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        updateToolOutput: (chatId, blockId, output, at, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'tool_output_updated',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                output,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        addBrowserAction: (chatId, blockId, action, at, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'browser_action_added',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                action,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        updateBrowserAction: (chatId, blockId, action, at, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'browser_action_updated',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                action,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        addProgramChange: (chatId, blockId, change, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'program_change_added',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                change,
            });
            persist(chatId, [event]);
        },
        addInteraction: (chatId, blockId, interaction, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'interaction_added',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                interaction,
            });
            persist(chatId, [event]);
        },
        resolveInteraction: (chatId, blockId, interaction, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'interaction_resolved',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                interaction,
            });
            persist(chatId, [event]);
        },
        addSystemNotice: (chatId, blockId, text, level, at, branchId) => {
            const event: ChatEvent = Object.freeze({
                seq: nextSeq(chatId),
                kind: 'system_notice_added',
                chatId,
                ...branchField(chatId, branchId),
                blockId,
                text,
                level,
                at: at ?? now(),
            });
            persist(chatId, [event]);
        },
        prune: (chatId, policy) => {
            if (!policy.maxEventsPerChat) {return;}
            if ((loadProjected(chatId)?.branches.length ?? 1) > 1) {return;}
            const lastSeq = loadProjected(chatId)?.lastSeq ?? 0;
            const current = logs.get(chatId) ?? [];
            // Start at the desired bounded tail, then expand backwards until
            // the retained log is independently replayable. Update events such
            // as assistant deltas depend on their corresponding start event;
            // correctness wins over the requested event cap.
            const desiredMinSeq = Math.max(2, lastSeq - policy.maxEventsPerChat + 2);
            let minSeq = desiredMinSeq;
            let log = current.filter((event) => event.seq === 1 || event.seq >= minSeq);
            while (minSeq > 2) {
                try {
                    projectChat(log);
                    break;
                } catch {
                    minSeq -= 1;
                    log = current.filter((event) => event.seq === 1 || event.seq >= minSeq);
                }
            }
            // The unpruned single-branch log is already the repository source
            // of truth; reaching seq 2 must therefore be replayable.
            projectChat(log);
            if (storage) {storage.prune(chatId, minSeq);}
            logs.set(chatId, log);
            cache.delete(chatId);
        },
        delete: (chatId) => {
            storage?.delete(chatId);
            cache.delete(chatId);
            logs.delete(chatId);
        },
    };
};