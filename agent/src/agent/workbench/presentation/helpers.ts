import type {EffectReversibility} from '../../../program/effects/contracts';
import type {BrowserAction as ChatBrowserAction} from '../chat/contracts';
import type {RunAction, RunEntityRef, RunLocation} from '../run/contracts';
import type {ActionProminence, BrowserAction, EntityRef} from './contracts';

/**
 * Semantic prominence of an action, derived from effect reversibility
 * (WorkbenchInfrastructure §5.3). Irreversible effects are critical,
 * compensatable high, reversible medium, unknown low.
 */
export const prominenceOf = (risk: EffectReversibility): ActionProminence => {
    switch (risk) {
        case 'irreversible': return 'critical';
        case 'compensatable': return 'high';
        case 'reversible': return 'medium';
        case 'unknown': return 'low';
    }
};

/** Rank used to compare risk across actions; unknown < reversible < compensatable < irreversible. */
export const riskRank = (risk: EffectReversibility): number => {
    switch (risk) {
        case 'unknown': return 0;
        case 'reversible': return 1;
        case 'compensatable': return 2;
        case 'irreversible': return 3;
    }
};

/** Human-readable risk descriptor. */
export const riskLabel = (risk: EffectReversibility): string => {
    switch (risk) {
        case 'reversible': return 'reversible';
        case 'compensatable': return 'compensatable';
        case 'irreversible': return 'irreversible';
        case 'unknown': return 'unknown';
    }
};

/** Irreversible effects should gate on an explicit approval (spec §9.1). */
export const requiresApproval = (risk: EffectReversibility): boolean => risk === 'irreversible';

/** Compact human-readable rendering: `open [下载中心] "value"`. */
export const describeAction = (action: BrowserAction): string => {
    const entity = action.entity ? ` [${action.entity.label}]` : '';
    const value = action.value !== undefined ? ` "${action.value}"` : '';
    return `${action.verb}${entity}${value}`;
};

/** Convert the presentation action to the Chat `BrowserAction` contract (no Chat edits). */
export const toChatBrowserAction = (action: BrowserAction): ChatBrowserAction => ({
    presentationActionId: action.presentationActionId,
    verb: action.verb,
    ...(action.entity ? {entity: action.entity.label} : {}),
    ...(action.value !== undefined ? {valuePresentation: action.value} : {}),
    effectSemantics: action.risk,
    state: action.state === 'finished' ? 'finished' : 'started',
    ...(action.status ? {status: action.status} : {}),
    ...(action.source ? {
        sourceLocation: {
            source: action.source.program,
            ...(action.source.line !== undefined ? {line: action.source.line} : {}),
        },
    } : {}),
});

/** Convert the presentation entity to the Run `RunEntityRef` contract. */
export const toRunEntityRef = (entity: EntityRef): RunEntityRef => ({
    id: entity.entityId,
    ...(entity.kind !== 'unknown' ? {kind: entity.kind} : {}),
    label: entity.label,
});

/**
 * Convert the presentation action to the Run `RunAction` contract. The Run
 * contract requires a physical `RunLocation`; the caller supplies it from the
 * DSL execution frame.
 */
export const toRunAction = (action: BrowserAction, location: RunLocation): RunAction => ({
    id: action.presentationActionId,
    verb: action.verb,
    state: action.state === 'failed'
        ? 'failed'
        : action.state === 'finished'
            ? (action.status ?? 'succeeded')
            : 'started',
    risk: action.risk,
    ...(action.entity ? {entity: toRunEntityRef(action.entity)} : {}),
    location,
});