import {resolveSemanticRole, type ObservationNodeId} from '@rpa/snapshot/model';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {BusinessTarget} from '@rpa/script/query';
import type {EntityOperationError, EntityOperationResult, PageSessionEntityRecord} from './contracts';
import {resolveBusinessEntity} from './lookup';
import {descendants, readNodeSearchText} from './node';

export const resolvePageSessionBusinessTarget = (
    entry: PageSnapshotSessionEntry,
    businessTag: string,
    target: BusinessTarget,
): EntityOperationResult<{
    kind: 'nodeId';
    nodeId: ObservationNodeId;
    meta: Record<string, unknown>;
}> => {
    const resolved = resolveBusinessEntity(entry, businessTag);
    if (!resolved.ok) {return resolved;}
    const entity = resolved.data;
    const meta = {
        businessTag,
        entityId: entity.id,
        entityKind: entity.kind,
        targetKind: target.kind,
    };

    if (target.kind === 'entity.field' || target.kind === 'entity.action') {
        const records = target.kind === 'entity.field'
            ? entity.annotation?.entityFields
            : entity.annotation?.entityActions;
        const key = target.kind === 'entity.field' ? 'fieldKey' : 'actionIntent';
        const expected = target.kind === 'entity.field' ? target.fieldKey : target.actionIntent;
        const nodeIds = arrayRecords(records)
            .filter((record) => record[key] === expected)
            .map((record) => readString(record.controlNodeId) ?? readString(record.nodeId))
            .filter((nodeId): nodeId is string => Boolean(nodeId));
        const targetMeta = target.kind === 'entity.field'
            ? {...meta, ...selectOptionControlMeta(entry, nodeIds)}
            : meta;
        return uniqueNodeTarget(nodeIds, targetMeta, `${target.kind} ${expected}`);
    }

    if (target.kind === 'form.field' || target.kind === 'form.action') {
        if (entity.kind !== 'form') {return badArgs(`Business entity ${businessTag} is not a form.`);}
        const records = target.kind === 'form.field'
            ? entity.annotation?.formFields
            : entity.annotation?.formActions;
        const key = target.kind === 'form.field' ? 'fieldKey' : 'actionIntent';
        const expected = target.kind === 'form.field' ? target.fieldKey : target.actionIntent;
        const matches = arrayRecords(records).filter((record) => record[key] === expected);
        const nodeIds = matches
            .map((record) => readString(record.controlNodeId) ?? readString(record.nodeId))
            .filter((nodeId): nodeId is string => Boolean(nodeId));
        const targetMeta = target.kind === 'form.field'
            ? {...meta, ...selectOptionControlMeta(entry, nodeIds)}
            : meta;
        return uniqueNodeTarget(nodeIds, targetMeta, `${target.kind} ${expected}`);
    }

    if (entity.kind !== 'table' || !entity.componentId) {
        return badArgs(`Business entity ${businessTag} is not a table.`);
    }
    if (target.kind === 'table.filter' || target.kind === 'table.module_action') {
        const records = target.kind === 'table.filter'
            ? entity.annotation?.filterFields
            : entity.annotation?.moduleActions;
        const key = target.kind === 'table.filter' ? 'fieldKey' : 'actionIntent';
        const expected = target.kind === 'table.filter' ? target.fieldKey : target.actionIntent;
        const nodeIds = arrayRecords(records)
            .filter((record) => record[key] === expected)
            .map((record) => readString(record.controlNodeId) ?? readString(record.nodeId))
            .filter((nodeId): nodeId is string => Boolean(nodeId));
        const targetMeta = target.kind === 'table.filter'
            ? {...meta, ...selectOptionControlMeta(entry, nodeIds)}
            : meta;
        return uniqueNodeTarget(nodeIds, targetMeta, `${target.kind} ${expected}`);
    }
    const row = resolveTableRow(entry, entity, target.primaryKey);
    if (!row.ok) {return row;}
    if (target.kind === 'table.row') {
        return {ok: true, data: {kind: 'nodeId', nodeId: row.data.nodeId, meta}};
    }

    const rowNodes = new Set([row.data.nodeId, ...descendants(entry, row.data.nodeId)]);
    const template = arrayRecords(entity.annotation?.rowActions)
        .find((action) => action.actionIntent === target.actionIntent);
    const templateNodeIds = Array.isArray(template?.nodeIds)
        ? template.nodeIds.map(readString).filter((nodeId): nodeId is string => Boolean(nodeId))
        : [];
    const candidates = templateNodeIds.filter((nodeId) => rowNodes.has(nodeId));
    if (candidates.length > 0) {
        return uniqueNodeTarget(candidates, meta, `table row action ${target.actionIntent}`);
    }
    if (template) {
        return notFound(
            `Action intent ${target.actionIntent} has no instance in the row selected by ${target.primaryKey.fieldKey}.`,
        );
    }
    if (arrayRecords(entity.annotation?.rowActions).length > 0) {
        return notFound(`Action intent ${target.actionIntent} is not declared for ${businessTag}.`);
    }
    const actionText = resolveActionText(entity.annotation, target.actionIntent);
    if (!actionText) {
        return notFound(`Action intent ${target.actionIntent} is not declared for ${businessTag}.`);
    }
    const legacyCandidates = [...rowNodes]
        .filter((nodeId) => {
            const role = resolveSemanticRole(entry.capture.control.observation, nodeId).value;
            return (role === 'button' || role === 'link')
                && normalizeLower(readNodeSearchText(entry, nodeId)).includes(normalizeLower(actionText));
        });
    return uniqueNodeTarget(legacyCandidates, meta, `table row action ${target.actionIntent}`);
};



const SELECT_OPTION_CONTROL_KINDS = new Set([
    'native_select',
    'radio_group',
    'checkbox_group',
    'custom_select',
]);

const selectOptionControlMeta = (
    entry: PageSnapshotSessionEntry,
    nodeIds: readonly ObservationNodeId[],
): Record<string, unknown> => {
    const controlKinds = new Set<string>();
    for (const nodeId of nodeIds) {
        for (const controlId of entry.capture.control.controls.byNodeId[nodeId] ?? []) {
            const control = entry.capture.control.controls.controls[controlId];
            if (control.capabilities.includes('select_option') && SELECT_OPTION_CONTROL_KINDS.has(control.kind)) {
                controlKinds.add(control.kind);
            }
        }
    }
    return controlKinds.size === 1 ? {controlKind: [...controlKinds][0]} : {};
};

const resolveTableRow = (
    entry: PageSnapshotSessionEntry,
    entity: PageSessionEntityRecord,
    primaryKey: {fieldKey: string; value: string},
): EntityOperationResult<{nodeId: ObservationNodeId}> => {
    if (!entity.componentId) {return badArgs(`Entity ${entity.id} has no table component.`);}
    const table = new Map(Object.entries(entry.capture.table.tables.tables)).get(entity.componentId);
    if (!table) {return notFound(`Table component ${entity.componentId} is unavailable.`);}
    const cells = new Map(Object.entries(entry.capture.table.tables.cells));
    const columnName = resolvePrimaryKeyColumnName(entity.annotation, primaryKey.fieldKey);
    if (!columnName) {
        return notFound(`Primary key field ${primaryKey.fieldKey} is not declared for ${entity.businessTag}.`);
    }
    const column = table.columns.find((candidate) => normalizeLower(candidate.name) === normalizeLower(columnName));
    if (!column) {return notFound(`Primary key column ${columnName} is unavailable.`);}
    const rows = table.body.visibleRows.filter((row) => row.cellIds.some((cellId) => {
        const cell = cells.get(cellId);
        return cell?.columnId === column.id && normalizeText(cell.text) === normalizeText(primaryKey.value);
    }));
    if (rows.length === 0) {return notFound(`Primary key value ${primaryKey.value} was not found.`);}
    if (rows.length > 1) {
        return {
            ok: false,
            error: {
                code: 'ERR_AMBIGUOUS',
                message: `Primary key value ${primaryKey.value} matched multiple rows.`,
                details: {rowIds: rows.map((row) => row.id)},
            },
        };
    }
    return {ok: true, data: {nodeId: rows[0].nodeId}};
};

const resolvePrimaryKeyColumnName = (
    annotation: Readonly<Record<string, unknown>> | undefined,
    fieldKey: string,
): string | undefined => {
    const metadata = arrayRecords(annotation?.columns)
        .find((column) => column.fieldKey === fieldKey);
    if (metadata) {return readString(metadata.name);}
    const primaryKey = isRecord(annotation?.primaryKey) ? annotation.primaryKey : undefined;
    if (primaryKey?.fieldKey !== fieldKey || !Array.isArray(primaryKey.columns)) {return undefined;}
    return primaryKey.columns.map(readString).find(Boolean);
};

const resolveActionText = (
    annotation: Readonly<Record<string, unknown>> | undefined,
    actionIntent: string,
): string | undefined => arrayRecords(annotation?.columns)
    .flatMap((column) => arrayRecords(column.actions))
    .find((action) => action.actionIntent === actionIntent)
    ?.text as string | undefined;

const uniqueNodeTarget = (
    nodeIds: readonly ObservationNodeId[],
    meta: Record<string, unknown>,
    description: string,
): EntityOperationResult<{kind: 'nodeId'; nodeId: ObservationNodeId; meta: Record<string, unknown>}> => {
    const unique = [...new Set(nodeIds)];
    if (unique.length === 0) {return notFound(`${description} was not found.`);}
    if (unique.length > 1) {
        return {
            ok: false,
            error: {
                code: 'ERR_AMBIGUOUS',
                message: `${description} matched multiple nodes.`,
                details: {nodeIds: unique},
            },
        };
    }
    return {ok: true, data: {kind: 'nodeId', nodeId: unique[0], meta}};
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

const notFound = (message: string): {ok: false; error: EntityOperationError} => ({
    ok: false,
    error: {code: 'ERR_NOT_FOUND', message},
});
const badArgs = (message: string): {ok: false; error: EntityOperationError} => ({
    ok: false,
    error: {code: 'ERR_BAD_ARGS', message},
});
