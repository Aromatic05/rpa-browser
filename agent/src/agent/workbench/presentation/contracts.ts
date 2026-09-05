import type {EntityRulePageKind} from '../../../automation/workflow/entity_rules';
import type {EffectReversibility} from '../../../program/effects/contracts';

/**
 * Pure product presentation contracts (AgentProductInteraction §5.3, §13.1;
 * WorkbenchInfrastructure §5.3/5.4).
 *
 * Everything in this module is a *product* projection: opaque semantic identity
 * plus a human-readable label. Selector/a11y/node ids, raw tool names, tool
 * args and JSON payloads must never cross into these types.
 */

/** How a presented value must be treated in the product surface. */
export type ActionSensitivity = 'none' | 'pii' | 'secret';

/** Semantic kind of an Entity — never a raw node/ref kind. */
export type EntityKind = EntityRulePageKind | 'unknown';

/**
 * Sanitized opaque Entity reference shared by Chat and Run (spec §12.1).
 * Carries only the opaque product identity, semantic label/kind, opaque
 * page-or-tab identity, opaque reveal target, sensitivity and resolvability.
 * Never a selector, a11y id, raw node id or physical ref.
 */
export type EntityRef = Readonly<{
    /** Opaque product identity shared with Chat/Run; never a raw ref/node id. */
    entityId: string;
    /** Sanitized semantic label, e.g. "配送地址". */
    label: string;
    kind: EntityKind;
    /** Opaque page-or-tab identity; never a raw tab handle. */
    pageOrTab?: string;
    /** Opaque target the UI can hand back to reveal/highlight (hover only). */
    revealTarget?: string;
    sensitivity: ActionSensitivity;
    /** True when the entity can currently be resolved/revealed in the page. */
    resolvable: boolean;
}>;

/** Semantic Entity input. DOM/control kinds are intentionally not representable. */
export type SemanticEntityInput = Readonly<{
    label?: string;
    kind?: EntityKind;
    pageOrTab?: string;
    revealTarget?: string;
    /** Opaque identity if the runtime already owns one; else derived. */
    entityId?: string;
    sensitivity?: ActionSensitivity;
    resolvable?: boolean;
}>;

/** Optional program source location / syntax node of the action. */
export type ProgramSourceRef = Readonly<{
    program: string;
    nodeId?: string;
    line?: number;
}>;

export type ActionClassification = 'read' | 'control' | 'effect';

/**
 * Typed runtime input for the presentation layer. `toolName`/`value` are the
 * raw physical facts; `businessVerb`/`businessLabel` are the Entity Rules /
 * Program metadata meaning and take precedence. `verb` is a runtime-decided
 * human-readable verb (conservative physical tier). Observation/read intents
 * are silent and yield no product action.
 */
export type SemanticActionIntent = Readonly<{
    /** Stable identity that aggregates every physical attempt of one business action. */
    presentationActionId: string;
    classification: ActionClassification;
    status: 'started' | 'retrying' | 'succeeded' | 'failed';
    /** Raw runtime tool name — never projected verbatim; only maps to a safe verb. */
    toolName?: string;
    /** Runtime-decided human-readable verb (physical tier). */
    verb?: string;
    /** Business meaning from Entity Rules / Program metadata — highest precedence. */
    businessVerb?: string;
    businessLabel?: string;
    entity?: SemanticEntityInput;
    value?: unknown;
    valueSensitivity?: ActionSensitivity;
    risk?: EffectReversibility;
    source?: ProgramSourceRef;
    /** Physical attempt number; absent means the reducer counts attempts itself. */
    attempt?: number;
    error?: Readonly<{code: string; message: string}>;
    at?: number;
}>;

export type BrowserActionState = 'started' | 'retrying' | 'finished' | 'failed';

/**
 * Semantic browser action projected for the product surface (spec §3.3).
 * One `presentationActionId` stays one block across start/retry/failure/
 * finish. `value` is already sanitized: secrets never render, PII is
 * summarized, ordinary values are bounded.
 */
export type BrowserAction = Readonly<{
    presentationActionId: string;
    /** Business verb when known, else a conservative human-readable verb, else a neutral mutation label. */
    verb: string;
    /** Business label when Program/Entity Rules provide one. */
    label?: string;
    entity?: EntityRef;
    /** Sanitized, product-safe value presentation. */
    value?: string;
    risk: EffectReversibility;
    state: BrowserActionState;
    status?: 'succeeded' | 'failed';
    /** Physical attempt count (retries included), always >= 1. */
    attempts: number;
    source?: ProgramSourceRef;
    error?: Readonly<{code: string; message: string}>;
    at: number;
}>;

/** Semantic prominence derived from effect reversibility. */
export type ActionProminence = 'low' | 'medium' | 'high' | 'critical';