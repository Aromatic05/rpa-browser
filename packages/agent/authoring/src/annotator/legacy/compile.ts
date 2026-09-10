import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {EffectDeclaration} from '@rpa/script/effects';
import type {AnnotatorProjection, AnnotatorTarget} from '@rpa/shared/annotator';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import {buildEntityRuleExportIndex, type WorkflowEntityRules} from '@rpa/workflow/artifact';
import type {
    LegacyAnnotation,
    LegacyCanvasDraft,
    LegacyCompileResult,
    LegacyEntity,
    LegacyEntityKind,
    LegacyTarget,
} from './contracts';
import {entityVisualId, paginationVisualId} from './contracts';
import {slug} from './naming';
import {
    cleanTarget,
    findProjectionTarget,
    hasTarget,
    isDescendant,
    legacyTargetFromRule,
    matchTargetNodes,
    persistentTarget,
    refreshPersistentTarget,
    sharedBusinessScopeNodeId,
} from './target';

/** legacyCanvas is authoring/presentation metadata only. Safety semantics are
 * canonical on Entity Rule member bindings and must never be persisted as a
 * second writable copy inside this sidecar. */
const canvasWithoutEffects = (canvas: LegacyCanvasDraft): LegacyCanvasDraft => {
    const stripped = structuredClone(canvas);
    for (const entity of stripped.entities) {
        for (const annotation of entity.annotations) {delete annotation.effect;}
        for (const column of entity.columns) {
            for (const action of column.actions) {delete action.effect;}
        }
    }
    return stripped;
};

const setCanonicalEffect = (
    target: {effect?: EffectDeclaration},
    effect: EffectDeclaration | undefined,
): void => {
    delete target.effect;
    if (effect) {target.effect = structuredClone(effect);}
};

/** Rehydrate authoring-only legacyCanvas from the same export projection used
 * by DSL/runtime consumers. Any historical effect copy embedded in
 * legacyCanvas is ignored. This makes canonical member bindings the single
 * safety source of truth even for old artifacts. */
const canvasWithCanonicalEffects = (
    profile: WorkflowEntityRules,
    canvas: LegacyCanvasDraft,
): LegacyCanvasDraft => {
    const hydrated = canvasWithoutEffects(canvas);
    const exported = buildEntityRuleExportIndex(profile).index;
    if (!exported) {return hydrated;}
    const entities = new Map(exported.entities.map((entity) => [entity.businessTag, entity] as const));
    for (const entity of hydrated.entities) {
        const canonical = entities.get(entity.businessTag);
        if (!canonical) {continue;}
        for (const annotation of entity.annotations) {
            if (annotation.type === 'field') {
                setCanonicalEffect(annotation, canonical.fields.find((field) => field.fieldKey === annotation.businessKey)?.effect);
            } else if (annotation.type === 'action') {
                setCanonicalEffect(annotation, canonical.actions.find((action) => action.actionIntent === annotation.businessKey)?.effect);
            } else {
                delete annotation.effect;
            }
        }
        for (const column of entity.columns) {
            for (const action of column.actions) {
                setCanonicalEffect(action, canonical.rowActions.find((candidate) => candidate.actionIntent === action.actionIntent)?.effect);
            }
        }
    }
    return hydrated;
};

export const compileLegacyCanvas = (
    canvas: LegacyCanvasDraft,
    entry: PageSnapshotSessionEntry,
    projection: AnnotatorProjection,
): LegacyCompileResult => {
    if (!canvas.profileName.trim()) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'profile name is required');
    }
    const rules: Array<Record<string, unknown>> = [];
    const bindings: Array<Record<string, unknown>> = [];
    const ruleIdByCanvasId = new Map<string, string>();
    canvas.entities.forEach((entity, entityIndex) => {
        const rootRuleId = `entity-${slug(canvas.profileName)}-${String(entityIndex)}`;
        ruleIdByCanvasId.set(entityVisualId(entity.id), rootRuleId);
        const rootProjectionTarget = findProjectionTarget(
            entry,
            projection,
            entity.target,
            'structural-root',
            entity.kind,
        );
        const rootNodeId = rootProjectionTarget?.nodeIds[0];
        const projectedScopeNodeId = rootProjectionTarget?.componentId
            ? projection.targets.find((target) => target.kind === 'selection-scope'
                && target.componentId === rootProjectionTarget.componentId)?.nodeIds[0]
            : undefined;
        const scopeNodeId = entity.kind === 'table' && rootNodeId
            ? sharedBusinessScopeNodeId(entry, rootNodeId) ?? projectedScopeNodeId
            : projectedScopeNodeId;
        let scopeRuleId: string | undefined;
        const ensureScopeRule = (): string | undefined => {
            if (!scopeNodeId || scopeNodeId === rootNodeId) {return rootNodeId ? rootRuleId : undefined;}
            if (scopeRuleId) {return scopeRuleId;}
            scopeRuleId = `${rootRuleId}-scope`;
            rules.push({
                ruleId: scopeRuleId,
                source: 'node',
                expect: 'unique',
                contains: rootRuleId,
                match: cleanTarget(persistentTarget(entry, scopeNodeId)),
            });
            return scopeRuleId;
        };
        const withinRuleForTarget = (
            target: LegacyTarget,
            preferredKind?: AnnotatorTarget['kind'],
        ): string | undefined => {
            const canonical = findProjectionTarget(entry, projection, target, preferredKind);
            const nodeIds = canonical?.nodeIds.length
                ? canonical.nodeIds
                : matchTargetNodes(entry.capture.control.observation, target);
            if (rootNodeId && nodeIds.length > 0 && nodeIds.every((nodeId) =>
                isDescendant(nodeId, rootNodeId, entry.capture.control.observation.parents))) {
                return rootRuleId;
            }
            if (scopeNodeId && nodeIds.length > 0 && nodeIds.every((nodeId) =>
                isDescendant(nodeId, scopeNodeId, entry.capture.control.observation.parents))) {
                return ensureScopeRule();
            }
            return undefined;
        };
        const rootMatch = cleanTarget(
            refreshPersistentTarget(entry, projection, entity.target, entity.kind),
            entity.kind,
        );
        rules.push({
            ruleId: rootRuleId,
            source: entity.kind === 'form' || entity.kind === 'table' ? 'region' : 'node',
            expect: entity.expect ?? 'unique',
            match: rootMatch,
        });
        const rootBinding: Record<string, unknown> = {
            ruleId: rootRuleId,
            businessTag: entity.businessTag,
            ...(entity.entityKey ? {entityKey: entity.entityKey} : {}),
            displayName: entity.name,
            ...(entity.kind === 'form' || entity.kind === 'table' ? {} : {entityKind: entity.kind}),
            legacyCanvas: canvasWithoutEffects(canvas),
        };
        if (entity.primaryKey) {
            rootBinding.primaryKey = {...entity.primaryKey, source: 'annotation'};
        }
        if (entity.columns.length > 0) {
            rootBinding.columns = entity.columns
                .filter((column) => column.disposition === 'active')
                .map((column) => ({
                    fieldKey: column.fieldKey,
                    ...(column.name ? {name: column.name} : {}),
                    ...(column.kind ? {kind: column.kind} : {}),
                    source: 'annotation',
                    ...(column.actions.length > 0 ? {
                        actions: column.actions
                            .filter((action) => action.disposition === 'active')
                            .map((action) => ({
                                actionIntent: action.actionIntent,
                                ...(action.text ? {text: action.text} : {}),
                            })),
                    } : {}),
                }));
        }
        bindings.push(rootBinding);
        entity.annotations
            .filter((annotation) => annotation.disposition === 'active' && hasTarget(annotation.target))
            .forEach((annotation, annotationIndex) => {
                const ruleId = `${rootRuleId}-annotation-${String(annotationIndex)}`;
                ruleIdByCanvasId.set(annotation.id, ruleId);
                const within = withinRuleForTarget(
                    annotation.target,
                    annotation.type === 'action' ? 'action' : 'field',
                );
                rules.push({
                    ruleId,
                    source: 'node',
                    expect: annotation.expect ?? (annotation.type === 'action' ? 'one_or_more' : 'unique'),
                    ...(within ? {within} : {}),
                    match: cleanTarget(refreshPersistentTarget(entry, projection, annotation.target)),
                });
                bindings.push({
                    ruleId,
                    ...(annotation.type === 'field' ? {
                        fieldKey: annotation.businessKey,
                        fieldRole: entity.kind === 'table' ? 'filter' : 'field',
                        ...(annotation.name ? {fieldName: annotation.name} : {}),
                    } : {
                        actionIntent: annotation.businessKey,
                        actionRole: entity.kind === 'table' ? 'module' : 'form',
                        ...(annotation.name ? {actionText: annotation.name} : {}),
                    }),
                    ...(annotation.effect ? {effect: annotation.effect} : {}),
                });
            });
        entity.columns.forEach((column, columnIndex) => {
            column.actions
                .filter((action) => action.disposition === 'active' && hasTarget(action.target))
                .forEach((action, actionIndex) => {
                    const ruleId = `${rootRuleId}-column-${String(columnIndex)}-action-${String(actionIndex)}`;
                    ruleIdByCanvasId.set(action.id, ruleId);
                    const within = withinRuleForTarget(action.target, 'action');
                    rules.push({
                        ruleId,
                        source: 'node',
                        expect: 'one_or_more',
                        ...(within ? {within} : {}),
                        match: cleanTarget(refreshPersistentTarget(entry, projection, action.target)),
                    });
                    bindings.push({
                        ruleId,
                        actionIntent: action.actionIntent,
                        actionRole: 'row',
                        columnFieldKey: column.fieldKey,
                        ...(action.text ? {actionText: action.text} : {}),
                        ...(action.effect ? {effect: action.effect} : {}),
                    });
                });
        });
        if (entity.pagination && hasTarget(entity.pagination.pageTarget)) {
            const ruleId = `${rootRuleId}-pagination-next`;
            ruleIdByCanvasId.set(paginationVisualId(entity.id), ruleId);
            const within = withinRuleForTarget(entity.pagination.pageTarget);
            rules.push({
                ruleId,
                source: 'node',
                expect: 'unique',
                ...(within ? {within} : {}),
                match: cleanTarget(refreshPersistentTarget(entry, projection, entity.pagination.pageTarget)),
            });
            bindings.push({ruleId, actionIntent: entity.pagination.actionIntent, paginationRole: 'next'});
        }
    });
    return {
        draft: {
            profileName: canvas.profileName.trim(),
            page: {
                kind: canvas.page.kind,
                ...(canvas.page.urlPattern ? {urlPattern: canvas.page.urlPattern} : {}),
            },
            match: {version: 2, rules},
            annotation: {version: 2, bindings},
        },
        ruleIdByCanvasId,
    };
};

export const legacyCheckResults = (
    canvas: LegacyCanvasDraft,
    compiled: LegacyCompileResult,
    diagnostics: readonly {ruleId?: string; code: string; message: string}[],
): Array<Record<string, unknown>> => {
    const canvasItems = canvas.entities.flatMap((entity) => [
        {canvasAnnotationId: entityVisualId(entity.id), expected: entity.expect ?? 'unique'},
        ...entity.annotations.map((annotation) => ({
            canvasAnnotationId: annotation.id,
            expected: annotation.expect ?? 'unique',
        })),
        ...entity.columns.map((column) => ({
            canvasAnnotationId: column.id,
            expected: 'unique' as const,
        })),
        ...entity.columns.flatMap((column) => column.actions.map((action) => ({
            canvasAnnotationId: action.id,
            expected: 'one_or_more' as const,
        }))),
        ...(entity.pagination ? [{
            canvasAnnotationId: paginationVisualId(entity.id),
            expected: 'unique' as const,
        }] : []),
    ]);
    return canvasItems.map(({canvasAnnotationId, expected}) => {
        const ruleId = compiled.ruleIdByCanvasId.get(canvasAnnotationId);
        const issue = ruleId ? diagnostics.find((diagnostic) => diagnostic.ruleId === ruleId) : undefined;
        const status = issue ? diagnosticStatus(issue) : 'unique';
        return {
            canvasAnnotationId,
            status,
            matchCount: status === 'unique' ? 1 : status === 'multiple' ? 2 : 0,
            expected,
            message: issue?.message ?? 'unique',
            nodeIds: [],
        };
    });
};

export const legacyCanvasFromProfile = (
    profile: WorkflowEntityRules,
    projection: AnnotatorProjection,
    entry: PageSnapshotSessionEntry,
): LegacyCanvasDraft => {
    for (const binding of profile.annotation.bindings) {
        if (isRecord(binding.legacyCanvas)) {
            return canvasWithCanonicalEffects(profile, binding.legacyCanvas as LegacyCanvasDraft);
        }
    }
    const rootBinding = profile.annotation.bindings.find((binding) =>
        typeof binding.businessTag === 'string') ?? profile.annotation.bindings[0];
    const rootRule = (rootBinding
        ? profile.match.rules.find((rule) => rule.ruleId === rootBinding.ruleId)
        : undefined) ?? profile.match.rules[0];
    const ruleById = new Map(profile.match.rules.map((rule) => [rule.ruleId, rule] as const));
    const kind = profile.page?.kind ?? inferPageKind(projection);
    const component = projection.components.find((candidate) => candidate.domain === kind);
    const rootTarget = component && projection.targets.find((target) => target.kind === 'structural-root'
        && target.componentId === component.id);
    const entity: LegacyEntity = {
        id: 'e0',
        source: rootRule?.source ?? 'node',
        kind,
        name: readString(rootBinding?.displayName) ?? readString(rootBinding?.businessName) ?? profile.name,
        businessTag: readString(rootBinding?.businessTag) ?? `${kind}.main`,
        ...(readString(rootBinding?.entityKey) ? {entityKey: readString(rootBinding?.entityKey)} : {}),
        target: rootTarget
            ? persistentTarget(entry, rootTarget.nodeIds[0], kind, rootTarget.id)
            : legacyTargetFromRule(rootRule?.match, kind),
        expect: rootRule?.expect ?? 'unique',
        annotations: [],
        columns: [],
        origin: 'confirmed',
    };
    let annotationIndex = 0;
    for (const binding of profile.annotation.bindings) {
        if (binding === rootBinding) {continue;}
        const fieldKey = readString(binding.fieldKey);
        const actionIntent = readString(binding.actionIntent);
        if (!fieldKey && !actionIntent) {continue;}
        // Row/column actions and pagination are reconstructed by richer legacyCanvas
        // metadata when available. Without that metadata, do not flatten them into
        // entity-level controls and change their business semantics.
        if (readString(binding.columnFieldKey) || readString(binding.paginationRole)) {continue;}
        const rule = ruleById.get(binding.ruleId);
        if (!rule) {continue;}
        const type: LegacyAnnotation['type'] = fieldKey ? 'field' : 'action';
        const businessKey = fieldKey ?? actionIntent;
        if (!businessKey) {continue;}
        entity.annotations.push({
            id: `a${String(annotationIndex)}`,
            type,
            name: type === 'field'
                ? readString(binding.fieldName) ?? businessKey
                : readString(binding.actionText) ?? businessKey,
            businessKey,
            target: legacyTargetFromRule(rule.match),
            expect: rule.expect ?? (type === 'action' ? 'one_or_more' : 'unique'),
            origin: 'confirmed',
            disposition: 'active',
            ...(isRecord(binding.effect)
                ? {effect: structuredClone(binding.effect) as EffectDeclaration}
                : {}),
        });
        annotationIndex += 1;
    }
    return {
        version: 1,
        profileName: profile.name,
        page: {kind, ...(profile.page?.urlPattern ? {urlPattern: profile.page.urlPattern} : {})},
        entities: [entity],
        preserved: {},
    };
};

export const inferPageKind = (projection: AnnotatorProjection): LegacyEntityKind =>
    projection.components.some((component) => component.domain === 'table') ? 'table'
        : projection.components.some((component) => component.domain === 'form') ? 'form'
            : 'panel';

const diagnosticStatus = (diagnostic: {code: string; message: string}): 'missing' | 'multiple' | 'invalid' => {
    const text = `${diagnostic.code} ${diagnostic.message}`.toLowerCase();
    if (text.includes('multiple') || text.includes('ambiguous')) {return 'multiple';}
    if (text.includes('not_found') || text.includes('missing') || text.includes('zero')) {return 'missing';}
    return 'invalid';
};

const readString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);
