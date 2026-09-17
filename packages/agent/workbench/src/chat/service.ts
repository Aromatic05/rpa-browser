/**
 * Chat document service. Facade over the ChatRepository that produces the
 * sanitized, product-facing document view and offers a streaming assistant
 * lifecycle (start/delta/finish) that updates ONE stable AssistantMessage.
 */
import crypto from 'node:crypto';
import {
    type BranchId,
    type BrowserAction,
    type ChatAttachmentPayload,
    type ChatBlock,
    type ChatDeltaView,
    type ChatDocument,
    type ChatDocumentView,
    type ChatEvent,
    type ChatId,
    type ChatTurn,
    type MessageId,
    type ProgramChange,
    type ToolCallPresentation,
    type ToolOutputPresentation,
    MAIN_CHAT_BRANCH_ID,
} from './contracts';
import {createChatRepository, type ChatRepository, type CreateChatBranchInput, type UserAmendmentInput, type UserMessageInput} from './repository';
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
    delta: (chatId: ChatId, afterSeq: number) => ChatDeltaView;
    list: () => ReadonlyArray<ChatId>;
    rename: (chatId: ChatId, title: string) => ChatDocumentView;
    archive: (chatId: ChatId) => void;
    createBranch: (chatId: ChatId, input: CreateChatBranchInput) => ChatDocumentView;
    selectBranch: (chatId: ChatId, branchId: BranchId) => ChatDocumentView;
    appendUserMessage: (chatId: ChatId, input: UserMessageInput) => ChatTurn;
    appendUserAmendment: (chatId: ChatId, input: UserAmendmentInput) => MessageId;
    userAttachments: (chatId: ChatId, blockId: MessageId) => readonly ChatAttachmentPayload[];
    /** Returns the stable message id for streaming updates. */
    beginAssistant: (chatId: ChatId, startedAt?: number, messageId?: MessageId, branchId?: BranchId) => MessageId;
    /** Backend-only durable links used to reconcile restored Agent Sessions. */
    /** Marks streaming assistants with no durable Agent Session as interrupted.
     * Call once when a Workbench process starts; active Build proposals are
     * process-local, so an unbound streaming block after restart has no owner. */
    recoverInterruptedUnboundAssistants: (error?: Readonly<{code: string; message: string}>) => number;
    sessionLinks: () => ReadonlyArray<Readonly<{
        chatId: ChatId;
        branchId: BranchId;
        turnId: string;
        sessionId: string;
        assistantMessageId: MessageId;
        assistantStatus: 'missing' | 'streaming' | 'complete' | 'failed';
    }>>;
    streamAssistant: (chatId: ChatId, messageId: MessageId, delta: string, branchId?: BranchId) => void;
    beginThinking: (chatId: ChatId, blockId: string, startedAt?: number, branchId?: BranchId) => void;
    streamThinking: (chatId: ChatId, blockId: string, delta: string, branchId?: BranchId) => void;
    endThinking: (chatId: ChatId, blockId: string, finishedAt?: number, branchId?: BranchId) => void;
    addToolCall: (chatId: ChatId, blockId: string, call: ToolCallPresentation, at?: number, branchId?: BranchId) => void;
    updateToolCall: (chatId: ChatId, blockId: string, call: ToolCallPresentation, at?: number, branchId?: BranchId) => void;
    addToolOutput: (chatId: ChatId, blockId: string, output: ToolOutputPresentation, at?: number, branchId?: BranchId) => void;
    updateToolOutput: (chatId: ChatId, blockId: string, output: ToolOutputPresentation, at?: number, branchId?: BranchId) => void;
    /** Add or update ONE semantic BrowserAction block by presentation identity. */
    upsertBrowserAction: (chatId: ChatId, action: BrowserAction, at?: number, branchId?: BranchId) => void;
    addProgramChange: (chatId: ChatId, change: Omit<ProgramChange, 'changeId'>, branchId?: BranchId) => ProgramChange;
    endAssistant: (chatId: ChatId, messageId: MessageId, finishedAt?: number, branchId?: BranchId) => void;
    failAssistant: (
        chatId: ChatId,
        messageId: MessageId,
        error: Readonly<{code: string; message: string}>,
        finishedAt?: number,
        branchId?: BranchId,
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
const publicChatBlock = (block: ChatBlock): ChatBlock => {
    if (block.kind !== 'assistant_message' || block.status !== 'failed' || !block.error) {
        return Object.freeze({...block});
    }
    if (block.error.code !== 'ERR_AGENT_MODEL_REQUEST_FAILED') {
        return Object.freeze({...block, error: Object.freeze({...block.error})});
    }
    return Object.freeze({
        ...block,
        error: Object.freeze({
            code: block.error.code,
            message: 'The model request failed. Check Model Settings and try again.',
        }),
    });
};

export const toChatView = (chat: ChatDocument): ChatDocumentView =>
    Object.freeze({
        chatId: chat.chatId,
        title: chat.title,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        lastSeq: chat.lastSeq,
        activeBranchId: chat.activeBranchId,
        branches: Object.freeze(chat.branches.map((branch) => Object.freeze({
            branchId: branch.branchId,
            ...(branch.parentBranchId === undefined ? {} : {parentBranchId: branch.parentBranchId}),
            ...(branch.forkedFromTurnId === undefined ? {} : {forkedFromTurnId: branch.forkedFromTurnId}),
            createdAt: branch.createdAt,
            turnCount: branch.turns.length,
        }))),
        turns: Object.freeze(chat.turns.map((turn) => Object.freeze({
            turnId: turn.turnId,
            userMessageId: turn.userMessageId,
            assistantMessageId: turn.assistantMessageId,
        }))),
        blocks: Object.freeze(chat.blocks.map(publicChatBlock)),
    });

export const createChatService = (options: ChatServiceOptions = {}): ChatService => {
    const repository: ChatRepository = createChatRepository({
        storage: options.storage,
        now: options.now,
    });
    const defaultTitle = options.defaultTitle ?? 'Untitled chat';
    const titleOf = (input?: CreateChatServiceInput): string =>
        input?.title?.trim().length ? input.title.trim() : defaultTitle;
    const titleFromFirstMessage = (input: UserMessageInput): string => {
        const firstLine = input.text
            .split('\n')
            .map((line) => line.trim())
            .find((line) => line.length > 0) ?? '';
        const attachmentName = input.attachments?.find((attachment) => attachment.name.trim())?.name.trim() ?? '';
        const candidate = firstLine.length > 0 ? firstLine : attachmentName;
        return candidate.length > 64 ? `${candidate.slice(0, 64)}…` : candidate;
    };

    const requireGet = (chatId: ChatId): ChatDocument => {
        const chat = repository.get(chatId);
        if (chat === null) {
            throw new Error(`chat ${chatId} does not exist`);
        }
        return chat;
    };

    const MAX_DELTA_EVENTS = 128;
    const structuralDeltaEvent = (event: ChatEvent): boolean =>
        event.kind === 'chat_created'
        || event.kind === 'chat_archived'
        || event.kind === 'chat_branch_created'
        || event.kind === 'chat_branch_selected';
    const emptyDeltaRows = () => ({
        branchUpserts: Object.freeze([]),
        turnUpserts: Object.freeze([]),
        blockUpserts: Object.freeze([]),
    });
    const deltaBase = (view: ChatDocumentView, afterSeq: number) => ({
        chatId: view.chatId,
        afterSeq,
        lastSeq: view.lastSeq,
        title: view.title,
        updatedAt: view.updatedAt,
        activeBranchId: view.activeBranchId,
    });
    const resetDelta = (
        view: ChatDocumentView,
        afterSeq: number,
        reason: ChatDeltaView['reason'],
    ): ChatDeltaView => Object.freeze({
        ...deltaBase(view, afterSeq),
        status: 'reset_required',
        reason,
        ...emptyDeltaRows(),
    });
    const delta = (chatId: ChatId, afterSeq: number): ChatDeltaView => {
        if (!Number.isInteger(afterSeq) || afterSeq < 0) {
            throw new Error('chat delta afterSeq must be a non-negative integer');
        }
        const view = toChatView(requireGet(chatId));
        if (afterSeq === view.lastSeq) {
            return Object.freeze({...deltaBase(view, afterSeq), status: 'unchanged', ...emptyDeltaRows()});
        }
        if (afterSeq > view.lastSeq) {return resetDelta(view, afterSeq, 'client_ahead');}
        const events = repository.events(chatId).filter((event) => event.seq > afterSeq);
        if (events.length === 0 || events[0]?.seq !== afterSeq + 1) {
            return resetDelta(view, afterSeq, 'seq_gap');
        }
        if (events.length > MAX_DELTA_EVENTS) {return resetDelta(view, afterSeq, 'too_large');}
        if (events.some(structuralDeltaEvent)) {return resetDelta(view, afterSeq, 'structural_change');}

        const blockIds = new Set<string>();
        const turnIds = new Set<string>();
        const branchIds = new Set<BranchId>();
        for (const event of events) {
            if ('blockId' in event && typeof event.blockId === 'string') {blockIds.add(event.blockId);}
            if (event.kind === 'user_message_added') {turnIds.add(event.turnId);}
            if ('branchId' in event || 'blockId' in event) {
                branchIds.add('branchId' in event && event.branchId ? event.branchId : MAIN_CHAT_BRANCH_ID);
            }
        }
        const branchUpserts = view.branches.flatMap((branch, index) =>
            branchIds.has(branch.branchId) ? [Object.freeze({index, branch})] : []);
        const turnUpserts = view.turns.flatMap((turn, index) =>
            turnIds.has(turn.turnId) ? [Object.freeze({index, turn})] : []);
        const blockUpserts = view.blocks.flatMap((block, index) =>
            blockIds.has(block.blockId) ? [Object.freeze({index, block})] : []);
        return Object.freeze({
            ...deltaBase(view, afterSeq),
            status: 'delta',
            branchUpserts: Object.freeze(branchUpserts),
            turnUpserts: Object.freeze(turnUpserts),
            blockUpserts: Object.freeze(blockUpserts),
        });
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
        delta,
        list: () => repository.list(),
        rename: (chatId, title) => {
            requireGet(chatId);
            const normalized = title.trim();
            if (!normalized) {throw new Error('chat title must not be empty');}
            return toChatView(repository.rename(chatId, normalized.slice(0, 120)));
        },
        archive: (chatId) => {
            requireGet(chatId);
            repository.archive(chatId);
        },
        createBranch: (chatId, input) => {
            requireGet(chatId);
            return toChatView(repository.createBranch(chatId, input));
        },
        selectBranch: (chatId, branchId) => {
            requireGet(chatId);
            return toChatView(repository.selectBranch(chatId, branchId));
        },
        appendUserMessage: (chatId, input) => {
            const chat = requireGet(chatId);
            const autoTitle = chat.title === defaultTitle && chat.lastSeq === 1
                ? titleFromFirstMessage(input)
                : '';
            const turn = repository.appendUserMessage(chatId, input);
            if (autoTitle) {
                // Auto-title is presentation metadata. It must never turn a
                // successfully persisted user message into a failed send.
                try {repository.rename(chatId, autoTitle);} catch { /* keep the default title */ }
            }
            return turn;
        },
        appendUserAmendment: (chatId, input) => {
            requireGet(chatId);
            return repository.appendUserAmendment(chatId, input);
        },
        userAttachments: (chatId, blockId) => {
            requireGet(chatId);
            return repository.userAttachments(chatId, blockId);
        },
        beginAssistant: (chatId, startedAt, messageId, branchId) => {
            requireGet(chatId);
            return repository.startAssistantMessage(chatId, startedAt, messageId, branchId);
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
                for (const branch of document.branches) {
                    for (const turn of branch.turns) {
                        if (turn.sessionId) {continue;}
                        const assistant = branch.blocks.find((block) =>
                            block.kind === 'assistant_message' && block.blockId === turn.assistantMessageId);
                        if (assistant?.kind !== 'assistant_message' || assistant.status !== 'streaming') {continue;}
                        repository.failAssistantMessage(chatId, assistant.blockId, failure, undefined, branch.branchId);
                        recovered += 1;
                    }
                }
            }
            return recovered;
        },
        sessionLinks: () => repository.list().flatMap((chatId) => {
            const document = repository.get(chatId);
            if (!document) {return [];}
            return document.branches.flatMap((branch) => branch.turns.flatMap((turn) => {
                    if (!turn.sessionId) {return [];}
                    const direct = branch.blocks.find((block) =>
                        block.kind === 'assistant_message' && block.blockId === turn.assistantMessageId);
                    const userIndex = branch.blocks.findIndex((block) => block.blockId === turn.userMessageId);
                    const legacy = direct ?? branch.blocks.slice(userIndex + 1).find((block) => block.kind === 'assistant_message');
                    const assistant = legacy?.kind === 'assistant_message' ? legacy : undefined;
                    return [{
                        chatId,
                        branchId: branch.branchId,
                        turnId: turn.turnId,
                        sessionId: turn.sessionId,
                        assistantMessageId: assistant?.blockId ?? turn.assistantMessageId,
                        assistantStatus: assistant?.status ?? 'missing',
                    }];
                }));
        }),
        streamAssistant: (chatId, messageId, delta, branchId) => {
            requireGet(chatId);
            repository.deltaAssistantMessage(chatId, messageId, delta, branchId);
        },
        beginThinking: (chatId, blockId, startedAt, branchId) => {
            requireGet(chatId);
            repository.startThinking(chatId, blockId, startedAt, branchId);
        },
        streamThinking: (chatId, blockId, delta, branchId) => {
            requireGet(chatId);
            repository.deltaThinking(chatId, blockId, delta, branchId);
        },
        endThinking: (chatId, blockId, finishedAt, branchId) => {
            requireGet(chatId);
            repository.finishThinking(chatId, blockId, finishedAt, branchId);
        },
        addToolCall: (chatId, blockId, call, at, branchId) => {
            requireGet(chatId);
            repository.addToolCall(chatId, blockId, call, at, branchId);
        },
        updateToolCall: (chatId, blockId, call, at, branchId) => {
            requireGet(chatId);
            repository.updateToolCall(chatId, blockId, call, at, branchId);
        },
        addToolOutput: (chatId, blockId, output, at, branchId) => {
            requireGet(chatId);
            repository.addToolOutput(chatId, blockId, output, at, branchId);
        },
        updateToolOutput: (chatId, blockId, output, at, branchId) => {
            requireGet(chatId);
            repository.updateToolOutput(chatId, blockId, output, at, branchId);
        },
        upsertBrowserAction: (chatId, action, at, branchId) => {
            const document = requireGet(chatId);
            const branch = document.branches.find((candidate) => candidate.branchId === (branchId ?? document.activeBranchId));
            if (!branch) {throw new Error(`chat branch not found: ${String(branchId)}`);}
            const existing = branch.blocks.find((block) =>
                block.kind === 'browser_action'
                && block.action.presentationActionId === action.presentationActionId);
            if (existing?.kind === 'browser_action') {
                repository.updateBrowserAction(chatId, existing.blockId, action, at, branch.branchId);
                return;
            }
            repository.addBrowserAction(chatId, `action:${crypto.randomUUID()}`, action, at, branch.branchId);
        },
        addProgramChange: (chatId, change, branchId) => {
            const document = requireGet(chatId);
            const resolvedBranchId = branchId ?? document.activeBranchId;
            const value: ProgramChange = Object.freeze({changeId: crypto.randomUUID(), ...change});
            repository.addProgramChange(chatId, `change:${crypto.randomUUID()}`, value, resolvedBranchId);
            return structuredClone(value);
        },
        endAssistant: (chatId, messageId, finishedAt, branchId) => {
            requireGet(chatId);
            repository.finishAssistantMessage(chatId, messageId, finishedAt, branchId);
        },
        failAssistant: (chatId, messageId, error, finishedAt, branchId) => {
            requireGet(chatId);
            repository.failAssistantMessage(chatId, messageId, error, finishedAt, branchId);
        },
        delete: (chatId) => {
            repository.delete(chatId);
        },
        prune: (chatId, maxEventsPerChat) => {
            repository.prune(chatId, {maxEventsPerChat});
        },
    };
};
