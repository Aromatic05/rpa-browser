import type {SemanticActionIntent} from './contracts';

export type VerbConfidence = 'business' | 'physical' | 'neutral';

export type VerbResolution = Readonly<{
    verb: string;
    label?: string;
    confidence: VerbConfidence;
}>;

/**
 * Conservative safe mapping from raw browser tool names to human-readable
 * verbs. Only well-known, genuinely physical verbs live here; anything else
 * falls through to the neutral mutation label. The raw tool name itself is
 * never projected.
 */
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

/** Neutral mutation label used when the business meaning cannot be known. */
export const NEUTRAL_MUTATION_LABEL = 'update';

/**
 * Resolve the projected verb for an intent:
 * 1. Business meaning from Entity Rules / Program metadata (`businessVerb`)
 *    takes precedence.
 * 2. Conservative physical fallback: a known safe verb for `toolName`, else the
 *    runtime-decided human-readable `verb`.
 * 3. Neutral mutation label — never the raw tool name or a JSON blob.
 */
export const resolveVerb = (
    intent: Pick<SemanticActionIntent, 'businessVerb' | 'businessLabel' | 'verb' | 'toolName'>,
): VerbResolution => {
    if (intent.businessVerb) {
        return {
            verb: intent.businessVerb,
            ...(intent.businessLabel ? {label: intent.businessLabel} : {}),
            confidence: 'business',
        };
    }
    const physical = intent.toolName ? PHYSICAL_VERBS[intent.toolName] : undefined;
    const fallback = physical ?? intent.verb;
    if (fallback) {return {verb: fallback, confidence: 'physical'};}
    return {verb: NEUTRAL_MUTATION_LABEL, confidence: 'neutral'};
};