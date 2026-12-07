import type {AnnotationBox} from '../layout/annotation_boxes.js';
import {at, type AnnotatorLocale, type AnnotatorMessageKey} from '../i18n.js';
import {entityVisualId, paginationPageVisualId} from '../visual_ids.js';
import type {
    CanvasColumnDraft,
    CanvasEffectDraft,
    CanvasEffectReversibility,
    CanvasEntityDraft,
    CheckResultByAnnotation,
    PickCandidate,
    PickPurpose,
} from '../types.js';

export type AnnotatorProductStage = 'scope' | 'recognize' | 'review' | 'edit';

export type CanvasPresentation = {
    dimOutsideEntity: boolean;
    showEntity: boolean;
    showObjects: boolean;
    showLabels: boolean;
    showEditor: boolean;
};

export const deriveCanvasPresentation = (
    stage: AnnotatorProductStage,
    pickMode: boolean,
    hasEntity: boolean,
): CanvasPresentation => {
    if (!hasEntity || stage === 'scope') {
        return {
            dimOutsideEntity: false,
            showEntity: false,
            showObjects: false,
            showLabels: false,
            showEditor: false,
        };
    }
    const inspectable = !pickMode && (stage === 'review' || stage === 'edit');
    return {
        dimOutsideEntity: true,
        showEntity: true,
        showObjects: inspectable,
        showLabels: inspectable,
        showEditor: inspectable,
    };
};

const KIND_COLOR: Record<AnnotationBox['kind'], string> = {
    entity: '#2563eb',
    field: '#16a34a',
    action: '#ea580c',
    column: '#7c3aed',
    pagination: '#0f766e',
};

export type AnnotationVisualState = {
    status: 'inferred' | 'confirmed' | 'error' | 'ignored';
    dashed: boolean;
    color: string;
};

export const annotationVisualState = (
    box: AnnotationBox,
    check: CheckResultByAnnotation | null,
): AnnotationVisualState => {
    if (box.disposition === 'ignored') {
        return {status: 'ignored', dashed: true, color: '#94a3b8'};
    }
    const broken = check && (
        check.status === 'missing' ||
        check.status === 'invalid' ||
        (check.status === 'multiple' && check.expected === 'unique')
    );
    if (broken) {
        return {status: 'error', dashed: false, color: '#dc2626'};
    }
    if (box.origin === 'inferred') {
        return {status: 'inferred', dashed: true, color: KIND_COLOR[box.kind]};
    }
    return {status: 'confirmed', dashed: false, color: KIND_COLOR[box.kind]};
};

export const deriveProductStage = (input: {
    hasDraft: boolean;
    hasObjects: boolean;
    hasArtifact: boolean;
    reviewPending: boolean;
}): AnnotatorProductStage => {
    if (!input.hasDraft) {return 'scope';}
    if (!input.hasObjects) {return 'recognize';}
    if (!input.hasArtifact && input.reviewPending) {return 'review';}
    return 'edit';
};

export type EntityObjectSummary = {
    fields: number;
    queryActions: number;
    columns: number;
    rowActions: number;
    pagination: number;
    total: number;
};

export const summarizeEntityDraft = (entity: CanvasEntityDraft | null): EntityObjectSummary => {
    if (!entity) {
        return {fields: 0, queryActions: 0, columns: 0, rowActions: 0, pagination: 0, total: 0};
    }
    const fields = entity.annotations.filter((item) =>
        item.type === 'field' && item.disposition === 'active').length;
    const queryActions = entity.annotations.filter((item) =>
        item.type === 'action' && item.disposition === 'active').length;
    const rowActions = entity.columns.reduce((sum, column) =>
        sum + column.actions.filter((action) => action.disposition === 'active').length, 0);
    const columns = entity.columns.filter((column) => column.disposition === 'active').length;
    const pagination = entity.pagination ? 1 : 0;
    return {
        fields,
        queryActions,
        columns,
        rowActions,
        pagination,
        total: fields + queryActions + columns + rowActions + pagination,
    };
};

export type BusinessObjectRole =
    | 'field'
    | 'action'
    | 'column'
    | 'row_action'
    | 'pagination';

export type BusinessObjectItem = {
    annotationId: string;
    role: BusinessObjectRole;
    roleLabel: string;
    name: string;
    origin: CanvasEntityDraft['origin'];
    disposition: 'active' | 'ignored';
    validation: CheckResultByAnnotation['status'] | 'unchecked';
    canReselect: boolean;
};

const annotationRoleLabel = (
    entity: CanvasEntityDraft,
    type: 'field' | 'action',
    locale?: AnnotatorLocale,
): string => {
    if (entity.kind === 'table') {return at(type === 'field' ? 'role.filterField' : 'role.listAction', undefined, locale);}
    if (entity.kind === 'form') {return at(type === 'field' ? 'role.formField' : 'role.formAction', undefined, locale);}
    return at(type === 'field' ? 'role.field' : 'role.action', undefined, locale);
};

export const listEntityBusinessObjects = (
    entity: CanvasEntityDraft | null,
    checks: readonly CheckResultByAnnotation[] | null = null,
    locale?: AnnotatorLocale,
): BusinessObjectItem[] => {
    if (!entity) {return [];}
    const validation = new Map((checks ?? []).map((item) => [item.canvasAnnotationId, item.status]));
    const result: BusinessObjectItem[] = [];
    for (const annotation of entity.annotations) {
        if (annotation.type === 'pagination') {continue;}
        result.push({
            annotationId: annotation.id,
            role: annotation.type,
            roleLabel: annotationRoleLabel(entity, annotation.type, locale),
            name: annotation.name?.trim() || annotation.businessKey,
            origin: annotation.origin,
            disposition: annotation.disposition,
            validation: validation.get(annotation.id) ?? 'unchecked',
            canReselect: true,
        });
    }
    for (const column of entity.columns) {
        result.push({
            annotationId: column.id,
            role: 'column',
            roleLabel: at('role.tableColumn', undefined, locale),
            name: column.name?.trim() || column.fieldKey,
            origin: column.origin,
            disposition: column.disposition,
            validation: validation.get(column.id) ?? 'unchecked',
            canReselect: false,
        });
        for (const action of column.actions) {
            result.push({
                annotationId: action.id,
                role: 'row_action',
                roleLabel: at('role.rowAction', undefined, locale),
                name: action.text?.trim() || action.actionIntent,
                origin: action.origin,
                disposition: action.disposition,
                validation: validation.get(action.id) ?? 'unchecked',
                canReselect: true,
            });
        }
    }
    if (entity.pagination) {
        const annotationId = paginationPageVisualId(entity.id);
        result.push({
            annotationId,
            role: 'pagination',
            roleLabel: at('role.pagination', undefined, locale),
            name: at('role.nextPage', undefined, locale),
            origin: entity.origin,
            disposition: 'active',
            validation: validation.get(annotationId) ?? 'unchecked',
            canReselect: true,
        });
    }
    return result;
};

export type BusinessObjectAddOption = {
    type: 'field' | 'action';
    label: string;
    shortLabel: string;
    description: string;
};

export const businessObjectAddOptions = (
    entity: CanvasEntityDraft | null,
    locale?: AnnotatorLocale,
): BusinessObjectAddOption[] => {
    if (!entity) {return [];}
    if (entity.kind === 'table') {
        return [
            {
                type: 'field',
                label: at('add.filterField.label', undefined, locale),
                shortLabel: at('role.filterField', undefined, locale),
                description: at('add.filterField.desc', undefined, locale),
            },
            {
                type: 'action',
                label: at('add.listAction.label', undefined, locale),
                shortLabel: at('role.listAction', undefined, locale),
                description: at('add.listAction.desc', undefined, locale),
            },
        ];
    }
    if (entity.kind === 'form') {
        return [
            {
                type: 'field',
                label: at('add.formField.label', undefined, locale),
                shortLabel: at('role.formField', undefined, locale),
                description: at('add.formField.desc', undefined, locale),
            },
            {
                type: 'action',
                label: at('add.formAction.label', undefined, locale),
                shortLabel: at('role.formAction', undefined, locale),
                description: at('add.formAction.desc', undefined, locale),
            },
        ];
    }
    return [
        {
            type: 'field',
            label: at('add.field.label', undefined, locale),
            shortLabel: at('role.field', undefined, locale),
            description: at('add.field.desc', undefined, locale),
        },
        {
            type: 'action',
            label: at('add.action.label', undefined, locale),
            shortLabel: at('role.action', undefined, locale),
            description: at('add.action.desc', undefined, locale),
        },
    ];
};

export type BusinessChoice = {value: string; label: string};

export type BusinessObjectEditPatch = {
    name?: string;
    fieldKey?: string;
    actionIntent?: string;
    columnKind?: NonNullable<CanvasColumnDraft['kind']>;
    primaryKey?: boolean;
    effect?: CanvasEffectDraft;
};

export const businessFieldBindingOptions = (entity: CanvasEntityDraft | null): BusinessChoice[] =>
    entity?.columns
        .filter((column) => column.disposition === 'active' && column.kind !== 'action_column' && column.actions.length === 0)
        .map((column) => ({
            value: column.fieldKey,
            label: column.name?.trim() || column.fieldKey,
        })) ?? [];

export const businessColumnKindOptions = (locale?: AnnotatorLocale): BusinessChoice[] => [
    {value: 'text', label: at('columnKind.text', undefined, locale)},
    {value: 'number', label: at('columnKind.number', undefined, locale)},
    {value: 'date', label: at('columnKind.date', undefined, locale)},
    {value: 'status', label: at('columnKind.status', undefined, locale)},
    {value: 'action_column', label: at('columnKind.action_column', undefined, locale)},
];

export const recognitionGuideMessage = (
    entity: CanvasEntityDraft | null,
    locale?: AnnotatorLocale,
): string => {
    if (entity?.kind === 'table' && !entity.primaryKey) {
        return at('guide.recognitionMissingPk', undefined, locale);
    }
    return at('guide.recognitionDone', undefined, locale);
};

export const businessActionIntentOptions = (
    entity: CanvasEntityDraft | null,
    role: 'action' | 'row_action',
    currentValue: string,
    currentLabel: string,
    locale?: AnnotatorLocale,
): BusinessChoice[] => {
    const options = role === 'row_action'
        ? [
            {value: 'view', label: at('intent.view', undefined, locale)},
            {value: 'edit', label: at('intent.edit', undefined, locale)},
            {value: 'delete', label: at('intent.delete', undefined, locale)},
            {value: 'confirm', label: at('intent.confirm', undefined, locale)},
            {value: 'approve', label: at('intent.approve', undefined, locale)},
            {value: 'reject', label: at('intent.reject', undefined, locale)},
        ]
        : entity?.kind === 'form'
            ? [
                {value: 'submit', label: at('intent.submit', undefined, locale)},
                {value: 'save', label: at('intent.save', undefined, locale)},
                {value: 'cancel', label: at('intent.cancel', undefined, locale)},
                {value: 'next', label: at('intent.next', undefined, locale)},
                {value: 'previous', label: at('intent.previous', undefined, locale)},
            ]
            : [
                {value: 'search', label: at('intent.search', undefined, locale)},
                {value: 'reset', label: at('intent.reset', undefined, locale)},
                {value: 'export', label: at('intent.export', undefined, locale)},
                {value: 'refresh', label: at('intent.refresh', undefined, locale)},
                {value: 'create', label: at('intent.create', undefined, locale)},
            ];
    if (currentValue && !options.some((option) => option.value === currentValue)) {
        return [{value: currentValue, label: currentLabel || at('intent.currentFallback', undefined, locale)}, ...options];
    }
    return options;
};

export type BusinessEffectChoice = BusinessChoice & {
    hint: string;
};

const EFFECT_KEYS: Record<CanvasEffectReversibility, {label: AnnotatorMessageKey; hint: AnnotatorMessageKey}> = {
    unknown: {label: 'effect.unknown.label', hint: 'effect.unknown.hint'},
    reversible: {label: 'effect.reversible.label', hint: 'effect.reversible.hint'},
    compensatable: {label: 'effect.compensatable.label', hint: 'effect.compensatable.hint'},
    irreversible: {label: 'effect.irreversible.label', hint: 'effect.irreversible.hint'},
};

export const businessEffectChoices = (locale?: AnnotatorLocale): BusinessEffectChoice[] =>
    (['unknown', 'reversible', 'compensatable', 'irreversible'] as const).map((value) => ({
        value,
        label: at(EFFECT_KEYS[value].label, undefined, locale),
        hint: at(EFFECT_KEYS[value].hint, undefined, locale),
    }));

export const normalizeBusinessEffect = (effect: CanvasEffectDraft | undefined): CanvasEffectReversibility =>
    effect?.reversibility ?? 'unknown';

export type BusinessEffectRole = 'field' | 'action' | 'row_action';

export const showsBusinessEffectEditor = (
    entity: CanvasEntityDraft | null,
    role: BusinessEffectRole,
): boolean => {
    if (!entity) {return false;}
    if (role === 'action' || role === 'row_action') {return true;}
    return entity.kind === 'form';
};

export type AnnotationBoxGroups = {
    fields: AnnotationBox[];
    actions: AnnotationBox[];
    columns: AnnotationBox[];
    pagination: AnnotationBox[];
};

export const groupAnnotationBoxes = (boxes: AnnotationBox[]): AnnotationBoxGroups => ({
    fields: boxes.filter((item) => item.kind === 'field'),
    actions: boxes.filter((item) => item.kind === 'action'),
    columns: boxes.filter((item) => item.kind === 'column'),
    pagination: boxes.filter((item) => item.kind === 'pagination'),
});

const FALLBACK_LEVEL_KEY: Record<PickCandidate['level'], AnnotatorMessageKey> = {
    control: 'role.action',
    field: 'role.field',
    row: 'role.dataRow',
    group: 'role.businessArea',
    region: 'role.businessArea',
    unknown: 'role.pageObject',
};

export const candidateDisplayName = (
    candidate: PickCandidate | null,
    purpose: PickPurpose,
    locale?: AnnotatorLocale,
): string => {
    if (!candidate) {return at(purpose === 'entity' ? 'role.businessArea' : 'role.pageObject', undefined, locale);}
    const text = candidate.text?.replace(/\s+/g, ' ').trim();
    if (text) {return text.length > 28 ? `${text.slice(0, 28)}…` : text;}
    if (purpose === 'entity') {return at('role.businessArea', undefined, locale);}
    return at(FALLBACK_LEVEL_KEY[candidate.level], undefined, locale);
};

export type CheckIssueRecovery =
    | {kind: 'entity'; entityId: string; annotationId: string}
    | {kind: 'item'; entityId: string; annotationId: string}
    | null;

export const resolveCheckIssueRecovery = (
    entities: readonly CanvasEntityDraft[],
    issue: CheckResultByAnnotation | null,
): CheckIssueRecovery => {
    if (!issue) {return null;}
    for (const entity of entities) {
        if (issue.canvasAnnotationId === entityVisualId(entity.id)) {
            return {kind: 'entity', entityId: entity.id, annotationId: issue.canvasAnnotationId};
        }
        if (entity.annotations.some((annotation) => annotation.id === issue.canvasAnnotationId)) {
            return {kind: 'item', entityId: entity.id, annotationId: issue.canvasAnnotationId};
        }
        if (entity.columns.some((column) =>
            column.actions.some((action) => action.id === issue.canvasAnnotationId))) {
            return {kind: 'item', entityId: entity.id, annotationId: issue.canvasAnnotationId};
        }
        if (issue.canvasAnnotationId === paginationPageVisualId(entity.id)) {
            return {kind: 'item', entityId: entity.id, annotationId: issue.canvasAnnotationId};
        }
    }
    return null;
};

export const checkIssueMessage = (
    stale: boolean,
    issue: CheckResultByAnnotation | null,
    label: string | null,
    locale?: AnnotatorLocale,
): string | null => {
    if (stale) {
        return at('check.stale', undefined, locale);
    }
    if (!issue) {return null;}
    const name = label || at('check.itemFallback', undefined, locale);
    if (issue.status === 'missing') {
        return at('check.missing', {name}, locale);
    }
    if (issue.status === 'multiple' && issue.expected === 'unique') {
        return at('check.multiple', {name}, locale);
    }
    if (issue.status === 'invalid') {
        return at('check.invalid', {name}, locale);
    }
    return null;
};
