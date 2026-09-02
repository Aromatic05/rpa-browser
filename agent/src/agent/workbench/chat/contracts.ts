import type {EntityRulePageKind} from '../../../automation/workflow/entity_rules';

/**
 * Persistent Chat Document domain contracts.
 *
 * A Chat is a continuous Codex-style transcript. One Chat contains multiple
 * turns; each turn may link to an existing Agent Session / task lifecycle. The
 * Session is NOT the Chat document — it remains the single-turn execution
 * lifecycle, and the Chat is the durable multi-turn transcript on top.
 *
 * Durability is event-sourced: every append is an immutable, ordered event with
 * a monotonic sequence. The stored events are the source of truth; the Chat
 * snapshot (projected blocks) is derived and replay-safe. The public document
 * representation is sanitized: no hidden chain-of-thought, no raw tool args,
 * selectors, JSON results, or internal execution ids.
 */

export type ChatId = string;
export type TurnId = string;
export type MessageId = string;
export type SessionId = string;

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
 * One user -> assistant exchange. A turn may link to the Agent Session / task
 * lifecycle that executed it. Multiple assistant turns can reference distinct
 * sessions across the life of a single Chat.
 */
export type ChatTurn = Readonly<{
    turnId: TurnId;
    sessionId?: SessionId;
    userMessageId: MessageId;
    assistantMessageId: MessageId;
    createdAt: number;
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
    createdAt: number;
    updatedAt: number;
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
    turns: ReadonlyArray<Readonly<{turnId: TurnId}>>;
    blocks: ReadonlyArray<ChatBlock>;
}>;

/**
 * Durable chat events. Each event is immutable and carries a monotonic
 * `seq`; appending is idempotent by `seq` so a reconnect/retry never
 * duplicates a block or fragments an assistant message.
 */
export type ChatEvent =
    | Readonly<{seq: number; kind: 'chat_created'; chatId: ChatId; title: string; createdAt: number}>
    | Readonly<{
        seq: number;
        kind: 'user_message_added';
        chatId: ChatId;
        blockId: MessageId;
        turnId: TurnId;
        sessionId?: SessionId;
        /** Stable assistant block reserved for this turn. Older logs may omit it. */
        assistantMessageId?: MessageId;
        text: string;
        createdAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'assistant_message_started';
        chatId: ChatId;
        blockId: MessageId;
        startedAt: number;
    }>
    | Readonly<{seq: number; kind: 'assistant_message_delta'; chatId: ChatId; blockId: MessageId; delta: string}>
    | Readonly<{
        seq: number;
        kind: 'assistant_message_finished';
        chatId: ChatId;
        blockId: MessageId;
        finishedAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'assistant_message_failed';
        chatId: ChatId;
        blockId: MessageId;
        error: Readonly<{code: string; message: string}>;
        finishedAt: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'browser_action_added';
        chatId: ChatId;
        blockId: string;
        action: BrowserAction;
        at: number;
    }>
    | Readonly<{
        seq: number;
        kind: 'browser_action_updated';
        chatId: ChatId;
        blockId: string;
        action: BrowserAction;
        at: number;
    }>
    | Readonly<{seq: number; kind: 'program_change_added'; chatId: ChatId; blockId: string; change: ProgramChange}>
    | Readonly<{
        seq: number;
        kind: 'interaction_added';
        chatId: ChatId;
        blockId: string;
        interaction: Interaction;
    }>
    | Readonly<{
        seq: number;
        kind: 'interaction_resolved';
        chatId: ChatId;
        blockId: string;
        interaction: Interaction;
    }>
    | Readonly<{
        seq: number;
        kind: 'system_notice_added';
        chatId: ChatId;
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
