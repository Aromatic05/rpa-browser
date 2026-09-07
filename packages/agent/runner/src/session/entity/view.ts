import {resolveSemanticRole, type ObservationNodeId} from '@rpa/snapshot/model';
import type {SemanticBusinessBinding} from '@rpa/script/binding';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {PageSessionEntityRecord, PageSessionEntityView, RuntimeEntityKind} from './contracts';
import {descendants, readNodeName} from './node';

export const buildPageSessionEntityView = (
    entry: PageSnapshotSessionEntry,
): PageSessionEntityView => {
    const bindings = activeBindings(entry);
    const entities: PageSessionEntityRecord[] = [];
    const suppressedEntityIds = new Set(bindings
        .map((binding) => readString(binding.annotation.suppressesEntityId))
        .filter((entityId): entityId is string => Boolean(entityId)));

    for (const form of Object.values(entry.capture.form.forms.forms)) {
        const nodeId = form.location.structuralRootNodeId;
        entities.push(componentEntity(entry, {
            id: `form:${form.id}`,
            nodeId,
            componentId: form.id,
            kind: 'form',
            bindings: compactBindings(
                preferredComponentBinding(bindings, form.id, 'form'),
                preferredNodeDecorationBinding(bindings, nodeId),
            ),
            memberBindings: formMemberBindings(bindings, form),
        }));
    }
    for (const table of Object.values(entry.capture.table.tables.tables)) {
        const nodeId = table.location.structuralRootNodeId;
        const componentBindings = compactBindings(
            preferredComponentBinding(bindings, table.id, 'table'),
            preferredNodeDecorationBinding(bindings, nodeId),
        );
        entities.push(componentEntity(entry, {
            id: `table:${table.id}`,
            nodeId,
            componentId: table.id,
            kind: 'table',
            bindings: componentBindings,
            memberBindings: tableMemberBindings(bindings, componentBindings),
        }));
    }
    for (const generic of structuralGenericEntities(entry)) {
        const componentBindings = compactBindings(
            preferredGenericBinding(bindings, generic.nodeId, generic.kind),
            preferredNodeDecorationBinding(bindings, generic.nodeId),
        );
        entities.push(componentEntity(entry, {
            id: `node:${generic.kind}:${generic.nodeId}`,
            nodeId: generic.nodeId,
            kind: generic.kind,
            bindings: componentBindings,
            memberBindings: genericMemberBindings(entry, bindings, generic.nodeId, componentBindings),
            itemNodeIds: generic.itemNodeIds,
            keySlot: generic.keySlot,
        }));
    }

    const representedBindingIds = new Set(entities.flatMap((entity) => entity.bindingIds ?? []));
    for (const binding of bindings) {
        if (representedBindingIds.has(binding.id)) {continue;}
        const entityKind = readEntityKind(binding.annotation.entityKind ?? binding.annotation.kind);
        const nodeId = binding.target.nodeIds[0];
        if (!entityKind || !nodeId) {continue;}
        const componentBindings = compactBindings(binding, preferredNodeDecorationBinding(bindings, nodeId));
        entities.push(componentEntity(entry, {
            id: `binding:${binding.id}`,
            nodeId,
            kind: entityKind,
            bindings: componentBindings,
            memberBindings: entityKind === 'form' || entityKind === 'table'
                ? undefined
                : genericMemberBindings(entry, bindings, nodeId, componentBindings),
        }));
    }

    const visibleEntities = entities.filter((entity) => !suppressedEntityIds.has(entity.id));
    visibleEntities.sort((left, right) => compareEntityOrder(entry, left, right));
    const byNodeId: Record<ObservationNodeId, PageSessionEntityRecord[]> = {};
    for (const entity of visibleEntities) {
        byNodeId[entity.nodeId] = [...(byNodeId[entity.nodeId] ?? []), entity];
    }
    return {entities: visibleEntities, byNodeId};
};

export const filterPageSessionEntities = (
    entities: readonly PageSessionEntityRecord[],
    filter: {
        kind?: RuntimeEntityKind | readonly RuntimeEntityKind[];
        businessTag?: string | readonly string[];
        query?: string;
    },
): PageSessionEntityRecord[] => {
    const kinds = normalizeFilterValues(filter.kind);
    const businessTags = normalizeFilterValues(filter.businessTag);
    const queryTokens = normalizeSearchTokens(filter.query);
    return entities.filter((entity) => {
        if (kinds.length > 0 && !kinds.includes(entity.kind)) {return false;}
        if (businessTags.length > 0 && (!entity.businessTag || !businessTags.includes(entity.businessTag))) {
            return false;
        }
        if (queryTokens.length > 0) {
            const haystackTokens = new Set(normalizeSearchTokens([
                entity.id,
                entity.kind,
                entity.name,
                entity.businessTag,
            ].filter(Boolean).join(' ')));
            if (!queryTokens.every((token) => haystackTokens.has(token))) {return false;}
        }
        return true;
    });
};

const componentEntity = (
    entry: PageSnapshotSessionEntry,
    input: {
        id: string;
        nodeId: ObservationNodeId;
        componentId?: string;
        kind: RuntimeEntityKind;
        bindings?: SemanticBusinessBinding[];
        memberBindings?: SemanticBusinessBinding[];
        itemNodeIds?: ObservationNodeId[];
        keySlot?: number;
    },
): PageSessionEntityRecord => {
    const bindings = [...(input.bindings ?? [])]
        .sort((left, right) => bindingPriority(left) - bindingPriority(right) || left.id.localeCompare(right.id));
    const annotation = bindings.reduce<Record<string, unknown>>(
        (merged, binding) => ({...merged, ...binding.annotation}),
        {},
    );
    if (input.kind === 'form') {enrichFormAnnotation(annotation, input.memberBindings ?? []);}
    else if (input.kind === 'table') {enrichTableAnnotation(annotation, input.memberBindings ?? []);}
    else {enrichGenericAnnotation(annotation, input.memberBindings ?? []);}
    const preferred = bindings.at(-1);
    return {
        id: input.id,
        nodeId: input.nodeId,
        componentId: input.componentId,
        kind: input.kind,
        name: readString(annotation.displayName)
            ?? readString(annotation.businessName)
            ?? readString(annotation.name)
            ?? readNodeName(entry, input.nodeId),
        businessTag: readString(annotation.businessTag),
        source: preferred?.origin ?? 'structural',
        bindingId: preferred?.id,
        bindingIds: [...bindings, ...(input.memberBindings ?? [])].map((binding) => binding.id),
        itemNodeIds: input.itemNodeIds ? [...input.itemNodeIds] : undefined,
        keySlot: input.keySlot,
        annotation: Object.keys(annotation).length > 0 ? annotation : undefined,
    };
};





type StructuralGenericEntity = {
    nodeId: ObservationNodeId;
    kind: Exclude<RuntimeEntityKind, 'form' | 'table'>;
    itemNodeIds?: ObservationNodeId[];
    keySlot?: number;
};

const structuralGenericEntities = (entry: PageSnapshotSessionEntry): StructuralGenericEntity[] => {
    const observation = entry.capture.control.observation;
    return Object.keys(observation.nodes)
        .filter((nodeId) => isActiveObservationNode(entry, nodeId))
        .sort((left, right) => observation.documentOrder[left] - observation.documentOrder[right])
        .flatMap((nodeId) => {
            const kind = explicitGenericKind(entry, nodeId);
            if (!kind) {return [];}
            const itemNodeIds = genericItemNodeIds(entry, nodeId, kind);
            return [{
                nodeId,
                kind,
                itemNodeIds: itemNodeIds.length > 0 ? itemNodeIds : undefined,
                keySlot: kind === 'list' || kind === 'kv' ? 0 : undefined,
            }];
        });
};

const explicitGenericKind = (
    entry: PageSnapshotSessionEntry,
    nodeId: ObservationNodeId,
): StructuralGenericEntity['kind'] | undefined => {
    const observation = entry.capture.control.observation;
    const role = normalizeLower(resolveSemanticRole(observation, nodeId).value);
    const tag = normalizeLower(observation.nodes[nodeId].tag);
    if (role === 'dialog' || role === 'alertdialog' || tag === 'dialog') {return 'dialog';}
    if (role === 'toolbar') {return 'toolbar';}
    if (role === 'list' || role === 'listbox' || role === 'menu' || role === 'tree' || tag === 'ul' || tag === 'ol') {
        return 'list';
    }
    if (role === 'region' || role === 'main' || role === 'complementary' || tag === 'main') {return 'panel';}
    if (tag === 'dl') {return 'kv';}
    return undefined;
};

const genericItemNodeIds = (
    entry: PageSnapshotSessionEntry,
    rootNodeId: ObservationNodeId,
    kind: StructuralGenericEntity['kind'],
): ObservationNodeId[] => {
    const observation = entry.capture.control.observation;
    if (kind === 'kv') {
        return observation.children[rootNodeId].filter((nodeId) =>
            normalizeLower(observation.nodes[nodeId].tag) === 'dt');
    }
    if (kind !== 'list') {return [];}
    const candidateItems = descendants(entry, rootNodeId).filter((nodeId) => {
        const role = normalizeLower(resolveSemanticRole(observation, nodeId).value);
        const tag = normalizeLower(observation.nodes[nodeId].tag);
        return role === 'listitem' || role === 'option' || role === 'menuitem' || role === 'treeitem' || tag === 'li';
    });
    const candidateSet = new Set(candidateItems);
    return candidateItems.filter((nodeId) => {
        let parentId = observation.parents[nodeId];
        while (parentId && parentId !== rootNodeId) {
            if (candidateSet.has(parentId)) {return false;}
            parentId = observation.parents[parentId];
        }
        return parentId === rootNodeId;
    });
};

const isActiveObservationNode = (entry: PageSnapshotSessionEntry, nodeId: ObservationNodeId): boolean => {
    const activity = entry.capture.control.observation.activity[nodeId];
    return activity.rendered && activity.subtreeActive && !activity.hiddenByStyle && !activity.inert
        && activity.ariaExposed !== false;
};



const genericMemberBindings = (
    entry: PageSnapshotSessionEntry,
    bindings: readonly SemanticBusinessBinding[],
    rootNodeId: ObservationNodeId,
    componentBindings: readonly SemanticBusinessBinding[],
): SemanticBusinessBinding[] => {
    const profiles = new Set(componentBindings.map((binding) => binding.profileName));
    if (profiles.size === 0) {return [];}
    const memberNodes = new Set(descendants(entry, rootNodeId));
    return bindings.filter((binding) =>
        profiles.has(binding.profileName)
        && !componentBindings.some((component) => component.id === binding.id)
        && binding.target.nodeIds.some((nodeId) => memberNodes.has(nodeId)));
};

const enrichGenericAnnotation = (
    annotation: Record<string, unknown>,
    bindings: readonly SemanticBusinessBinding[],
): void => {
    const fields = bindings.flatMap((binding) => {
        const fieldKey = readString(binding.annotation.fieldKey);
        const nodeId = binding.target.nodeIds[0];
        if (!fieldKey || !nodeId) {return [];}
        return [{
            fieldKey,
            name: readString(binding.annotation.fieldName) ?? readString(binding.annotation.name),
            kind: readString(binding.annotation.controlKind) ?? readString(binding.annotation.kind),
            controlNodeId: nodeId,
        }];
    });
    const actions = bindings.flatMap((binding) => {
        const actionIntent = readString(binding.annotation.actionIntent);
        const nodeId = binding.target.nodeIds[0];
        if (!actionIntent || !nodeId) {return [];}
        return [{
            actionIntent,
            text: readString(binding.annotation.actionText) ?? readString(binding.annotation.text),
            nodeId,
        }];
    });
    if (fields.length > 0) {annotation.entityFields = fields;}
    if (actions.length > 0) {annotation.entityActions = actions;}
};

const tableMemberBindings = (
    bindings: readonly SemanticBusinessBinding[],
    componentBindings: readonly SemanticBusinessBinding[],
): SemanticBusinessBinding[] => {
    const profileNames = new Set(componentBindings.map((binding) => binding.profileName));
    const componentIds = new Set(componentBindings.flatMap((binding) => binding.target.componentIds));
    const componentsByProfile = new Map<string, Set<string>>();
    for (const binding of bindings) {
        if (binding.domain !== 'table' || binding.targetKind !== 'table-component') {continue;}
        const owned = componentsByProfile.get(binding.profileName) ?? new Set<string>();
        binding.target.componentIds.forEach((componentId) => owned.add(componentId));
        componentsByProfile.set(binding.profileName, owned);
    }
    return bindings.filter((binding) => {
        if (binding.domain !== 'table' || !profileNames.has(binding.profileName)) {return false;}
        if (binding.target.componentIds.length === 1) {
            return componentIds.has(binding.target.componentIds[0]);
        }
        if (binding.target.componentIds.length > 1) {
            return false;
        }
        const profileComponents = componentsByProfile.get(binding.profileName);
        return profileComponents?.size === 1 && [...profileComponents].some((componentId) => componentIds.has(componentId));
    });
};

const enrichTableAnnotation = (
    annotation: Record<string, unknown>,
    bindings: readonly SemanticBusinessBinding[],
): void => {
    const filterFields = bindings.flatMap((binding) => {
        if (binding.annotation.fieldRole !== 'filter') {return [];}
        const fieldKey = readString(binding.annotation.fieldKey);
        const nodeId = binding.target.nodeIds[0];
        if (!fieldKey || !nodeId) {return [];}
        return [{
            fieldKey,
            name: readString(binding.annotation.fieldName) ?? readString(binding.annotation.name),
            kind: readString(binding.annotation.controlKind) ?? readString(binding.annotation.kind),
            controlNodeId: nodeId,
        }];
    });
    const moduleActions = bindings.flatMap((binding) => {
        if (binding.annotation.actionRole !== 'module') {return [];}
        const actionIntent = readString(binding.annotation.actionIntent);
        const nodeId = binding.target.nodeIds[0];
        if (!actionIntent || !nodeId) {return [];}
        return [{
            actionIntent,
            text: readString(binding.annotation.actionText) ?? readString(binding.annotation.text),
            nodeId,
        }];
    });
    const rowActions = bindings.flatMap((binding) => {
        if (binding.annotation.actionRole !== 'row') {return [];}
        const actionIntent = readString(binding.annotation.actionIntent);
        if (!actionIntent || binding.target.nodeIds.length === 0) {return [];}
        return [{
            actionIntent,
            text: readString(binding.annotation.actionText) ?? readString(binding.annotation.text),
            nodeIds: [...binding.target.nodeIds],
            columnFieldKey: readString(binding.annotation.columnFieldKey),
        }];
    });
    if (filterFields.length > 0) {annotation.filterFields = filterFields;}
    if (moduleActions.length > 0) {annotation.moduleActions = moduleActions;}
    if (rowActions.length > 0) {annotation.rowActions = rowActions;}

    const next = bindings.find((binding) => binding.annotation.paginationRole === 'next'
        && binding.target.nodeIds.length === 1);
    const disabled = bindings.find((binding) => binding.annotation.paginationRole === 'next-disabled'
        && binding.target.nodeIds.length === 1);
    if (!next) {return;}
    const currentPagination = isRecord(annotation.pagination) ? annotation.pagination : {};
    const currentNext = isRecord(currentPagination.nextAction) ? currentPagination.nextAction : {};
    annotation.pagination = {
        ...currentPagination,
        nextAction: {
            ...currentNext,
            actionIntent: readString(next.annotation.actionIntent) ?? readString(currentNext.actionIntent) ?? 'next_page',
            nodeId: next.target.nodeIds[0],
            ...(disabled ? {disabledNodeId: disabled.target.nodeIds[0]} : {}),
        },
    };
};

const formMemberBindings = (
    bindings: readonly SemanticBusinessBinding[],
    form: PageSnapshotSessionEntry['capture']['form']['forms']['forms'][string],
): SemanticBusinessBinding[] => {
    const fieldIds = new Set(form.fields.map((field) => field.id));
    const actionIds = new Set(form.actions.map((action) => action.id));
    return bindings.filter((binding) =>
        binding.domain === 'form'
        && (binding.target.fieldIds.some((fieldId) => fieldIds.has(fieldId))
            || binding.target.actionIds.some((actionId) => actionIds.has(actionId))));
};

const enrichFormAnnotation = (
    annotation: Record<string, unknown>,
    bindings: readonly SemanticBusinessBinding[],
): void => {
    const formFields = bindings.flatMap((binding) => {
        const fieldKey = readString(binding.annotation.fieldKey);
        const nodeId = binding.target.nodeIds[0];
        if (!fieldKey || !nodeId) {return [];}
        return [{
            fieldKey,
            name: readString(binding.annotation.fieldName) ?? readString(binding.annotation.name),
            kind: readString(binding.annotation.controlKind) ?? readString(binding.annotation.kind),
            controlNodeId: nodeId,
        }];
    });
    const formActions = bindings.flatMap((binding) => {
        const actionIntent = readString(binding.annotation.actionIntent);
        const nodeId = binding.target.nodeIds[0];
        if (!actionIntent || !nodeId) {return [];}
        return [{
            actionIntent,
            text: readString(binding.annotation.actionText) ?? readString(binding.annotation.text),
            nodeId,
        }];
    });
    if (formFields.length > 0) {annotation.formFields = formFields;}
    if (formActions.length > 0) {annotation.formActions = formActions;}
};

const activeBindings = (entry: PageSnapshotSessionEntry): SemanticBusinessBinding[] =>
    Object.values(entry.semanticBindingsByProfile)
        .flatMap((bindings) => Object.values(bindings.byId))
        .filter((binding) => binding.status === 'active' && binding.disposition === 'active');

const preferredComponentBinding = (
    bindings: readonly SemanticBusinessBinding[],
    componentId: string,
    domain: 'form' | 'table',
): SemanticBusinessBinding | undefined => bindings
    .filter((binding) => binding.domain === domain
        && binding.targetKind === `${domain}-component`
        && binding.target.componentIds.includes(componentId))
    .sort((left, right) => bindingPriority(right) - bindingPriority(left) || left.id.localeCompare(right.id))[0];



const preferredGenericBinding = (
    bindings: readonly SemanticBusinessBinding[],
    nodeId: ObservationNodeId,
    kind: Exclude<RuntimeEntityKind, 'form' | 'table'>,
): SemanticBusinessBinding | undefined => bindings
    .filter((binding) => binding.target.nodeIds.includes(nodeId)
        && readEntityKind(binding.annotation.entityKind ?? binding.annotation.kind) === kind)
    .sort((left, right) => bindingPriority(right) - bindingPriority(left) || left.id.localeCompare(right.id))[0];

const preferredNodeDecorationBinding = (
    bindings: readonly SemanticBusinessBinding[],
    nodeId: ObservationNodeId,
): SemanticBusinessBinding | undefined => bindings
    .filter((binding) => binding.target.nodeIds.includes(nodeId)
        && (readString(binding.annotation.displayName) || readString(binding.annotation.name))
        && !readEntityKind(binding.annotation.entityKind ?? binding.annotation.kind)
        && !readString(binding.annotation.suppressesEntityId))
    .sort((left, right) => bindingPriority(right) - bindingPriority(left) || left.id.localeCompare(right.id))[0];

const compactBindings = (
    ...bindings: Array<SemanticBusinessBinding | undefined>
): SemanticBusinessBinding[] => bindings.filter((binding): binding is SemanticBusinessBinding => Boolean(binding));

const bindingPriority = (binding: SemanticBusinessBinding): number => {
    if (binding.origin === 'manual') {return 3;}
    if (binding.origin === 'confirmed') {return 2;}
    return 1;
};

const compareEntityOrder = (
    entry: PageSnapshotSessionEntry,
    left: PageSessionEntityRecord,
    right: PageSessionEntityRecord,
): number => (entry.capture.control.observation.documentOrder[left.nodeId] ?? Number.MAX_SAFE_INTEGER)
    - (entry.capture.control.observation.documentOrder[right.nodeId] ?? Number.MAX_SAFE_INTEGER)
    || left.id.localeCompare(right.id);

const readEntityKind = (value: unknown): RuntimeEntityKind | undefined =>
    typeof value === 'string' && ['form', 'table', 'dialog', 'list', 'panel', 'toolbar', 'kv'].includes(value)
        ? value as RuntimeEntityKind
        : undefined;

const normalizeFilterValues = (value: string | readonly string[] | undefined): string[] => {
    if (typeof value === 'string') {return [value];}
    return value ? Array.from(value) : [];
};
const arrayRecords = (value: unknown): Array<Record<string, unknown>> =>
    Array.isArray(value) ? value.filter(isRecord) : [];
const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const readString = (value: unknown): string | undefined => typeof value === 'string' ? normalizeText(value) : undefined;
const normalizeText = (value: string | undefined): string | undefined => {
    const normalized = value?.replace(/\s+/g, ' ').trim();
    return normalized || undefined;
};
const normalizeLower = (value: string | undefined): string => normalizeText(value)?.toLowerCase() ?? '';
const normalizeSearchTokens = (value: string | undefined): string[] =>
    normalizeLower(value).split(/[^\p{L}\p{N}]+/gu).filter(Boolean);
