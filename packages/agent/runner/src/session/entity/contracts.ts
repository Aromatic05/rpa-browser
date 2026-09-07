import type {ObservationNodeId} from '@rpa/snapshot/model';

export type RuntimeEntityKind = 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv';

export type PageSessionEntityRecord = {
    id: string;
    nodeId: ObservationNodeId;
    componentId?: string;
    kind: RuntimeEntityKind;
    name?: string;
    businessTag?: string;
    source: 'structural' | 'inferred' | 'confirmed' | 'manual';
    bindingId?: string;
    bindingIds?: string[];
    itemNodeIds?: ObservationNodeId[];
    keySlot?: number;
    annotation?: Readonly<Record<string, unknown>>;
};

export type PageSessionEntityView = {
    entities: PageSessionEntityRecord[];
    byNodeId: Readonly<Record<ObservationNodeId, readonly PageSessionEntityRecord[]>>;
};

export type EntityOperationError = {
    code: 'ERR_NOT_FOUND' | 'ERR_AMBIGUOUS' | 'ERR_BAD_ARGS';
    message: string;
    details?: unknown;
};

export type EntityOperationResult<T> = {ok: true; data: T} | {ok: false; error: EntityOperationError};
