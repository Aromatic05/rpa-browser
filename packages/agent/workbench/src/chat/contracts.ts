import type {EntityRulePageKind} from '@rpa/workflow/artifact';

/**
 * Persistent Chat Document domain contracts.
 *
 * A Chat is the product-facing projection of a persistent model conversation.
 * One Chat contains multiple turns. Every turn may link to a distinct Agent
 * execution Session for pause/resume/stop/HITL, while all turns on the same
 * branch reuse one structured pi conversation (roles, tool calls/results and
 * provider cache session identity). The sanitized Chat projection is never
 * replayed as model context.
 *
 * Durability is event-sourced: every append is an immutable, ordered event with
 * a monotonic sequence. The stored events are the source of truth; the Chat
 * snapshot (projected blocks) is derived and replay-safe. The public document
 * representation is sanitized: no hidden chain-of-thought, no raw tool args,
 * selectors, JSON results, or internal execution ids.
 */

export type ChatId = string;
export type BranchId = string;
export type TurnId = string;
export type MessageId = string;
export type SessionId = string;

export type ChatAttachment = Readonly<{
    attachmentId: string;
    name: string;
    kind: 'text' | 'image';
    mediaType: string;
    size: number;
}>;

export type ChatAttachmentPayload =
    | Readonly<ChatAttachment & {kind: 'text'; text: string}>
    | Readonly<ChatAttachment & {kind: 'image'; data: string}>;

export const MAIN_CHAT_BRANCH_ID: BranchId = 'main';

export type ChatEntityRef = Readonly<{
    entityId: string;
    label: string;
    kind?: EntityRulePageKind | 'unknown';
    pageOrTab?: string;
    revealTarget?: string;
    resolvable: boolean;
}>;

/** Reversibility vocabulary shared with the product effect semantics. */
export type EffectReversibility = 'unknown' | 'reversible' | 'compensatable' | 'irreversible';

export type ChatRole = 'user' | 'assistant' | 'system';

/**
 * One user -> assistant exchange. A turn may link to the execution Session that
 * ran it. Multiple turns can reference distinct execution Sessions while still
 * belonging to the same persistent model conversation.
 */
export type ChatTurn = Readonly<{
    turnId: TurnId;
    sessionId?: SessionId;
    userMessageId: MessageId;
    assistantMessageId: MessageId;
    createdAt: number;
}>;

export type ChatBranch = Readonly<{
    branchId: BranchId;
    parentBranchId?: BranchId;
    forkedFromTurnId?: TurnId;
    createdAt: number;
    turns: ReadonlyArray<ChatTurn>;
    blocks: ReadonlyArray<ChatBlock>;
}>;

/**
 * Semantic browser action projected for the product surface (spec §5.3, §13.1).
 * Carries user-meaningful effect presentation only — never raw tool args,
 * selectors, or step internals. One `presentationActionId` aggregates the
 * multiple internal primitives/retries of a single business action.
 */
export type BrowserAction = Readonly<{
    presentationActionId: string;
    verb: string;
    entity?: string;
    entityRef?: ChatEntityRef;
    valuePresentation?: string;
    effectSemantics?: EffectReversibility;
    state: 'started' | 'finished';
    sourceLocation?: Readonly<{source: string; line?: number}>;
    status?: 'succeeded' | 'failed';
}>;

export type ToolPresentationField = Readonly<{label: string; value: string}>;

export type ToolCallPresentation = Readonly<{
    toolCallId: string;
    toolName: string;
    classification: 'read' | 'control' | 'effect';
    title: string;
    status: 'running' | 'succeeded' | 'failed';
    fields: ReadonlyArray<ToolPresentationField>;
}>;

export type ToolOutputPresentation = Readonly<{
    toolCallId: string;
    toolName: string;
    status: 'pending' | 'streaming' | 'complete' | 'failed';
    summary: string;
}>;

/**
 * A program/source mutation surfaced into the Chat as evidence. Sanitized:
 * describes the change and the touched asset, never raw patch bodies.
 */
export type ProgramChange = Readonly<{
    changeId: string;
    assetKind: 'automation' | 'procedure' | 'recovery' | 'page_knowledge';
    assetName?: string;
    summary: string;
    revision?: string;
    at: number;
}>;

/** HITL / interaction boundary surfaced into the Chat (spec §9). */
export type Interaction = Readonly<{
    interactionId: string;
    kind: 'approval' | 'clarification' | 'recovery_decision' | 'takeover';
    headline: string;
    status: 'pending' | 'resolved';
    resolvedAt?: number;
}>;

/**
 * A durable block within the transcript. Blocks are stored through append
 * events; this is the projected in-memory shape. AssistantMessage is a single
 * stable identity updated by start/delta/finish — it is never a chain of
 * fragments.
 */
export type ChatBlock =
    | Readonly<{
        kind: 'user_message';
        blockId: MessageId;
        text: string;
        attachments?: ReadonlyArray<ChatAttachment>;
        createdAt: number;
    }>
    | Readonly<{
        kind: 'user_amendment';
        blockId: MessageId;
        turnId: TurnId;
        text: string;
        createdAt: number;
    }>
    | Readonly<{
        kind: 'assistant_message';
        blockId: MessageId;
        text: string;
        status: 'streaming' | 'complete' | 'failed';
        startedAt: number;
        finishedAt?: number;
        error?: Readonly<{code: string; message: string}>;
    }>
    | Readonly<{
        kind: 'thinking';
        blockId: string;
        text: string;
        status: 'streaming' | 'complete';
        startedAt: number;
        finishedAt?: number;
    }>
    | Readonly<{
        kind: 'tool_call';
        blockId: string;
        call: ToolCallPresentation;
        at: number;
    }>
    | Readonly<{
        kind: 'tool_output';
        blockId: string;
        output: ToolOutputPresentation;
        at: number;
    }>
    | Readonly<{
        kind: 'browser_action';
        blockId: string;
        action: BrowserAction;
        at: number;
    }>
    | Readonly<{
        kind: 'program_change';
        blockId: string;
        change: ProgramChange;
    }>
    | Readonly<{
        kind: 'interaction';
        blockId: string;
        interaction: Interaction;
    }>
    | Readonly<{
        kind: 'system_notice';
        blockId: string;
        text: string;
        level: 'info' | 'warning' | 'error';
        at: number;
    }>;

export type ChatDocument = Readonly<{
    chatId: ChatId;
    title: string;
    archived: boolean;
    createdAt: number;
    updatedAt: number;
    activeBranchId: BranchId;
    branches: ReadonlyArray<ChatBranch>;
    /** Active-branch aliases retained for document/rendering consumers. */
    turns: ReadonlyArray<ChatTurn>;
    blocks: ReadonlyArray<ChatBlock>;
    /** Monotonic sequence of the last applied event. Used for reconnect/replay. */
    lastSeq: number;
}>;

/**
 * Sanitized, product-facing view of a Chat (spec §13.1). Deliberately free of
 * any internal execution identity beyond the opaque chat/message ids needed for
 * stable streaming.
 */
export type ChatDocumentView = Readonly<{
    chatId: ChatId;
    title: string;
    createdAt: number;
    updatedAt: number;
    lastSeq: number;
    activeBranchId: BranchId;
    branches: ReadonlyArray<Readonly<{
        branchId: BranchId;
        parentBranchId?: BranchId;
        forkedFromTurnId?: TurnId;
        createdAt: number;
        turnCount: number;
    }>>;
    turns: ReadonlyArray<Readonly<{
        turnId: TurnId;
        userMessageId: MessageId;
        assistantMessageId: MessageId;
    }>>;
    blocks: ReadonlyArray<ChatBlock>;
}>;

export type ChatDeltaResetReason = 'client_ahead' | 'seq_gap' | 'structural_change' | 'too_large';

/**
 * Bounded, sanitized incremental projection. The durable ChatEvent log stays
 * backend-private: callers receive only current public-view rows touched by a
 * contiguous event tail. Structural branch changes and retention gaps require
 * a full Chat get instead of guessing state.
 */
export type ChatDeltaView = Readonly<{
    chatId: ChatId;
    afterSeq: number;
    lastSeq: number;
    title: string;
    updatedAt: number;
    activeBranchId: BranchId;
    status: 'unchanged' | 'delta' | 'reset_required';
    reason?: ChatDeltaResetReason;
    branchUpserts: ReadonlyArray<Readonly<{
        index: number;
        branch: ChatDocumentView['branches'][number];
    }>>;
    turnUpserts: ReadonlyArray<Readonly<{
        index: number;
        turn: ChatDocumentView['turns'][number];
    }>>;
    blockUpserts: ReadonlyArray<Readonly<{
        index: number;
        block: ChatBlock;
    }>>;
}>;

/**
 * Durable chat events. Each event is immutable and carries a monotonic
 * `seq`; appending is idempotent by `seq` so a reconnect/retry never
 * duplicates a block or fragments an assistant message.
 */
export type ChatEvent =
    | Readonly<{seq: number; kind: 'chat_created'; chatId: ChatId; title: string; createdAt: number}>
    | Readonly<{seq: number; kind: 'chat_renamed'; chatId: ChatId; title: string; at: number}>
    | Readonly<{seq: number; kind: 'chat_archived'; chatId: ChatId; at: number}>
    | Readonly<{
        seq: number;
        kind: 'chat_branch_created';
        chatId: ChatId;
        branchId: BranchId;
        parentBranchId: BranchId;
        forkedFromTurnId: TurnId;
        turns: ReadonlyArray<ChatTurn>;
        blocks: ReadonlyArray<ChatBlock>;
        createdAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'chat_branch_selected';
        chatId: ChatId;
        branchId: BranchId;
        at: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'user_message_added';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: MessageId;
        turnId: TurnId;
        sessionId?: SessionId;
        /** Stable assistant block reserved for this turn. Older logs may omit it. */
        assistantMessageId?: MessageId;
        text: string;
        attachments?: ReadonlyArray<ChatAttachmentPayload>;
        createdAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'user_amendment_added';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: MessageId;
        turnId: TurnId;
        text: string;
        createdAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'assistant_message_started';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: MessageId;
        startedAt: number;
    }>
    | Readonly<{seq: number; kind: 'assistant_message_delta'; chatId: ChatId; branchId?: BranchId; blockId: MessageId; delta: string}>
    | Readonly<{
        seq: number;
        kind: 'assistant_message_finished';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: MessageId;
        finishedAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'assistant_message_failed';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: MessageId;
        error: Readonly<{code: string; message: string}>;
        finishedAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'thinking_started';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        startedAt: number;
    }>
    | Readonly<{seq: number; kind: 'thinking_delta'; chatId: ChatId; branchId?: BranchId; blockId: string; delta: string}>
    | Readonly<{
        seq: number;
        kind: 'thinking_finished';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        finishedAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'tool_call_added';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        call: ToolCallPresentation;
        at: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'tool_call_updated';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        call: ToolCallPresentation;
        at: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'tool_output_added';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        output: ToolOutputPresentation;
        at: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'tool_output_updated';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        output: ToolOutputPresentation;
        at: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'browser_action_added';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        action: BrowserAction;
        at: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'browser_action_updated';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        action: BrowserAction;
        at: number;
    }>
    | Readonly<{seq: number; kind: 'program_change_added'; chatId: ChatId; branchId?: BranchId; blockId: string; change: ProgramChange}>
    | Readonly<{
        seq: number;
        kind: 'interaction_added';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        interaction: Interaction;
    }>
    | Readonly<{
        seq: number;
        kind: 'interaction_resolved';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        interaction: Interaction;
    }>
    | Readonly<{
        seq: number;
        kind: 'system_notice_added';
        chatId: ChatId;
        branchId?: BranchId;
        blockId: string;
        text: string;
        level: 'info' | 'warning' | 'error';
        at: number;
    }>;

export class ChatError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}
