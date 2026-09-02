import type {
    DslAfterEffectEvent,
    DslBeforeEffectEvent,
    DslDebugPort,
    DslEffectDescriptor,
} from '../../../automation/dsl/debug/contracts';
import type {AgentRunActivityEvent} from '../types';

const PHYSICAL_VERBS: Readonly<Record<string, string>> = {
    'browser.goto': 'open',
    'browser.go_back': 'go back',
    'browser.reload': 'refresh',
    'browser.create_tab': 'open tab',
    'browser.switch_tab': 'switch tab',
    'browser.close_tab': 'close tab',
    'browser.click': 'click',
    'browser.fill': 'fill',
    'browser.type': 'type',
    'browser.select_option': 'select',
    'browser.hover': 'hover',
    'browser.scroll': 'scroll',
    'browser.press_key': 'press key',
    'browser.drag_and_drop': 'move',
    'browser.mouse': 'interact with page',
    'browser.entity': 'interact with entity',
    'browser.upload': 'upload',
    'browser.check': 'check',
    'browser.uncheck': 'uncheck',
};

const words = (value: string): string => value
    .replace(/[_-]+/gu, ' ')
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .trim();

const safeVerb = (effect: DslEffectDescriptor): string => {
    const semantic = effect.semantics.source;
    if (semantic && (semantic.memberKind === 'action' || semantic.memberKind === 'rowAction')) {
        const meaning = words(semantic.member);
        if (meaning) {return meaning;}
    }
    return PHYSICAL_VERBS[effect.stepName] ?? 'update';
};

const semanticEntity = (effect: DslEffectDescriptor): string | undefined => {
    const semantic = effect.semantics.source;
    if (!semantic) {return undefined;}
    return semantic.entityLabel?.trim() || words(semantic.entityKey) || undefined;
};

const entityBinding = (effect: DslEffectDescriptor) => {
    const semantic = effect.semantics.source;
    const logical = effect.logicalTarget?.query;
    const label = semanticEntity(effect);
    if (!semantic || logical?.op !== 'entity.target' || !label) {return undefined;}
    return {
        label,
        profileName: semantic.profileName,
        entityKey: semantic.entityKey,
        businessTag: logical.businessTag,
    } as const;
};

export type BrowserEffectPresentation = Readonly<{
    verb: string;
    entity?: string;
    entityBinding?: Readonly<{
        label: string;
        profileName: string;
        entityKey: string;
        businessTag: string;
    }>;
}>;

/** Shared semantic projection for Agent Chat and formal Run. It deliberately
 * excludes raw effect args/selectors/node ids. */
export const projectBrowserEffectPresentation = (effect: DslEffectDescriptor): BrowserEffectPresentation => {
    const entity = semanticEntity(effect);
    const binding = entityBinding(effect);
    return {
        verb: safeVerb(effect),
        ...(entity === undefined ? {} : {entity}),
        ...(binding === undefined ? {} : {entityBinding: binding}),
    };
};

const sourceLocation = (event: DslBeforeEffectEvent | DslAfterEffectEvent) => ({
    source: event.location.programId,
    ...(event.location.source?.line === undefined ? {} : {line: event.location.source.line}),
});

const actionFrom = (
    event: DslBeforeEffectEvent | DslAfterEffectEvent,
    state: 'started' | 'finished',
    status?: 'succeeded' | 'failed',
): Extract<AgentRunActivityEvent, {kind: 'browser_action'}> => {
    const presentation = projectBrowserEffectPresentation(event.effect);
    return {
        kind: 'browser_action',
        action: {
            presentationActionId: event.effect.stepId,
            verb: presentation.verb,
            ...(presentation.entity === undefined ? {} : {entity: presentation.entity}),
            ...(presentation.entityBinding === undefined ? {} : {entityBinding: presentation.entityBinding}),
            effectSemantics: event.effect.semantics.reversibility,
            state,
            ...(status === undefined ? {} : {status}),
            sourceLocation: sourceLocation(event),
        },
    };
};

/**
 * Read-only DSL observer that emits only sanitized semantic browser actions.
 * Raw args/selectors/node ids never cross this boundary.
 */
export const createAgentBrowserActionObserver = (
    emit: ((event: AgentRunActivityEvent) => void) | undefined,
): DslDebugPort => ({
    beforeStatement: () => undefined,
    beforeEffect: (event) => {
        try {emit?.(actionFrom(event, 'started'));} catch { /* UI activity cannot affect execution */ }
        return undefined;
    },
    afterEffect: (event) => {
        try {emit?.(actionFrom(event, 'finished', event.outcome.status));} catch { /* UI activity cannot affect execution */ }
    },
});
