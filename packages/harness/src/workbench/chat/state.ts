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
    MAIN_CHAT_BRANCH_ID,
    type BranchId,
    type ChatBlock,
    type ChatBranch,
    type ChatDocument,
    type ChatEvent,
    type ChatTurn,
    type MessageId,
} from './contracts';

type MutableChatBranch = {
    branchId: BranchId;
    parentBranchId?: BranchId;
    forkedFromTurnId?: string;
    createdAt: number;
    turns: ChatTurn[];
    blocks: ChatBlock[];
};

export type MutableChat = {
    chatId: string;
    title: string;
    archived: boolean;
    createdAt: number;
    updatedAt: number;
    activeBranchId: BranchId;
    branches: MutableChatBranch[];
    lastSeq: number;
};

const mutableMainBranch = (createdAt: number): MutableChatBranch => ({
    branchId: MAIN_CHAT_BRANCH_ID,
    createdAt,
    turns: [],
    blocks: [],
});

export const emptyChat = (chatId: string, title: string, createdAt: number): MutableChat => ({
    chatId,
    title,
    archived: false,
    createdAt,
    updatedAt: createdAt,
    activeBranchId: MAIN_CHAT_BRANCH_ID,
    branches: [mutableMainBranch(createdAt)],
    lastSeq: 0,
});

const freezeTurn = (turn: ChatTurn): ChatTurn => Object.freeze({...turn});
const freezeBlock = (block: ChatBlock): ChatBlock => Object.freeze({...block});
const freezeBranch = (branch: MutableChatBranch): ChatBranch => Object.freeze({
    branchId: branch.branchId,
    ...(branch.parentBranchId === undefined ? {} : {parentBranchId: branch.parentBranchId}),
    ...(branch.forkedFromTurnId === undefined ? {} : {forkedFromTurnId: branch.forkedFromTurnId}),
    createdAt: branch.createdAt,
    turns: Object.freeze(branch.turns.map(freezeTurn)),
    blocks: Object.freeze(branch.blocks.map(freezeBlock)),
});

const mutableBranch = (chat: MutableChat, branchId: BranchId): MutableChatBranch => {
    const branch = chat.branches.find((candidate) => candidate.branchId === branchId);
    if (!branch) {throw new ChatError('ERR_CHAT_BRANCH', `chat branch ${branchId} does not exist`);}
    return branch;
};

const freeze = (chat: MutableChat): ChatDocument => {
    const branches = Object.freeze(chat.branches.map(freezeBranch));
    const active = branches.find((branch) => branch.branchId === chat.activeBranchId);
    if (!active) {throw new ChatError('ERR_CHAT_BRANCH', `active chat branch ${chat.activeBranchId} does not exist`);}
    return Object.freeze({
        chatId: chat.chatId,
        title: chat.title,
        archived: chat.archived,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        activeBranchId: chat.activeBranchId,
        branches,
        turns: active.turns,
        blocks: active.blocks,
        lastSeq: chat.lastSeq,
    });
};

const indexOfBlock = (branch: MutableChatBranch, blockId: string): number =>
    branch.blocks.findIndex((block) => block.blockId === blockId);

const insertRuntimeBlock = (branch: MutableChatBranch, block: ChatBlock): void => {
    const assistantIndex = branch.blocks.findIndex((candidate) =>
        candidate.kind === 'assistant_message' && candidate.status === 'streaming');
    if (assistantIndex < 0) {branch.blocks.push(block); return;}
    branch.blocks.splice(assistantIndex, 0, block);
};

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

const eventBranch = (chat: MutableChat, branchId?: BranchId): MutableChatBranch =>
    mutableBranch(chat, branchId ?? MAIN_CHAT_BRANCH_ID);

/** Applies one durable Chat event. Branch-scoped events without `branchId` are
 * legacy/main-branch events so old persisted logs remain replayable. */
export const applyEvent = (chat: MutableChat, event: ChatEvent): void => {
    requireSeq(chat, event);
    switch (event.kind) {
        case 'chat_created': {
            chat.title = event.title;
            chat.createdAt = event.createdAt;
            chat.updatedAt = event.createdAt;
            mutableBranch(chat, MAIN_CHAT_BRANCH_ID).createdAt = event.createdAt;
            break;
        }
        case 'chat_renamed': {
            chat.title = event.title;
            chat.updatedAt = event.at;
            break;
        }
        case 'chat_archived': {
            chat.archived = true;
            chat.updatedAt = event.at;
            break;
        }
        case 'chat_branch_created': {
            if (chat.branches.some((branch) => branch.branchId === event.branchId)) {
                throw new ChatError('ERR_CHAT_BRANCH', `chat branch ${event.branchId} already exists`);
            }
            mutableBranch(chat, event.parentBranchId);
            chat.branches.push({
                branchId: event.branchId,
                parentBranchId: event.parentBranchId,
                forkedFromTurnId: event.forkedFromTurnId,
                createdAt: event.createdAt,
                turns: event.turns.map(freezeTurn),
                blocks: event.blocks.map(freezeBlock),
            });
            chat.activeBranchId = event.branchId;
            chat.updatedAt = event.createdAt;
            break;
        }
        case 'chat_branch_selected': {
            mutableBranch(chat, event.branchId);
            chat.activeBranchId = event.branchId;
            chat.updatedAt = event.at;
            break;
        }
        case 'user_message_added': {
            const branch = eventBranch(chat, event.branchId);
            branch.turns.push(Object.freeze({
                turnId: event.turnId,
                ...(event.sessionId === undefined ? {} : {sessionId: event.sessionId}),
                userMessageId: event.blockId,
                assistantMessageId: event.assistantMessageId ?? event.blockId,
                createdAt: event.createdAt,
            }));
            branch.blocks.push(Object.freeze({
                kind: 'user_message',
                blockId: event.blockId,
                text: event.text,
                ...(event.attachments?.length ? {attachments: Object.freeze(event.attachments.map((attachment) => Object.freeze({
                    attachmentId: attachment.attachmentId,
                    name: attachment.name,
                    kind: attachment.kind,
                    mediaType: attachment.mediaType,
                    size: attachment.size,
                })))} : {}),
                createdAt: event.createdAt,
            }));
            chat.updatedAt = event.createdAt;
            break;
        }
        case 'user_amendment_added': {
            const branch = eventBranch(chat, event.branchId);
            if (!branch.turns.some((turn) => turn.turnId === event.turnId)) {
                throw new ChatError('ERR_CHAT_TURN', `amendment targets unknown turn ${event.turnId}`);
            }
            branch.blocks.push(Object.freeze({
                kind: 'user_amendment',
                blockId: event.blockId,
                turnId: event.turnId,
                text: event.text,
                createdAt: event.createdAt,
            }));
            chat.updatedAt = event.createdAt;
            break;
        }
        case 'assistant_message_started': {
            const branch = eventBranch(chat, event.branchId);
            branch.blocks.push(Object.freeze({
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
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `assistant delta for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'assistant_message' || block.status !== 'streaming') {
                throw new ChatError('ERR_CHAT_BLOCK', `delta targets non-streaming block ${event.blockId}`);
            }
            branch.blocks[index] = Object.freeze({...block, text: block.text + event.delta});
            chat.updatedAt = event.seq;
            break;
        }
        case 'assistant_message_finished': {
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `finish for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'assistant_message' || block.status !== 'streaming') {
                throw new ChatError('ERR_CHAT_BLOCK', `finish targets non-streaming block ${event.blockId}`);
            }
            branch.blocks[index] = Object.freeze({...block, status: 'complete', finishedAt: event.finishedAt});
            chat.updatedAt = event.finishedAt;
            break;
        }
        case 'assistant_message_failed': {
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `fail for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'assistant_message' || block.status !== 'streaming') {
                throw new ChatError('ERR_CHAT_BLOCK', `fail targets non-streaming block ${event.blockId}`);
            }
            branch.blocks[index] = Object.freeze({...block, status: 'failed', error: event.error, finishedAt: event.finishedAt});
            chat.updatedAt = event.finishedAt;
            break;
        }
        case 'thinking_started': {
            const branch = eventBranch(chat, event.branchId);
            insertRuntimeBlock(branch, Object.freeze({
                kind: 'thinking',
                blockId: event.blockId,
                text: '',
                status: 'streaming',
                startedAt: event.startedAt,
            }));
            chat.updatedAt = event.startedAt;
            break;
        }
        case 'thinking_delta': {
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `thinking delta for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'thinking' || block.status !== 'streaming') {
                throw new ChatError('ERR_CHAT_BLOCK', `thinking delta targets non-streaming block ${event.blockId}`);
            }
            branch.blocks[index] = Object.freeze({...block, text: block.text + event.delta});
            chat.updatedAt = event.seq;
            break;
        }
        case 'thinking_finished': {
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `thinking finish for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'thinking' || block.status !== 'streaming') {
                throw new ChatError('ERR_CHAT_BLOCK', `thinking finish targets non-streaming block ${event.blockId}`);
            }
            branch.blocks[index] = Object.freeze({...block, status: 'complete', finishedAt: event.finishedAt});
            chat.updatedAt = event.finishedAt;
            break;
        }
        case 'tool_call_added': {
            const branch = eventBranch(chat, event.branchId);
            insertRuntimeBlock(branch, Object.freeze({kind: 'tool_call', blockId: event.blockId, call: Object.freeze({...event.call}), at: event.at}));
            chat.updatedAt = event.at;
            break;
        }
        case 'tool_call_updated': {
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `tool update for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'tool_call') {throw new ChatError('ERR_CHAT_BLOCK', `tool update targets non-tool block ${event.blockId}`);}
            branch.blocks[index] = Object.freeze({...block, call: Object.freeze({...event.call}), at: event.at});
            chat.updatedAt = event.at;
            break;
        }
        case 'tool_output_added': {
            const branch = eventBranch(chat, event.branchId);
            insertRuntimeBlock(branch, Object.freeze({kind: 'tool_output', blockId: event.blockId, output: Object.freeze({...event.output}), at: event.at}));
            chat.updatedAt = event.at;
            break;
        }
        case 'tool_output_updated': {
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `tool output update for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'tool_output') {throw new ChatError('ERR_CHAT_BLOCK', `tool output update targets non-output block ${event.blockId}`);}
            branch.blocks[index] = Object.freeze({...block, output: Object.freeze({...event.output}), at: event.at});
            chat.updatedAt = event.at;
            break;
        }
        case 'browser_action_added': {
            const branch = eventBranch(chat, event.branchId);
            branch.blocks.push(Object.freeze({kind: 'browser_action', blockId: event.blockId, action: Object.freeze({...event.action}), at: event.at}));
            chat.updatedAt = event.at;
            break;
        }
        case 'browser_action_updated': {
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `action update for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'browser_action') {throw new ChatError('ERR_CHAT_BLOCK', `action update targets non-action block ${event.blockId}`);}
            branch.blocks[index] = Object.freeze({...block, action: Object.freeze({...event.action}), at: event.at});
            chat.updatedAt = event.at;
            break;
        }
        case 'program_change_added': {
            const branch = eventBranch(chat, event.branchId);
            branch.blocks.push(Object.freeze({kind: 'program_change', blockId: event.blockId, change: Object.freeze({...event.change})}));
            chat.updatedAt = event.change.at;
            break;
        }
        case 'interaction_added': {
            const branch = eventBranch(chat, event.branchId);
            branch.blocks.push(Object.freeze({kind: 'interaction', blockId: event.blockId, interaction: Object.freeze({...event.interaction})}));
            chat.updatedAt = event.seq;
            break;
        }
        case 'interaction_resolved': {
            const branch = eventBranch(chat, event.branchId);
            const index = indexOfBlock(branch, event.blockId);
            if (index < 0) {throw new ChatError('ERR_CHAT_BLOCK', `interaction resolve for unknown block ${event.blockId}`);}
            const block = branch.blocks[index];
            if (block.kind !== 'interaction') {throw new ChatError('ERR_CHAT_BLOCK', `interaction resolve targets non-interaction block ${event.blockId}`);}
            branch.blocks[index] = Object.freeze({...block, interaction: Object.freeze({...event.interaction})});
            chat.updatedAt = event.seq;
            break;
        }
        case 'system_notice_added': {
            const branch = eventBranch(chat, event.branchId);
            branch.blocks.push(Object.freeze({kind: 'system_notice', blockId: event.blockId, text: event.text, level: event.level, at: event.at}));
            chat.updatedAt = event.at;
            break;
        }
    }
    chat.lastSeq = event.seq;
};

export const projectChat = (events: ReadonlyArray<ChatEvent>): ChatDocument => {
    if (events.length === 0) {throw new ChatError('ERR_CHAT_EMPTY', 'cannot project a chat from an empty event list');}
    const first = events[0];
    if (first.kind !== 'chat_created') {throw new ChatError('ERR_CHAT_PROJECT', 'chat event log must start with chat_created');}
    const chat = emptyChat(first.chatId, first.title, first.createdAt);
    for (const event of events) {applyEvent(chat, event);}
    return freeze(chat);
};

export const assistantTextOf = (chat: ChatDocument, blockId: MessageId): string | undefined => {
    for (const branch of chat.branches) {
        const block = branch.blocks.find((candidate) => candidate.blockId === blockId);
        if (block?.kind === 'assistant_message') {return block.text;}
    }
    return undefined;
};
