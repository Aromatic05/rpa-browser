import type {BrowserAction, SemanticActionIntent} from './contracts';
import {createEntityRef} from './entity';
import {resolveVerb} from './verb';
import {presentValue} from './value';

export type ActionBlockMap = Readonly<Partial<Record<string, BrowserAction>>>;

export type ApplyResult = Readonly<{
    blocks: ActionBlockMap;
    /** `null` for silent observation/read/probe — no product action. */
    action: BrowserAction | null;
    /** True when a brand-new action block must be appended. */
    isNew: boolean;
    /** True when an existing block was updated in place (retry/coalesce). */
    isUpdate: boolean;
}>;

const nowOf = (at: number | undefined, now: (() => number) | undefined): number => at ?? now?.() ?? Date.now();

const hasVerbInput = (intent: SemanticActionIntent): boolean =>
    intent.businessVerb !== undefined || intent.verb !== undefined || intent.toolName !== undefined;

/** Project a freshly started business action from an intent. */
const buildAction = (intent: SemanticActionIntent, now: (() => number) | undefined): BrowserAction => {
    const resolution = resolveVerb(intent);
    const entity = intent.entity ? createEntityRef(intent.entity) : undefined;
    const value = presentValue(intent.value, intent.valueSensitivity ?? entity?.sensitivity ?? 'none');
    const terminal = intent.status === 'succeeded' || intent.status === 'failed';
    return {
        presentationActionId: intent.presentationActionId,
        verb: resolution.verb,
        ...(resolution.label ? {label: resolution.label} : {}),
        ...(entity ? {entity} : {}),
        ...(value !== undefined ? {value} : {}),
        risk: intent.risk ?? 'unknown',
        state: intent.status === 'succeeded' ? 'finished' : intent.status === 'failed' ? 'failed' : intent.status === 'retrying' ? 'retrying' : 'started',
        ...(terminal ? {status: intent.status} : {}),
        attempts: 1,
        ...(intent.source ? {source: intent.source} : {}),
        ...(intent.error ? {error: intent.error} : {}),
        at: nowOf(intent.at, now),
    };
};

/** Fold a physical attempt's status into an existing action block. */
const applyStatus = (base: BrowserAction, intent: SemanticActionIntent): BrowserAction => {
    switch (intent.status) {
        case 'started': {
            const restarting = base.state === 'finished' || base.state === 'failed';
            return {
                ...base,
                state: 'started',
                attempts: base.attempts + 1,
                ...(restarting ? {status: undefined, error: undefined} : {}),
            };
        }
        case 'retrying':
            return {
                ...base,
                state: 'retrying',
                attempts: intent.attempt ?? base.attempts + 1,
                ...(intent.error ? {error: intent.error} : {}),
            };
        case 'succeeded':
            return {
                ...base,
                state: 'finished',
                status: 'succeeded',
                attempts: intent.attempt ?? base.attempts,
                error: undefined,
            };
        case 'failed':
            return {
                ...base,
                state: 'failed',
                status: 'failed',
                attempts: intent.attempt ?? base.attempts + 1,
                ...(intent.error ? {error: intent.error} : {}),
            };
    }
};

/**
 * Merge an update intent into an existing block, keeping the single action
 * identity. New semantic facts (business verb, entity, value, risk, source)
 * refine the block; absent fields are preserved from the previous attempt.
 */
const merge = (existing: BrowserAction, intent: SemanticActionIntent): BrowserAction => {
    const entity = intent.entity ? createEntityRef(intent.entity) : existing.entity;
    const value = intent.value !== undefined
        ? presentValue(intent.value, intent.valueSensitivity ?? entity?.sensitivity ?? 'none')
        : existing.value;
    const next: BrowserAction = {
        ...existing,
        ...(hasVerbInput(intent) ? (() => {
            const resolution = resolveVerb(intent);
            return {verb: resolution.verb, ...(resolution.label ? {label: resolution.label} : {})};
        })() : {}),
        ...(entity ? {entity} : {}),
        ...(value !== undefined ? {value} : {}),
        ...(intent.risk ? {risk: intent.risk} : {}),
        ...(intent.source ? {source: intent.source} : {}),
        ...(intent.error ? {error: intent.error} : {}),
        at: nowOf(intent.at, undefined),
    };
    return applyStatus(next, intent);
};

/**
 * Pure reducer: fold one runtime intent into the action block map.
 *
 * Observation/read/probe intents are silent (`action: null`, map unchanged).
 * Every started/retried/failed/finished physical attempt for the same
 * `presentationActionId` updates the SAME block — retries never create
 * duplicate rows and a failure is never projected as a second action.
 */
export const applyIntent = (
    blocks: ActionBlockMap,
    intent: SemanticActionIntent,
    now?: () => number,
): ApplyResult => {
    if (intent.classification === 'read') {return {blocks, action: null, isNew: false, isUpdate: false};}
    const existing = blocks[intent.presentationActionId];
    if (!existing) {
        const action = buildAction(intent, now);
        return {blocks: {...blocks, [intent.presentationActionId]: action}, action, isNew: true, isUpdate: false};
    }
    const action = merge(existing, intent);
    return {blocks: {...blocks, [intent.presentationActionId]: action}, action, isNew: false, isUpdate: true};
};

/** Convenience stateful wrapper over the pure reducer. */
export type ActionReducer = Readonly<{
    apply: (intent: SemanticActionIntent) => BrowserAction | null;
    blocks: () => readonly BrowserAction[];
    reset: () => void;
}>;

export const createActionReducer = (options?: {now?: () => number}): ActionReducer => {
    let blocks: ActionBlockMap = {};
    return {
        apply(intent) {
            const result = applyIntent(blocks, intent, options?.now);
            blocks = result.blocks;
            return result.action;
        },
        blocks() {return Object.values(blocks).filter((block): block is BrowserAction => block !== undefined);},
        reset() {blocks = {};},
    };
};