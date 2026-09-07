import type {ObservationNodeId} from '@rpa/snapshot/model';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {EntityOperationError, EntityOperationResult, PageSessionEntityRecord} from './contracts';
import {buildPageSessionEntityView} from './view';

export const resolvePageSessionBusinessEntityRoot = (
    entry: PageSnapshotSessionEntry,
    businessTag: string,
): EntityOperationResult<{nodeId: ObservationNodeId; meta: Record<string, unknown>}> => {
    const resolved = resolveBusinessEntity(entry, businessTag);
    if (!resolved.ok) {return resolved;}
    return {
        ok: true,
        data: {
            nodeId: resolved.data.nodeId,
            meta: {
                businessTag,
                entityId: resolved.data.id,
                entityKind: resolved.data.kind,
                componentId: resolved.data.componentId,
            },
        },
    };
};

export const resolveBusinessEntity = (
    entry: PageSnapshotSessionEntry,
    businessTag: string,
): EntityOperationResult<PageSessionEntityRecord> => {
    const normalized = normalizeText(businessTag);
    if (!normalized) {return badArgs('businessTag is required.');}
    const matches = buildPageSessionEntityView(entry).entities
        .filter((entity) => entity.businessTag === normalized);
    if (matches.length === 0) {return notFound(`Business entity ${normalized} was not found.`);}
    if (matches.length > 1) {
        return {
            ok: false,
            error: {
                code: 'ERR_AMBIGUOUS',
                message: `Business entity ${normalized} matched multiple components.`,
                details: {entityIds: matches.map((entity) => entity.id)},
            },
        };
    }
    return {ok: true, data: matches[0]};
};

const normalizeText = (value: string | undefined): string | undefined => {
    const normalized = value?.replace(/\s+/g, ' ').trim();
    return normalized || undefined;
};

const notFound = (message: string): {ok: false; error: EntityOperationError} => ({
    ok: false,
    error: {code: 'ERR_NOT_FOUND', message},
});
const badArgs = (message: string): {ok: false; error: EntityOperationError} => ({
    ok: false,
    error: {code: 'ERR_BAD_ARGS', message},
});
