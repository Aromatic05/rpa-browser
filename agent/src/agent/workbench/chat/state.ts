/**
 * Pure, replay-safe projection of Chat events into the Chat document.
 *
 * Events are applied strictly in `seq` order. Applying an event out of order or
 * with a non-consecutive sequence is rejected, guaranteeing that a persisted
 * log replays deterministically and a reconnect after a seq gap cannot guess
 * state.
 */
import {
    ChatError,
    type ChatBlock,
    type ChatDocument,
    type ChatEvent,
    type ChatTurn,
    type MessageId,
} from './contracts';

export type MutableChat = {
    chatId: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    turns: ChatTurn[];
    blocks: ChatBlock[];
    lastSeq: number;
};

export const emptyChat = (chatId: string, title: string, createdAt: number): MutableChat => ({
    chatId,
    title,
    createdAt,
    updatedAt: createdAt,
    turns: [],
    blocks: [],
    lastSeq: 0,
});

const freeze = (chat: MutableChat): ChatDocument =>
    Object.freeze({
        chatId: chat.chatId,
        title: chat.title,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        turns: Object.freeze(chat.turns.map((turn) => Object.freeze({...turn}))),
        blocks: Object.freeze(chat.blocks.map((block) => Object.freeze({...block}))),
        lastSeq: chat.lastSeq,
    });

const indexOfBlock = (chat: MutableChat, blockId: string): number =>
    chat.blocks.findIndex((block) => block.blockId === blockId);

const requireSeq = (chat: MutableChat, event: ChatEvent): void => {
    // Bounded retention drops the middle of the event log (see ChatStorage
    // prune). The first event after `chat_created` may therefore begin a
    // retained tail at any seq; everything after it must be strictly
    // consecutive so a replayed tail is still deterministic.
    if (chat.lastSeq === 1 && event.seq >= 2) {return;}
    if (event.seq !== chat.lastSeq + 1) {
        throw new ChatError(
            'ERR_CHAT_SEQ',
            `non-consecutive event seq for chat ${chat.chatId}: expected ${chat.lastSeq + 1}, got ${event.seq}`,
        );
    }
};

/**
 * Applies a single event to a mutable chat. Throws on seq gaps or unknown
 * block references, so replay is deterministic and never fabricates state.
 */
export const applyEvent = (chat: MutableChat, event: ChatEvent): void => {
    requireSeq(chat, event);
    switch (event.kind) {
        case 'chat_created': {
            chat.title = event.title;
            chat.createdAt = event.createdAt;
            chat.updatedAt = event.createdAt;
            break;
        }
        case 'user_message_added': {
            chat.turns.push(Object.freeze({
                turnId: event.turnId,
                ...(event.sessionId === undefined ? {} : {sessionId: event.sessionId}),
                userMessageId: event.blockId,
                assistantMessageId: event.assistantMessageId ?? event.blockId,
                createdAt: event.createdAt,
            }));
            chat.blocks.push(Object.freeze({
                kind: 'user_message',
                blockId: event.blockId,
                text: event.text,
                createdAt: event.createdAt,
            }));
            chat.updatedAt = event.createdAt;
            break;
        }
        case 'assistant_message_started': {
            chat.blocks.push(Object.freeze({
                kind: 'assistant_message',
                blockId: event.blockId,
                text: '',
                status: 'streaming',
                startedAt: event.startedAt,
            }));
            chat.updatedAt = event.startedAt;
            break;
        }
        case 'assistant_message_delta': {
            const index = indexOfBlock(chat, event.blockId);
            if (index < 0) {
                throw new ChatError('ERR_CHAT_BLOCK', `assistant delta for unknown block ${event.blockId}`);
            }
            const block = chat.blocks[index];
            if (block.kind !== 'assistant_message' || block.status !== 'streaming') {
                throw new ChatError('ERR_CHAT_BLOCK', `delta targets non-streaming block ${event.blockId}`);
            }
            chat.blocks[index] = Object.freeze({...block, text: block.text + event.delta});
            chat.updatedAt = event.seq;
            break;
        }
        case 'assistant_message_finished': {
            const index = indexOfBlock(chat, event.blockId);
            if (index < 0) {
                throw new ChatError('ERR_CHAT_BLOCK', `finish for unknown block ${event.blockId}`);
            }
            const block = chat.blocks[index];
            if (block.kind !== 'assistant_message' || block.status !== 'streaming') {
                throw new ChatError('ERR_CHAT_BLOCK', `finish targets non-streaming block ${event.blockId}`);
            }
            chat.blocks[index] = Object.freeze({...block, status: 'complete', finishedAt: event.finishedAt});
            chat.updatedAt = event.finishedAt;
            break;
        }
        case 'assistant_message_failed': {
            const index = indexOfBlock(chat, event.blockId);
            if (index < 0) {
                throw new ChatError('ERR_CHAT_BLOCK', `fail for unknown block ${event.blockId}`);
            }
            const block = chat.blocks[index];
            if (block.kind !== 'assistant_message' || block.status !== 'streaming') {
                throw new ChatError('ERR_CHAT_BLOCK', `fail targets non-streaming block ${event.blockId}`);
            }
            chat.blocks[index] = Object.freeze({
                ...block,
                status: 'failed',
                error: event.error,
                finishedAt: event.finishedAt,
            });
            chat.updatedAt = event.finishedAt;
            break;
        }
        case 'browser_action_added': {
            chat.blocks.push(Object.freeze({
                kind: 'browser_action',
                blockId: event.blockId,
                action: Object.freeze({...event.action}),
                at: event.at,
            }));
            chat.updatedAt = event.at;
            break;
        }
        case 'browser_action_updated': {
            const index = indexOfBlock(chat, event.blockId);
            if (index < 0) {
                throw new ChatError('ERR_CHAT_BLOCK', `action update for unknown block ${event.blockId}`);
            }
            const block = chat.blocks[index];
            if (block.kind !== 'browser_action') {
                throw new ChatError('ERR_CHAT_BLOCK', `action update targets non-action block ${event.blockId}`);
            }
            chat.blocks[index] = Object.freeze({
                ...block,
                action: Object.freeze({...event.action}),
                at: event.at,
            });
            chat.updatedAt = event.at;
            break;
        }
        case 'program_change_added': {
            chat.blocks.push(Object.freeze({
                kind: 'program_change',
                blockId: event.blockId,
                change: Object.freeze({...event.change}),
            }));
            chat.updatedAt = event.change.at;
            break;
        }
        case 'interaction_added': {
            chat.blocks.push(Object.freeze({
                kind: 'interaction',
                blockId: event.blockId,
                interaction: Object.freeze({...event.interaction}),
            }));
            chat.updatedAt = event.seq;
            break;
        }
        case 'interaction_resolved': {
            const index = indexOfBlock(chat, event.blockId);
            if (index < 0) {
                throw new ChatError('ERR_CHAT_BLOCK', `interaction resolve for unknown block ${event.blockId}`);
            }
            const block = chat.blocks[index];
            if (block.kind !== 'interaction') {
                throw new ChatError('ERR_CHAT_BLOCK', `interaction resolve targets non-interaction block ${event.blockId}`);
            }
            chat.blocks[index] = Object.freeze({
                ...block,
                interaction: Object.freeze({...event.interaction}),
            });
            chat.updatedAt = event.seq;
            break;
        }
        case 'system_notice_added': {
            chat.blocks.push(Object.freeze({
                kind: 'system_notice',
                blockId: event.blockId,
                text: event.text,
                level: event.level,
                at: event.at,
            }));
            chat.updatedAt = event.at;
            break;
        }
    }
    chat.lastSeq = event.seq;
};

/**
 * Projects a Chat document from an ordered event log. The result is
 * deterministic: the same events always produce the same document.
 */
export const projectChat = (events: ReadonlyArray<ChatEvent>): ChatDocument => {
    if (events.length === 0) {
        throw new ChatError('ERR_CHAT_EMPTY', 'cannot project a chat from an empty event list');
    }
    const first = events[0];
    if (first.kind !== 'chat_created') {
        throw new ChatError('ERR_CHAT_PROJECT', 'chat event log must start with chat_created');
    }
    const chat = emptyChat(first.chatId, first.title, first.createdAt);
    for (const event of events) {
        applyEvent(chat, event);
    }
    return freeze(chat);
};

/** Reads the current assistant text for a block id, if any. */
export const assistantTextOf = (chat: ChatDocument, blockId: MessageId): string | undefined => {
    const block = chat.blocks.find((candidate) => candidate.blockId === blockId);
    if (block?.kind === 'assistant_message') {return block.text;}
    return undefined;
};
