import type {CanonicalLocator} from '@rpa/snapshot/locator';
import {resolveSemanticRole, type ObservationNodeId} from '@rpa/snapshot/model';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {StepResolve} from '@rpa/script/steps';
import {normalizeStepResolve} from '@rpa/script/steps';

export const RESOLVED_HIDDEN_INPUT_TO_WRAPPER_WARNING = 'RESOLVED_HIDDEN_INPUT_TO_WRAPPER';

const TOGGLE_INPUT_TYPES = new Set(['checkbox', 'radio']);
const TOGGLE_INPUT_ROLES = new Set(['checkbox', 'radio', 'switch']);
const NON_WRAPPER_CONTAINER_TAGS = new Set([
    'html', 'body', 'form', 'fieldset', 'main', 'section', 'article',
    'nav', 'header', 'footer', 'aside', 'table', 'thead', 'tbody', 'tfoot',
    'tr', 'td', 'th', 'ul', 'ol', 'dl', 'dialog',
]);
const PREFERRED_WRAPPER_TAGS = new Set(['label', 'button']);
const PREFERRED_WRAPPER_ROLES = new Set(['switch', 'checkbox', 'radio', 'button']);
const OTHER_INTERACTIVE_TAGS = new Set(['input', 'button', 'select', 'textarea', 'a']);
const MAX_WRAPPER_ANCESTOR_DEPTH = 3;

export type PageSessionResolveCandidate = {
    nodeId: ObservationNodeId;
    selector?: string;
    role?: string;
    name?: string;
    text?: string;
    confidence: number;
    reason: string[];
};

export const hasVisibleObservationBox = (
    entry: PageSnapshotSessionEntry,
    nodeId: ObservationNodeId,
): boolean => {
    const observation = entry.capture.control.observation;
    if (!Object.hasOwn(observation.activity, nodeId)) {return false;}
    const activity = observation.activity[nodeId];
    if (!activity.rendered || activity.hiddenByStyle || activity.inert || !activity.subtreeActive) {
        return false;
    }
    if (!activity.selfHasBox) {return false;}
    const geometryItems = Object.hasOwn(observation.geometry, nodeId) ? observation.geometry[nodeId] : [];
    if (geometryItems.length === 0) {return true;}
    const geometry = geometryItems.find((item) => item.space === 'top-css-viewport') ?? geometryItems[0];
    return geometry.rect.width > 0 && geometry.rect.height > 0;
};

const isVisibleActiveWrapper = (
    entry: PageSnapshotSessionEntry,
    nodeId: ObservationNodeId,
): boolean => {
    const observation = entry.capture.control.observation;
    if (!Object.hasOwn(observation.activity, nodeId)) {return false;}
    return observation.activity[nodeId].ariaExposed !== false && hasVisibleObservationBox(entry, nodeId);
};

const isToggleInputNode = (
    entry: PageSnapshotSessionEntry,
    nodeId: ObservationNodeId,
): boolean => {
    const observation = entry.capture.control.observation;
    if (!Object.hasOwn(observation.nodes, nodeId) || !Object.hasOwn(observation.activity, nodeId)) {
        return false;
    }
    const node = observation.nodes[nodeId];
    if (normalizeLower(node.tag) !== 'input') {return false;}
    const activity = observation.activity[nodeId];
    if (activity.inert) {return false;}
    const attrs = Object.hasOwn(observation.attributes, nodeId) ? observation.attributes[nodeId] : {};
    const runtime = observation.runtimeState[nodeId];
    const inputType = normalizeLower(attrs.type || runtime?.type);
    const role = normalizeLower(resolveSemanticRole(observation, nodeId).value);
    return TOGGLE_INPUT_TYPES.has(inputType) || TOGGLE_INPUT_ROLES.has(role);
};

const isHiddenToggleInput = (
    entry: PageSnapshotSessionEntry,
    nodeId: ObservationNodeId,
): boolean => isToggleInputNode(entry, nodeId) && !hasVisibleObservationBox(entry, nodeId);

const resolveControlTriggerWrapper = (
    entry: PageSnapshotSessionEntry,
    inputNodeId: ObservationNodeId,
): ObservationNodeId | undefined => {
    const snapshot = entry.capture.control;
    const observation = snapshot.observation;
    const inputNode = observation.nodes[inputNodeId];
    const owningControlIds = Object.hasOwn(snapshot.controls.byNodeId, inputNodeId)
        ? snapshot.controls.byNodeId[inputNodeId]
        : [];
    for (const controlId of owningControlIds) {
        if (!Object.hasOwn(snapshot.controls.controls, controlId)) {continue;}
        const control = snapshot.controls.controls[controlId];
        if (control.kind === 'radio_group' || control.kind === 'checkbox_group') {continue;}
        const triggerId = control.triggerNodeId;
        if (!triggerId || triggerId === inputNodeId || !Object.hasOwn(observation.nodes, triggerId)) {continue;}
        const candidateNode = observation.nodes[triggerId];
        if (candidateNode.scopeId !== inputNode.scopeId) {continue;}
        if (NON_WRAPPER_CONTAINER_TAGS.has(normalizeLower(candidateNode.tag))) {continue;}
        if (isVisibleActiveWrapper(entry, triggerId)) {return triggerId;}
    }
    return undefined;
};

const hasOtherInteractiveDescendants = (
    observation: PageSnapshotSessionEntry['capture']['control']['observation'],
    rootId: ObservationNodeId,
    allowedInputNodeId: ObservationNodeId,
): boolean => {
    const stack = [...(Object.hasOwn(observation.children, rootId) ? observation.children[rootId] : [])];
    while (stack.length > 0) {
        const current = stack.pop();
        if (!current || current === allowedInputNodeId) {continue;}
        const tag = Object.hasOwn(observation.nodes, current) ? normalizeLower(observation.nodes[current].tag) : '';
        if (OTHER_INTERACTIVE_TAGS.has(tag)) {return true;}
        if (Object.hasOwn(observation.children, current)) {
            stack.push(...observation.children[current]);
        }
    }
    return false;
};

export const resolveVisibleHiddenInputWrapper = (
    entry: PageSnapshotSessionEntry,
    inputNodeId: ObservationNodeId,
): ObservationNodeId | undefined => {
    if (!isToggleInputNode(entry, inputNodeId)) {return undefined;}
    const triggerWrapper = resolveControlTriggerWrapper(entry, inputNodeId);
    if (triggerWrapper) {return triggerWrapper;}
    if (!isHiddenToggleInput(entry, inputNodeId)) {return undefined;}
    const snapshot = entry.capture.control;
    const observation = snapshot.observation;
    const inputNode = observation.nodes[inputNodeId];

    const owningControlIds = Object.hasOwn(snapshot.controls.byNodeId, inputNodeId)
        ? snapshot.controls.byNodeId[inputNodeId]
        : [];
    for (const controlId of owningControlIds) {
        if (!Object.hasOwn(snapshot.controls.controls, controlId)) {continue;}
        const control = snapshot.controls.controls[controlId];
        if (control.kind === 'radio_group' || control.kind === 'checkbox_group') {continue;}
        for (const candidateId of [control.triggerNodeId, control.controlNodeId, control.rootNodeId]) {
            if (!candidateId || candidateId === inputNodeId || !Object.hasOwn(observation.nodes, candidateId)) {continue;}
            const candidateNode = observation.nodes[candidateId];
            if (candidateNode.scopeId !== inputNode.scopeId) {continue;}
            if (NON_WRAPPER_CONTAINER_TAGS.has(normalizeLower(candidateNode.tag))) {continue;}
            if (isVisibleActiveWrapper(entry, candidateId)) {return candidateId;}
        }
    }

    let immediateParentFallback: ObservationNodeId | undefined;
    let current = observation.parents[inputNodeId];
    for (let depth = 1; depth <= MAX_WRAPPER_ANCESTOR_DEPTH && current; depth += 1) {
        if (!Object.hasOwn(observation.nodes, current)) {break;}
        const currentNode = observation.nodes[current];
        if (currentNode.scopeId !== inputNode.scopeId) {break;}
        const tag = normalizeLower(currentNode.tag);
        if (NON_WRAPPER_CONTAINER_TAGS.has(tag)) {break;}
        if (isVisibleActiveWrapper(entry, current)) {
            const role = normalizeLower(resolveSemanticRole(observation, current).value);
            if (PREFERRED_WRAPPER_TAGS.has(tag) || PREFERRED_WRAPPER_ROLES.has(role)) {
                return current;
            }
            if (depth === 1 && !hasOtherInteractiveDescendants(observation, current, inputNodeId)) {
                immediateParentFallback = current;
            }
        }
        current = observation.parents[current];
    }
    if (immediateParentFallback) {return immediateParentFallback;}

    const inputAttrs = Object.hasOwn(observation.attributes, inputNodeId) ? observation.attributes[inputNodeId] : {};
    const inputId = normalizeText(inputAttrs.id);
    if (inputId) {
        const associatedLabel = Object.keys(observation.nodes).find((candidateId) => {
            const candidateNode = observation.nodes[candidateId];
            if (candidateNode.scopeId !== inputNode.scopeId) {return false;}
            if (normalizeLower(candidateNode.tag) !== 'label') {return false;}
            const candidateAttrs = Object.hasOwn(observation.attributes, candidateId)
                ? observation.attributes[candidateId]
                : {};
            return candidateAttrs.for === inputId && isVisibleActiveWrapper(entry, candidateId);
        });
        if (associatedLabel) {return associatedLabel;}
    }

    return undefined;
};

export const buildPageSessionResolve = (input: {
    entry: PageSnapshotSessionEntry;
    candidate: PageSessionResolveCandidate;
    rawSelector?: string;
    warnings?: string[];
}): StepResolve => {
    const {entry, candidate} = input;
    const wrapperNodeId = resolveVisibleHiddenInputWrapper(entry, candidate.nodeId);
    const effectiveNodeId = wrapperNodeId ?? candidate.nodeId;
    const snapshot = entry.capture.control;
    const observation = snapshot.observation;
    const attrs = observation.attributes[effectiveNodeId] ?? {};
    const node = observation.nodes[effectiveNodeId];
    const effectiveRole = wrapperNodeId
        ? normalizeText(resolveSemanticRole(observation, effectiveNodeId).value)
        : candidate.role;
    const effectiveName = wrapperNodeId
        ? normalizeText(observation.accessibility[effectiveNodeId]?.name)
            ?? normalizeText(attrs['aria-label'])
            ?? normalizeText(attrs.title)
            ?? candidate.name
        : candidate.name;
    const locator = resolvedLocator(snapshot.locators.byNodeId[effectiveNodeId], snapshot.locators.locators);
    const directSelector = locator?.scopePath.length === 0 ? locator.selector : undefined;
    const geometryItems = new Map(Object.entries(observation.geometry)).get(effectiveNodeId) ?? [];
    const geometry = geometryItems.find((item) => item.space === 'top-css-viewport') ?? geometryItems.at(0);
    const warnings = wrapperNodeId && !(input.warnings ?? []).includes(RESOLVED_HIDDEN_INPUT_TO_WRAPPER_WARNING)
        ? [...(input.warnings ?? []), RESOLVED_HIDDEN_INPUT_TO_WRAPPER_WARNING]
        : [...(input.warnings ?? [])];
    const effectiveRawSelector = wrapperNodeId ? undefined : input.rawSelector;
    const locatorCandidates: NonNullable<NonNullable<NonNullable<StepResolve['hint']>['raw']>['locatorCandidates']> = [
        ...(directSelector
            ? [{kind: 'css', selector: directSelector, note: 'capture_resolve canonical selector'}]
            : []),
        ...(attrs['data-testid']
            ? [{kind: 'testid', testId: attrs['data-testid'], note: 'capture_resolve data-testid'}]
            : []),
        ...(effectiveRole || effectiveName
            ? [{kind: 'role', role: effectiveRole, name: effectiveName, exact: true, note: 'capture_resolve role'}]
            : []),
        ...(candidate.text
            ? [{kind: 'text', text: candidate.text, exact: true, note: 'capture_resolve text'}]
            : []),
    ];

    return normalizeStepResolve({
        hint: {
            target: {
                nodeId: effectiveNodeId,
                role: effectiveRole,
                tag: node.tag,
                name: effectiveName,
                text: candidate.text,
                attrs: Object.keys(attrs).length > 0 ? {...attrs} : undefined,
                bbox: geometry ? {...geometry.rect} : undefined,
            },
            locator: {
                direct: directSelector
                    ? {kind: 'css', query: directSelector}
                    : undefined,
                scope: {
                    id: node.scopeId,
                    kind: observation.scopes.scopes[node.scopeId].kind,
                },
            },
            raw: {
                selector: effectiveRawSelector || directSelector,
                locatorCandidates: locatorCandidates.length > 0 ? locatorCandidates : undefined,
                targetHint: normalizeText([effectiveRole, effectiveName, candidate.text].filter(Boolean).join(' > ')),
            },
            capture: {
                source: 'capture_resolve',
                confidence: candidate.confidence,
                reason: [...candidate.reason],
                warnings: [...warnings],
            },
        },
        policy: {
            preferDirect: Boolean(directSelector),
            requireVisible: true,
            allowFuzzy: candidate.confidence < 0.8,
            allowIndexDrift: false,
        },
    }) ?? {};
};

type ResolvedCanonicalLocator = CanonicalLocator & {status: 'resolved'; selector: string};

const resolvedLocator = (
    locatorIds: readonly string[] | undefined,
    locators: Readonly<Record<string, CanonicalLocator>>,
): ResolvedCanonicalLocator | undefined => (locatorIds ?? [])
    .map((locatorId) => locators[locatorId])
    .find((locator): locator is ResolvedCanonicalLocator =>
        locator.status === 'resolved' && typeof locator.selector === 'string' && locator.selector.length > 0);

const normalizeText = (value: string | undefined): string | undefined => {
    const normalized = value?.replace(/\s+/g, ' ').trim();
    return normalized || undefined;
};

const normalizeLower = (value: string | undefined): string => normalizeText(value)?.toLowerCase() ?? '';
