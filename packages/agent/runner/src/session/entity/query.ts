import type {ObservationNodeId} from '@rpa/snapshot/model';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {BusinessQueryName} from '@rpa/script/query';
import type {EntityOperationError, EntityOperationResult} from './contracts';
import {resolveBusinessEntity} from './lookup';

export const queryPageSessionBusinessEntity = (
    entry: PageSnapshotSessionEntry,
    businessTag: string,
    query: BusinessQueryName,
): EntityOperationResult<{
    kind: 'value' | 'nodeId';
    value?: unknown;
    nodeId?: ObservationNodeId;
    meta: Record<string, unknown>;
}> => {
    const resolved = resolveBusinessEntity(entry, businessTag);
    if (!resolved.ok) {return resolved;}
    const entity = resolved.data;
    const meta = {
        businessTag,
        entityId: entity.id,
        entityKind: entity.kind,
        componentId: entity.componentId,
    };

    if (query.startsWith('table.')) {
        if (entity.kind !== 'table' || !entity.componentId) {
            return badArgs(`Business entity ${businessTag} is not a table.`);
        }
        const table = new Map(Object.entries(entry.capture.table.tables.tables)).get(entity.componentId);
        if (!table) {return notFound(`Table component ${entity.componentId} is unavailable.`);}
        if (query === 'table.rowCount') {
            return {ok: true, data: {kind: 'value', value: table.body.visibleRows.length, meta}};
        }
        if (query === 'table.headers') {
            return {ok: true, data: {kind: 'value', value: table.columns.map((column) => column.name), meta}};
        }
        if (query === 'table.primaryKey') {
            return {ok: true, data: {kind: 'value', value: entity.annotation?.primaryKey, meta}};
        }
        if (query === 'table.columns') {
            return {
                ok: true,
                data: {
                    kind: 'value',
                    value: Array.isArray(entity.annotation?.columns)
                        ? cloneUnknown(entity.annotation.columns)
                        : table.columns.map((column) => ({id: column.id, index: column.index, name: column.name})),
                    meta,
                },
            };
        }
        if (query === 'table.currentRows') {
            return {ok: true, data: {kind: 'value', value: currentRows(entry, entity.componentId, entity.annotation), meta}};
        }
        const paginationNodeId = resolvedPaginationNode(entry, entity.componentId, entity.annotation);
        if (query === 'table.hasNextPage') {
            return {ok: true, data: {kind: 'value', value: Boolean(paginationNodeId), meta}};
        }
        if (!paginationNodeId) {return notFound(`Table ${businessTag} has no resolved next-page target.`);}
        return {ok: true, data: {kind: 'nodeId', nodeId: paginationNodeId, meta}};
    }

    if (entity.kind !== 'form' || !entity.componentId) {
        return badArgs(`Business entity ${businessTag} is not a form.`);
    }
    const form = new Map(Object.entries(entry.capture.form.forms.forms)).get(entity.componentId);
    if (!form) {return notFound(`Form component ${entity.componentId} is unavailable.`);}
    if (query === 'form.fields') {
        return {
            ok: true,
            data: {
                kind: 'value',
                value: Array.isArray(entity.annotation?.formFields)
                    ? cloneUnknown(entity.annotation.formFields)
                    : form.fields.map((field) => ({
                        id: field.id,
                        controlIds: [...field.controlIds],
                        required: field.required,
                    })),
                meta,
            },
        };
    }
    if (query === 'form.actions') {
        return {
            ok: true,
            data: {
                kind: 'value',
                value: Array.isArray(entity.annotation?.formActions)
                    ? cloneUnknown(entity.annotation.formActions)
                    : form.actions.map((action) => ({
                        id: action.id,
                        nodeId: action.nodeId,
                        structuralRole: action.structuralRole,
                    })),
                meta,
            },
        };
    }
    return badArgs(`Query ${query} is incompatible with form entity ${businessTag}.`);
};

const currentRows = (
    entry: PageSnapshotSessionEntry,
    tableId: string,
    annotation: Readonly<Record<string, unknown>> | undefined,
): Array<Record<string, unknown>> => {
    const table = new Map(Object.entries(entry.capture.table.tables.tables)).get(tableId);
    if (!table) {return [];}
    const cells = new Map(Object.entries(entry.capture.table.tables.cells));
    const columns = new Map(Object.entries(entry.capture.table.tables.columns));
    const columnMeta = arrayRecords(annotation?.columns);
    return table.body.visibleRows.map((row) => {
        const record: Record<string, unknown> = {rowId: row.id, nodeId: row.nodeId, key: row.key};
        for (const cellId of row.cellIds) {
            const cell = cells.get(cellId);
            if (!cell) {continue;}
            const column = columns.get(cell.columnId);
            const metadata = columnMeta.find((item) => item.name === column?.name);
            const key = readString(metadata?.fieldKey) ?? column?.name ?? cell.columnId;
            record[key] = cell.text;
        }
        return record;
    });
};

const resolvedPaginationNode = (
    entry: PageSnapshotSessionEntry,
    tableId: string,
    annotation: Readonly<Record<string, unknown>> | undefined,
): ObservationNodeId | undefined => {
    const pagination = new Map(Object.entries(entry.capture.table.tables.tables)).get(tableId)?.pagination;
    const structural = pagination?.status === 'resolved'
        ? pagination.nodeIds.find((nodeId) => isEnabledNode(entry, nodeId))
        : undefined;
    if (structural) {return structural;}
    const paginationAnnotation = isRecord(annotation?.pagination) ? annotation.pagination : undefined;
    const nextAction = paginationAnnotation && isRecord(paginationAnnotation.nextAction)
        ? paginationAnnotation.nextAction
        : undefined;
    const nodeId = readString(nextAction?.nodeId);
    const disabledNodeId = readString(nextAction?.disabledNodeId);
    if (!nodeId || !Object.hasOwn(entry.capture.control.observation.nodes, nodeId)) {return undefined;}
    if (disabledNodeId && !isEnabledNode(entry, disabledNodeId)) {return undefined;}
    return isEnabledNode(entry, nodeId) ? nodeId : undefined;
};

const isEnabledNode = (entry: PageSnapshotSessionEntry, nodeId: ObservationNodeId): boolean => {
    const attrs = entry.capture.control.observation.attributes[nodeId];
    const runtime = entry.capture.control.observation.runtimeState[nodeId];
    return attrs.disabled !== '' && attrs.disabled !== 'true'
        && attrs['aria-disabled'] !== 'true'
        && runtime?.disabled !== 'true';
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

const cloneUnknown = <T>(value: T): T => structuredClone(value);
const notFound = (message: string): {ok: false; error: EntityOperationError} => ({
    ok: false,
    error: {code: 'ERR_NOT_FOUND', message},
});
const badArgs = (message: string): {ok: false; error: EntityOperationError} => ({
    ok: false,
    error: {code: 'ERR_BAD_ARGS', message},
});
