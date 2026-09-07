import type {EffectDeclaration} from '@rpa/script/effects';
import type {AnnotatorDraft} from '@rpa/shared/annotator';
import type {Rect} from '@rpa/snapshot/model';

export type LegacyEntityKind = 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv';
export type LegacyTarget = {
    kind?: LegacyEntityKind;
    nameContains?: string;
    idEquals?: string;
    nameEquals?: string;
    roleEquals?: string;
    placeholderEquals?: string;
    classContains?: string;
    textContains?: string;
    ariaContains?: string;
    relation?: 'pagination';
    v2TargetId?: string;
    v2Match?: Record<string, unknown>;
};
export type LegacyAnnotation = {
    id: string;
    type: 'field' | 'action' | 'pagination';
    name?: string;
    businessKey: string;
    target: LegacyTarget;
    expect?: 'unique' | 'one_or_more';
    origin: 'inferred' | 'confirmed' | 'manual';
    disposition: 'active' | 'ignored';
    effect?: EffectDeclaration;
};
export type LegacyColumnAction = {
    id: string;
    actionIntent: string;
    text?: string;
    target: LegacyTarget;
    origin: 'inferred' | 'confirmed' | 'manual';
    disposition: 'active' | 'ignored';
    effect?: EffectDeclaration;
};
export type LegacyColumn = {
    id: string;
    fieldKey: string;
    name?: string;
    kind?: 'text' | 'number' | 'date' | 'status' | 'action_column';
    actions: LegacyColumnAction[];
    origin: 'inferred' | 'confirmed' | 'manual';
    disposition: 'active' | 'ignored';
    v2TargetId?: string;
};
export type LegacyEntity = {
    id: string;
    source: 'region' | 'group' | 'node';
    kind: LegacyEntityKind;
    name: string;
    businessTag: string;
    entityKey?: string;
    target: LegacyTarget;
    expect?: 'unique' | 'one_or_more';
    annotations: LegacyAnnotation[];
    primaryKey?: {fieldKey: string; columns?: string[]};
    columns: LegacyColumn[];
    pagination?: {actionIntent: string; pageTarget: LegacyTarget; itemTarget?: LegacyTarget};
    origin: 'inferred' | 'confirmed' | 'manual';
};
export type LegacyCanvasDraft = {
    version: number;
    profileName: string;
    page: {kind: LegacyEntityKind; urlPattern?: string};
    entities: LegacyEntity[];
    preserved: unknown;
};

export type LegacyPickFingerprint = {
    point: {x: number; y: number};
    role?: string;
    text?: string;
    ariaLabel?: string;
    tagName: string;
    classTokens: string[];
    rect: Rect;
};

export type LegacyVisualTargetRef = {
    entityId: string;
    nodeId: string;
    kind?: LegacyEntityKind;
    role: 'entity' | 'field' | 'action' | 'column' | 'pagination';
    fieldKey?: string;
    actionIntent?: string;
    canvasAnnotationId?: string;
    bbox?: Rect;
    matchedNodeBoxes?: Rect[];
};

export type LegacyCompileResult = {
    draft: AnnotatorDraft;
    ruleIdByCanvasId: Map<string, string>;
};

export const entityVisualId = (entityId: string): string => `entity:${entityId}`;
export const paginationVisualId = (entityId: string): string => `${entityId}_pgpage`;
