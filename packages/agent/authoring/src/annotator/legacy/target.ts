import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {AnnotatorProjection, AnnotatorTarget} from '@rpa/shared/annotator';
import type {ObservationNodeId, PageObservation, Rect} from '@rpa/snapshot/model';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {LegacyEntityKind, LegacyTarget} from './contracts';

const persistentNodeIdForTarget = (
    entry: PageSnapshotSessionEntry,
    target: AnnotatorTarget,
): ObservationNodeId | undefined => {
    if (target.kind === 'field' && target.componentId && target.memberId) {
        const form = entry.capture.form.forms.forms[target.componentId];
        const field = form?.fields.find((candidate) => candidate.id === target.memberId);
        const control = field?.controlIds
            .map((controlId) => entry.capture.control.controls.controls[controlId])
            .find(Boolean);
        return control?.controlNodeId ?? control?.rootNodeId ?? field?.anchorNodeId;
    }
    if (target.kind === 'action' && target.domain === 'form' && target.componentId && target.memberId) {
        return entry.capture.form.forms.forms[target.componentId]?.actions
            .find((candidate) => candidate.id === target.memberId)?.nodeId;
    }
    return target.nodeIds[0];
};

export const refreshPersistentTarget = (
    entry: PageSnapshotSessionEntry,
    projection: AnnotatorProjection,
    target: LegacyTarget,
    kind?: LegacyEntityKind,
): LegacyTarget => {
    if (!target.v2TargetId) {return target;}
    const canonical = projection.targets.find((candidate) => candidate.id === target.v2TargetId);
    const nodeId = canonical ? persistentNodeIdForTarget(entry, canonical) : undefined;
    if (!nodeId) {return target;}
    return {
        ...persistentTarget(entry, nodeId, kind ?? target.kind, target.v2TargetId),
        ...(target.relation ? {relation: target.relation} : {}),
    };
};

export const findProjectionTarget = (
    entry: PageSnapshotSessionEntry,
    projection: AnnotatorProjection,
    target: LegacyTarget,
    preferredKind?: AnnotatorTarget['kind'],
    domain?: LegacyEntityKind,
): AnnotatorTarget | undefined => {
    if (target.v2TargetId) {
        const direct = projection.targets.find((candidate) => candidate.id === target.v2TargetId);
        if (direct) {return direct;}
    }
    const matchingNodes = new Set(matchTargetNodes(entry.capture.control.observation, target));
    return projection.targets.find((candidate) =>
        (!preferredKind || candidate.kind === preferredKind)
        && (!domain || candidate.domain === domain)
        && candidate.nodeIds.some((nodeId) => matchingNodes.has(nodeId)));
};

export const persistentTarget = (
    entry: PageSnapshotSessionEntry,
    nodeId: ObservationNodeId,
    kind?: LegacyEntityKind,
    v2TargetId?: string,
): LegacyTarget => {
    const observation = entry.capture.control.observation;
    const attributes = observation.attributes[nodeId] ?? {};
    const role = nodeRole(observation, nodeId);
    const label = nodeLabel(observation, nodeId);
    const classToken = stableClassToken(attributes.class);
    return {
        ...(kind ? {kind} : {}),
        ...(attributes.id ? {idEquals: attributes.id} : {}),
        ...(!attributes.id && attributes.name ? {nameEquals: attributes.name} : {}),
        ...(!attributes.id && !attributes.name && attributes['aria-label'] ? {ariaContains: attributes['aria-label']} : {}),
        ...(!attributes.id && !attributes.name && !attributes['aria-label'] && attributes.placeholder
            ? {...(role ? {roleEquals: role} : {}), placeholderEquals: attributes.placeholder} : {}),
        ...(!attributes.id && !attributes.name && !attributes['aria-label'] && !attributes.placeholder && role && label
            ? {roleEquals: role, textContains: label.slice(0, 80)} : {}),
        ...(!attributes.id && !attributes.name && !attributes['aria-label'] && !attributes.placeholder && !(role && label) && classToken
            ? {classContains: classToken} : {}),
        ...(!attributes.id && !attributes.name && !attributes['aria-label'] && !attributes.placeholder && !(role && label) && !classToken && role
            ? {roleEquals: role} : {}),
        ...(!attributes.id && !attributes.name && !attributes['aria-label'] && !attributes.placeholder && !(role && label) && !classToken && !role && label
            ? {textContains: label.slice(0, 80)} : {}),
        ...(v2TargetId ? {v2TargetId} : {}),
    };
};

export const repeatedControlTarget = (
    entry: PageSnapshotSessionEntry,
    exemplarNodeId: ObservationNodeId,
    label: string,
    v2TargetId?: string,
): LegacyTarget => {
    const role = nodeRole(entry.capture.control.observation, exemplarNodeId);
    if (label) {
        return {
            ...(role ? {roleEquals: role} : {}),
            textContains: label.slice(0, 80),
            ...(v2TargetId ? {v2TargetId} : {}),
        };
    }
    return persistentTarget(entry, exemplarNodeId, undefined, v2TargetId);
};

export const legacyTargetFromRule = (
    value: unknown,
    kind?: LegacyEntityKind,
): LegacyTarget => {
    const record = isRecord(value) ? value : {};
    return {
        ...(kind ? {kind} : {}),
        ...(typeof record.nameContains === 'string' ? {nameContains: record.nameContains} : {}),
        ...(typeof record.idEquals === 'string' ? {idEquals: record.idEquals} : {}),
        ...(typeof record.nameEquals === 'string' ? {nameEquals: record.nameEquals} : {}),
        ...(typeof record.roleEquals === 'string' ? {roleEquals: record.roleEquals} : {}),
        ...(typeof record.placeholderEquals === 'string' ? {placeholderEquals: record.placeholderEquals} : {}),
        ...(typeof record.classContains === 'string' ? {classContains: record.classContains} : {}),
        ...(typeof record.textContains === 'string' ? {textContains: record.textContains} : {}),
        ...(typeof record.ariaContains === 'string' ? {ariaContains: record.ariaContains} : {}),
        ...(record.relation === 'pagination' ? {relation: 'pagination'} : {}),
    };
};

export const cleanTarget = (target: LegacyTarget, kind?: LegacyEntityKind): Record<string, unknown> => {
    if (target.v2Match && isRecord(target.v2Match)) {
        return structuredClone(target.v2Match);
    }
    const match: Record<string, unknown> = {};
    const effectiveKind = kind ?? target.kind;
    if (effectiveKind) {match.kind = effectiveKind;}
    for (const key of [
        'nameContains', 'idEquals', 'nameEquals', 'roleEquals', 'placeholderEquals',
        'classContains', 'textContains', 'ariaContains', 'relation',
    ] as const) {
        const value = target[key];
        if (typeof value === 'string' && value) {match[key] = value;}
    }
    if (Object.keys(match).length === 0) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotation target has no persistent conditions');
    }
    return match;
};

export const matchTargetNodes = (observation: PageObservation, target: LegacyTarget): ObservationNodeId[] =>
    Object.keys(observation.nodes).filter((nodeId) => {
        const attrs = observation.attributes[nodeId] ?? {};
        const label = nodeLabel(observation, nodeId) ?? '';
        const role = nodeRole(observation, nodeId) ?? '';
        if (target.idEquals && attrs.id !== target.idEquals) {return false;}
        if (target.nameEquals && attrs.name !== target.nameEquals) {return false;}
        if (target.roleEquals && role !== target.roleEquals) {return false;}
        if (target.placeholderEquals && attrs.placeholder !== target.placeholderEquals) {return false;}
        if (target.classContains && !attrs.class?.split(/\s+/u).includes(target.classContains)) {return false;}
        if (target.textContains && !label.includes(target.textContains)) {return false;}
        if (target.nameContains && !label.includes(target.nameContains)) {return false;}
        if (target.ariaContains && !(attrs['aria-label'] ?? '').includes(target.ariaContains)) {return false;}
        return hasTarget(target);
    });

export const hasTarget = (target: LegacyTarget): boolean => Boolean(
    target.kind || target.nameContains || target.idEquals || target.nameEquals || target.roleEquals
    || target.placeholderEquals || target.classContains || target.textContains || target.ariaContains || target.relation,
);

export const nodeLabel = (observation: PageObservation, nodeId: ObservationNodeId): string | undefined => {
    const value = observation.accessibility[nodeId]?.name
        ?? observation.text[nodeId]
        ?? observation.attributes[nodeId]?.['aria-label']
        ?? observation.attributes[nodeId]?.title
        ?? observation.attributes[nodeId]?.placeholder;
    return value?.replace(/\s+/gu, ' ').trim() || undefined;
};

export const nodeRole = (observation: PageObservation, nodeId: ObservationNodeId): string | undefined =>
    observation.accessibility[nodeId]?.role
    ?? observation.runtimeState[nodeId]?.role
    ?? observation.attributes[nodeId]?.role;

export const geometry = (entry: PageSnapshotSessionEntry, nodeId: ObservationNodeId): Rect[] => {
    const records = entry.capture.control.observation.geometry[nodeId] ?? [];
    const top = records.filter((record) => record.space === 'top-css-viewport');
    return (top.length > 0 ? top : records).map((record) => ({...record.rect}));
};

export const unionRects = (rects: readonly Rect[]): Rect | undefined => {
    if (rects.length === 0) {return undefined;}
    const left = Math.min(...rects.map((rect) => rect.x));
    const top = Math.min(...rects.map((rect) => rect.y));
    const right = Math.max(...rects.map((rect) => rect.x + rect.width));
    const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
    return {x: left, y: top, width: right - left, height: bottom - top};
};

export const rectArea = (rect: Rect | undefined): number => rect ? rect.width * rect.height : Number.MAX_SAFE_INTEGER;

export const isDescendant = (
    nodeId: ObservationNodeId,
    ancestorId: ObservationNodeId,
    parents: Readonly<Record<ObservationNodeId, ObservationNodeId | undefined>>,
): boolean => {
    let current: ObservationNodeId | undefined = nodeId;
    const visited = new Set<ObservationNodeId>();
    while (current && !visited.has(current)) {
        if (current === ancestorId) {return true;}
        visited.add(current);
        current = parents[current];
    }
    return false;
};



export const findDescendantByLabel = (
    observation: PageObservation,
    scopeNodeId: ObservationNodeId | undefined,
    pattern: RegExp,
): ObservationNodeId | undefined => {
    if (!scopeNodeId) {return undefined;}
    return Object.keys(observation.nodes)
        .filter((nodeId) => isDescendant(nodeId, scopeNodeId, observation.parents))
        .sort((left, right) => (observation.documentOrder[left] ?? 0) - (observation.documentOrder[right] ?? 0))
        .find((nodeId) => pattern.test(nodeLabel(observation, nodeId) ?? ''));
};

export const sharedBusinessScopeNodeId = (
    entry: PageSnapshotSessionEntry,
    tableRootNodeId: ObservationNodeId,
): ObservationNodeId | undefined => {
    const observation = entry.capture.control.observation;
    const formRoots = Object.values(entry.capture.form.forms.forms)
        .map((form) => form.location.structuralRootNodeId);
    if (formRoots.length === 0) {return undefined;}
    let current = observation.parents[tableRootNodeId];
    const visited = new Set<ObservationNodeId>();
    while (current && !visited.has(current)) {
        visited.add(current);
        const tag = observation.nodes[current]?.tag.toLowerCase();
        if (tag === 'main' || tag === 'body' || tag === 'html') {return undefined;}
        if (formRoots.some((formRoot) => isDescendant(formRoot, current!, observation.parents))) {
            return current;
        }
        current = observation.parents[current];
    }
    return undefined;
};

export const businessScopeAncestor = (
    observation: PageObservation,
    nodeId: ObservationNodeId,
): ObservationNodeId | undefined => {
    let current = observation.parents[nodeId];
    let best: ObservationNodeId | undefined;
    const visited = new Set<ObservationNodeId>();
    while (current && !visited.has(current)) {
        visited.add(current);
        const attributes = observation.attributes[current] ?? {};
        if (attributes['aria-label']?.trim()) {best = current;}
        const tag = observation.nodes[current]?.tag.toLowerCase();
        if (tag === 'main' || tag === 'body' || tag === 'html') {break;}
        current = observation.parents[current];
    }
    return best;
};

const stableClassToken = (value: string | undefined): string | undefined => value
    ?.split(/\s+/u)
    .find((token) => token.length >= 3 && /[a-z]/iu.test(token) && !/[0-9a-f]{8,}/iu.test(token));

const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);
