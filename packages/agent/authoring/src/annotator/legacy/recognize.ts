import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {AnnotatorProjection, AnnotatorTarget} from '@rpa/shared/annotator';
import type {ObservationNodeId, Rect} from '@rpa/snapshot/model';
import type {PageSessionSelection, PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {
    LegacyCanvasDraft,
    LegacyColumn,
    LegacyColumnAction,
    LegacyEntity,
    LegacyEntityKind,
    LegacyPickFingerprint,
} from './contracts';
import {fieldKey, inferActionIntent, isOperationColumnName, normalizeActionLabel, slug} from './naming';
import {
    businessScopeAncestor,
    cleanTarget,
    findDescendantByLabel,
    geometry,
    isDescendant,
    nodeLabel,
    nodeRole,
    persistentTarget,
    rectArea,
    repeatedControlTarget,
    sharedBusinessScopeNodeId,
    unionRects,
} from './target';

export const recognizeCanvas = (
    entry: PageSnapshotSessionEntry,
    projection: AnnotatorProjection,
    source: LegacyCanvasDraft,
    selection: PageSessionSelection,
): LegacyCanvasDraft => {
    const sourceEntity = source.entities[0];
    if (!sourceEntity) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'legacy canvas requires one entity');}
    const component = selectComponent(entry, sourceEntity.kind, selection);
    if (!component) {
        throw new ActionError(ERROR_CODES.ERR_NOT_FOUND, `no ${sourceEntity.kind} component found for selection`);
    }
    const rootTarget = projection.targets.find((target) => target.kind === 'structural-root'
        && target.componentId === component.id);
    if (!rootTarget) {throw new ActionError(ERROR_CODES.ERR_NOT_FOUND, 'canonical component root is unavailable');}
    const canonicalRootTarget = persistentTarget(
        entry,
        rootTarget.nodeIds[0],
        sourceEntity.kind,
        rootTarget.id,
    );
    const entity: LegacyEntity = {
        ...structuredClone(sourceEntity),
        target: {
            ...structuredClone(sourceEntity.target),
            v2TargetId: rootTarget.id,
            v2Match: cleanTarget(canonicalRootTarget, sourceEntity.kind),
        },
        annotations: [],
        columns: [],
        pagination: undefined,
    };
    if (component.domain === 'form') {
        addFormMembers(entry, projection, entry.capture.form.forms.forms[component.id], entity);
    } else if (component.domain === 'table') {
        const table = entry.capture.table.tables.tables[component.id];
        const operationColumnIds = new Set(table.columns
            .filter((column) => isOperationColumnName(column.name))
            .map((column) => column.id));
        entity.columns = table.columns.map((column, index) => {
            const target = projection.targets.find((candidate) => candidate.kind === 'column'
                && candidate.componentId === table.id && candidate.memberId === column.id);
            const actionSlots = operationColumnIds.has(column.id)
                ? table.controlSlots.filter((slot) => slot.columnId === column.id)
                : [];
            const seenActionIntents = new Set<string>();
            const actions = actionSlots.flatMap((slot, slotIndex): LegacyColumnAction[] => {
                const exemplarNodeId = slot.exemplarNodeIds.find((nodeId) => Boolean(
                    nodeLabel(entry.capture.control.observation, nodeId),
                ));
                if (!exemplarNodeId) {return [];}
                const name = normalizeActionLabel(
                    slot.label ?? nodeLabel(entry.capture.control.observation, exemplarNodeId) ?? '',
                );
                const actionIntent = inferActionIntent(name);
                if (!name || !actionIntent || seenActionIntents.has(actionIntent)) {return [];}
                seenActionIntents.add(actionIntent);
                const actionTarget = projection.targets.find((candidate) =>
                    candidate.kind === 'action'
                    && candidate.componentId === table.id
                    && candidate.memberId === slot.id
                    && candidate.nodeIds.includes(exemplarNodeId));
                return [{
                    id: `auto_${entity.id}_column_${String(index)}_action_${String(slotIndex)}`,
                    actionIntent,
                    text: name,
                    target: repeatedControlTarget(entry, exemplarNodeId, name, actionTarget?.id),
                    origin: 'inferred',
                    disposition: 'active',
                }];
            });
            return {
                id: `auto_${entity.id}_column_${String(index)}`,
                fieldKey: slug(column.name) || `column_${String(index)}`,
                name: column.name,
                kind: operationColumnIds.has(column.id) ? 'action_column' : 'text',
                actions,
                origin: 'inferred',
                disposition: 'active',
                v2TargetId: target?.id,
            } satisfies LegacyColumn;
        });
        const primaryKey = table.suggestions.find((suggestion) => suggestion.kind === 'primary-key-candidate');
        if (primaryKey) {
            const selected = table.columns.find((column) => column.id === primaryKey.value);
            if (selected) {
                entity.primaryKey = {fieldKey: slug(selected.name) || selected.id, columns: [selected.name]};
            }
        }
        const businessScopeNodeId = sharedBusinessScopeNodeId(
            entry,
            table.location.structuralRootNodeId,
        ) ?? table.location.selectionScopeNodeId ?? businessScopeAncestor(
            entry.capture.control.observation,
            table.location.structuralRootNodeId,
        );
        const nextPageNodeId = findDescendantByLabel(
            entry.capture.control.observation,
            businessScopeNodeId,
            /下一页|next(?:\s*page)?/iu,
        );
        const paginationNodeId = businessScopeNodeId
            ? findDescendantByLabel(entry.capture.control.observation, businessScopeNodeId, /分页|pagination/iu)
            : undefined;
        if (nextPageNodeId) {
            entity.pagination = {
                actionIntent: 'nextPage',
                pageTarget: persistentTarget(entry, nextPageNodeId),
                ...(paginationNodeId ? {itemTarget: persistentTarget(entry, paginationNodeId)} : {}),
            };
        }
        addEnclosedFormMembers(entry, projection, businessScopeNodeId, entity);
    }
    return {
        ...structuredClone(source),
        page: {...source.page, kind: entity.kind},
        entities: [entity],
    };
};

const addFormMembers = (
    entry: PageSnapshotSessionEntry,
    projection: AnnotatorProjection,
    form: PageSnapshotSessionEntry['capture']['form']['forms']['forms'][string],
    entity: LegacyEntity,
): void => {
    const observation = entry.capture.control.observation;
    let fieldIndex = entity.annotations.filter((annotation) => annotation.type === 'field').length;
    for (const field of form.fields) {
        const target = projection.targets.find((candidate) => candidate.kind === 'field'
            && candidate.componentId === form.id && candidate.memberId === field.id);
        const control = field.controlIds
            .map((id) => entry.capture.control.controls.controls[id])
            .find(Boolean);
        const nodeId = control?.controlNodeId ?? control?.rootNodeId ?? field.anchorNodeId;
        const name = target?.label ?? nodeLabel(observation, nodeId) ?? `字段 ${String(fieldIndex + 1)}`;
        entity.annotations.push({
            id: `auto_${entity.id}_field_${String(fieldIndex)}`,
            type: 'field',
            name,
            businessKey: fieldKey(observation, nodeId, name, fieldIndex),
            target: persistentTarget(entry, nodeId, undefined, target?.id),
            expect: 'unique',
            origin: 'inferred',
            disposition: 'active',
        });
        fieldIndex += 1;
    }

    let actionIndex = entity.annotations.filter((annotation) => annotation.type === 'action').length;
    for (const action of form.actions) {
        const target = projection.targets.find((candidate) => candidate.kind === 'action'
            && candidate.componentId === form.id && candidate.memberId === action.id);
        const rawName = target?.label ?? nodeLabel(observation, action.nodeId) ?? `操作 ${String(actionIndex + 1)}`;
        const name = normalizeActionLabel(rawName);
        entity.annotations.push({
            id: `auto_${entity.id}_action_${String(actionIndex)}`,
            type: 'action',
            name,
            businessKey: inferActionIntent(name) ?? `action_${String(actionIndex)}`,
            target: persistentTarget(entry, action.nodeId, undefined, target?.id),
            expect: 'unique',
            origin: 'inferred',
            disposition: 'active',
        });
        actionIndex += 1;
    }
};

const addEnclosedFormMembers = (
    entry: PageSnapshotSessionEntry,
    projection: AnnotatorProjection,
    scopeNodeId: ObservationNodeId | undefined,
    entity: LegacyEntity,
): void => {
    if (!scopeNodeId) {return;}
    const parents = entry.capture.control.observation.parents;
    for (const form of Object.values(entry.capture.form.forms.forms)) {
        if (!isDescendant(form.location.structuralRootNodeId, scopeNodeId, parents)) {continue;}
        addFormMembers(entry, projection, form, entity);
    }
};

const selectComponent = (
    entry: PageSnapshotSessionEntry,
    kind: LegacyEntityKind,
    selection: PageSessionSelection,
): {id: string; domain: 'form' | 'table'} | undefined => {
    const selectedNodeId = selection.status === 'resolved' ? selection.nodeId : undefined;
    const observation = entry.capture.control.observation;
    if (kind === 'form') {
        const forms = Object.values(entry.capture.form.forms.forms);
        const form = selectedNodeId
            ? forms.find((candidate) => isDescendant(selectedNodeId, candidate.location.selectionScopeNodeId
                ?? candidate.location.structuralRootNodeId, observation.parents))
            : forms[0];
        return form ? {id: form.id, domain: 'form'} : undefined;
    }
    if (kind === 'table') {
        const tables = Object.values(entry.capture.table.tables.tables);
        const table = selectedNodeId
            ? tables.find((candidate) => isDescendant(selectedNodeId, candidate.location.selectionScopeNodeId
                ?? candidate.location.structuralRootNodeId, observation.parents))
            : tables[0];
        return table ? {id: table.id, domain: 'table'} : undefined;
    }
    return undefined;
};

export const pickCandidates = (
    entry: PageSnapshotSessionEntry,
    projection: AnnotatorProjection,
    nodeId: ObservationNodeId,
    purpose: 'entity' | 'annotation',
    fingerprint: LegacyPickFingerprint,
): Array<Record<string, unknown>> => {
    const observation = entry.capture.control.observation;
    const relevant = projection.targets.filter((target) => {
        if (target.kind === 'semantic-binding') {return false;}
        return target.nodeIds.some((targetNodeId) => targetNodeId === nodeId
            || isDescendant(nodeId, targetNodeId, observation.parents));
    });
    const candidateById = new Map<string, Record<string, unknown>>();
    for (const target of relevant) {
        const primaryNodeId = target.nodeIds.find((candidate) => observation.nodes[candidate]) ?? target.nodeIds[0];
        if (!primaryNodeId) {continue;}
        const level = targetLevel(target);
        if (purpose === 'entity' && level !== 'region' && level !== 'group') {continue;}
        const kind = target.domain === 'form' || target.domain === 'table' ? target.domain : undefined;
        const bbox = unionRects(target.geometry);
        const text = target.label ?? nodeLabel(observation, primaryNodeId)
            ?? (target.domain === 'table' ? '业务表格' : target.domain === 'form' ? '业务表单' : fingerprint.text);
        candidateById.set(target.id, {
            level,
            nodeId: primaryNodeId,
            ...(bbox ? {bbox} : {}),
            ...(kind ? {kind} : {}),
            ...(nodeRole(observation, primaryNodeId) ? {role: nodeRole(observation, primaryNodeId)} : {}),
            ...(text ? {text} : {}),
            ...(target.kind === 'field' ? {fieldKey: slug(text ?? '') || target.memberId} : {}),
            ...(target.kind === 'action' ? {actionIntent: inferActionIntent(text)} : {}),
            ...((target.kind === 'structural-root' || target.kind === 'selection-scope' || target.kind === 'host')
                && kind && target.componentId ? {
                    entityRef: {
                        entityId: target.componentId,
                        nodeId: primaryNodeId,
                        kind,
                        type: 'region',
                    },
                } : {}),
            score: candidateScore(target),
            matchCount: 1,
            matchedNodeIds: [...target.nodeIds],
            stabilityHint: 'stable',
            proposedTargets: [persistentTarget(entry, primaryNodeId, kind, target.id)],
            expect: 'unique',
        });
    }
    if (purpose === 'entity') {
        const component = selectComponent(entry, inferKindAtNode(entry, nodeId), {
            status: 'resolved',
            nodeId,
            anchor: {pageEpoch: entry.identity.pageEpoch, captureRevision: entry.identity.captureRevision, nodeId},
            evidence: [],
        });
        const root = component && projection.targets.find((target) => target.kind === 'structural-root'
            && target.componentId === component.id);
        const rootNodeId = root?.nodeIds[0];
        const scopeNodeId = rootNodeId ? businessScopeAncestor(observation, rootNodeId) : undefined;
        const scopeLabel = scopeNodeId ? nodeLabel(observation, scopeNodeId) : undefined;
        const scopeBoxes = scopeNodeId ? geometry(entry, scopeNodeId) : [];
        if (component && root && rootNodeId && scopeNodeId && scopeLabel && scopeBoxes.length > 0) {
            candidateById.set(`business-scope:${component.id}`, {
                level: 'region',
                nodeId: scopeNodeId,
                bbox: unionRects(scopeBoxes),
                kind: component.domain,
                text: scopeLabel,
                entityRef: {entityId: component.id, nodeId: rootNodeId, kind: component.domain, type: 'region'},
                score: 5,
                matchCount: 1,
                matchedNodeIds: [scopeNodeId],
                stabilityHint: 'stable',
                proposedTargets: [{
                    ...persistentTarget(entry, scopeNodeId, component.domain, root.id),
                    v2Match: cleanTarget(
                        persistentTarget(entry, rootNodeId, component.domain, root.id),
                        component.domain,
                    ),
                }],
                expect: 'unique',
            });
        }
    }
    if (![...candidateById.values()].some((candidate) => candidate.entityRef)) {
        const component = selectComponent(entry, inferKindAtNode(entry, nodeId), {
            status: 'resolved',
            nodeId,
            anchor: {pageEpoch: entry.identity.pageEpoch, captureRevision: entry.identity.captureRevision, nodeId},
            evidence: [],
        });
        const root = component && projection.targets.find((target) => target.kind === 'structural-root'
            && target.componentId === component.id);
        if (root) {
            const primaryNodeId = root.nodeIds[0];
            candidateById.set(root.id, {
                level: 'region',
                nodeId: primaryNodeId,
                bbox: unionRects(root.geometry),
                kind: component.domain,
                text: root.label ?? nodeLabel(observation, primaryNodeId)
                    ?? (component.domain === 'table' ? '业务表格' : '业务表单'),
                entityRef: {entityId: component.id, nodeId: primaryNodeId, kind: component.domain, type: 'region'},
                score: 1,
                matchCount: 1,
                matchedNodeIds: [...root.nodeIds],
                stabilityHint: 'stable',
                proposedTargets: [persistentTarget(entry, primaryNodeId, component.domain, root.id)],
                expect: 'unique',
            });
        }
    }
    const candidates = [...candidateById.values()].sort((left, right) => {
        const leftArea = rectArea(left.bbox as Rect | undefined);
        const rightArea = rectArea(right.bbox as Rect | undefined);
        return leftArea - rightArea || Number(right.score) - Number(left.score);
    });
    if (purpose !== 'entity') {return candidates;}
    return candidates.filter((candidate) => {
        if (!candidate.entityRef || (candidate.level !== 'region' && candidate.level !== 'group')) {
            return false;
        }
        const targets = candidate.proposedTargets;
        return Array.isArray(targets)
            && targets.some((target: unknown) => target !== null
                && typeof target === 'object'
                && Reflect.ownKeys(target).length > 0);
    });
};

const inferKindAtNode = (entry: PageSnapshotSessionEntry, nodeId: ObservationNodeId): LegacyEntityKind => {
    const parents = entry.capture.control.observation.parents;
    if (Object.values(entry.capture.table.tables.tables).some((table) =>
        isDescendant(nodeId, table.location.selectionScopeNodeId ?? table.location.structuralRootNodeId, parents))) {
        return 'table';
    }
    return 'form';
};

const targetLevel = (target: AnnotatorTarget): 'control' | 'field' | 'row' | 'group' | 'region' | 'unknown' => {
    if (target.kind === 'control' || target.kind === 'action') {return 'control';}
    if (target.kind === 'field' || target.kind === 'column') {return 'field';}
    if (target.kind === 'row') {return 'row';}
    if (target.kind === 'structural-root' || target.kind === 'selection-scope' || target.kind === 'host') {
        return 'region';
    }
    return 'unknown';
};

const candidateScore = (target: AnnotatorTarget): number => ({
    control: 100,
    action: 95,
    field: 90,
    column: 85,
    row: 70,
    'structural-root': 50,
    host: 40,
    'selection-scope': 30,
    'semantic-binding': 0,
})[target.kind];
