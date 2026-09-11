import crypto from 'node:crypto';
import type {Workflow} from '@rpa/workflow/storage';
import type {WorkflowCheckpoint, WorkflowEntityRules} from '@rpa/workflow/artifact';
import {uniqueCheckpointArtifactId, workflowArtifactRevision} from '@rpa/workflow/artifact';
import type {StepResolve} from '@rpa/script/steps';
import {projectEntityRuleEntities} from '@rpa/executor/rules';
import type {
    PageKnowledgeResourceDocument,
    ProcedureResourceDocument,
    RecoveryResourceCondition,
    RecoveryResourceSemantics,
    ResourceCloseResult,
    ResourceDiagnostic,
    ResourceDocument,
    ResourceKind,
    ResourceRefactorChange,
    ResourceRenameResult,
    ResourceSaveResult,
} from './contracts';
import {refactorResourceName} from './refactor';
import {createWorkbenchDraftStorage, type WorkbenchDraftStorage} from '../draft';

export type ResourceSourceValidation = Readonly<{
    valid: boolean;
    diagnostics: readonly ResourceDiagnostic[];
}>;

export type WorkbenchResourceServiceOptions = Readonly<{
    workflow: Workflow;
    dataDir?: string;
    draftStorage?: WorkbenchDraftStorage;
    validateCheckpointSource: (
        kind: 'procedure' | 'recovery',
        name: string,
        source: string,
        stepResolves: Readonly<Record<string, StepResolve>>,
    ) => ResourceSourceValidation | Promise<ResourceSourceValidation>;
}>;

export type WorkbenchResourceService = Readonly<{
    list: () => readonly Readonly<{kind: ResourceKind; name: string; revision: string}>[];
    open: (kind: ResourceKind, name: string) => ResourceDocument;
    read: (documentId: string) => ResourceDocument;
    updateDraft: (documentId: string, source: string) => ResourceDocument;
    validate: (documentId: string) => Promise<ResourceDocument>;
    save: (documentId: string) => Promise<ResourceSaveResult>;
    rename: (documentId: string, newName: string) => ResourceRenameResult;
    reload: (documentId: string) => ResourceDocument;
    close: (documentId: string, options?: {discardChanges?: boolean}) => ResourceCloseResult;
}>;

type PersistedResourceDraft = Readonly<{
    schema: 'rpa.workbench.resource-draft';
    version: 1;
    workflowName: string;
    resourceKind: 'procedure' | 'recovery';
    name: string;
    persistedRevision: string;
    persistedSource: string;
    draftSource: string;
    stepResolves: Record<string, StepResolve>;
}>;

type OpenResource = {
    document: ResourceDocument;
    originalCheckpoint?: WorkflowCheckpoint;
    persistedSource?: string;
};

const artifactKind = (kind: ResourceKind): 'checkpoint' | 'entity_rules' =>
    kind === 'page_knowledge' ? 'entity_rules' : 'checkpoint';

const checkpointKind = (artifact: WorkflowCheckpoint): 'procedure' | 'recovery' =>
    artifact.checkpoint.kind === 'recovery' ? 'recovery' : 'procedure';

const recoveryCondition = (artifact: WorkflowCheckpoint): RecoveryResourceCondition | undefined => {
    for (const rule of artifact.checkpoint.trigger?.matchRules ?? []) {
        if ('errorCode' in rule && rule.errorCode === 'ERR_NOT_FOUND') {return {kind: 'not_found'};}
        if ('textVisible' in rule) {return {kind: 'text_visible', value: rule.textVisible};}
        if ('urlIncludes' in rule) {return {kind: 'url_includes', value: rule.urlIncludes};}
    }
    return undefined;
};

const recoveryOriginalAction = (artifact: WorkflowCheckpoint): RecoveryResourceSemantics['originalAction'] => {
    const stepName = artifact.checkpoint.trigger?.matchRules.find((rule) => 'stepName' in rule);
    if (!stepName || !('stepName' in stepName)) {return 'any';}
    switch (stepName.stepName) {
        case 'browser.click': return 'click';
        case 'browser.fill': return 'fill';
        case 'browser.select_option': return 'select';
        case 'browser.assert': return 'assert';
        default: return 'any';
    }
};

const recoveryErrorState = (workflow: Workflow, artifact: WorkflowCheckpoint): string | undefined => {
    const trigger = artifact.checkpoint.trigger;
    if (!trigger) {return undefined;}
    const entityRule = trigger.matchRules.find((rule) => 'entityExists' in rule);
    if (!entityRule || !('entityExists' in entityRule)) {return undefined;}
    const rawTags = entityRule.entityExists.businessTag;
    const businessTags = typeof rawTags === 'string' ? [rawTags] : Array.isArray(rawTags) ? rawTags : [];
    if (businessTags.length === 0) {return undefined;}
    for (const profileName of trigger.entityRules?.profiles ?? []) {
        const profile = workflow.get(profileName, {kind: 'entity_rules'});
        if (profile?.kind !== 'entity_rules') {continue;}
        const entity = projectEntityRuleEntities(profile).find((candidate) => businessTags.includes(candidate.businessTag));
        if (entity) {return entity.label;}
    }
    return undefined;
};

const recoverySemantics = (workflow: Workflow, artifact: WorkflowCheckpoint): RecoveryResourceSemantics => Object.freeze({
    ...(recoveryErrorState(workflow, artifact) ? {errorState: recoveryErrorState(workflow, artifact)} : {}),
    ...(recoveryCondition(artifact) ? {condition: recoveryCondition(artifact)} : {}),
    originalAction: recoveryOriginalAction(artifact),
    retryOriginal: artifact.checkpoint.policy?.retryOriginal !== false,
});

const checkpointDocument = (
    workflow: Workflow,
    documentId: string,
    kind: 'procedure' | 'recovery',
    artifact: WorkflowCheckpoint,
    draftSource = artifact.bodyDsl,
    diagnostics: readonly ResourceDiagnostic[] = [],
    saveConflict: ProcedureResourceDocument['saveConflict'] = null,
    base?: Readonly<{persistedRevision: string; persistedSource: string}>,
): ProcedureResourceDocument => {
    const persistedRevision = base?.persistedRevision ?? workflowArtifactRevision(artifact);
    const persistedSource = base?.persistedSource ?? artifact.bodyDsl;
    const editable = artifact.bodyDsl !== undefined;
    const body = draftSource;
    const input = artifact.checkpoint.input ?? {};
    const output = artifact.checkpoint.output ?? {};
    return Object.freeze({
        documentId,
        workflowName: workflow.name,
        kind,
        name: artifact.name,
        title: artifact.checkpoint.name?.trim() || artifact.name,
        persistedRevision,
        edit: editable
            ? ({kind: 'dsl_source'} as const)
            : ({kind: 'teach_required', reason: 'This resource has no DSL body. Teach it again to create an editable Procedure/Recovery source.'} as const),
        ...(body === undefined ? {} : {draftSource: body}),
        inputs: Object.freeze(Object.keys(input)),
        outputs: Object.freeze(Object.keys(output)),
        ...(kind === 'recovery' ? {recovery: recoverySemantics(workflow, artifact)} : {}),
        dirty: editable && body !== persistedSource,
        diagnostics: Object.freeze([...diagnostics]),
        saveConflict,
    });
};

const pageKnowledgeDocument = (
    workflow: Workflow,
    documentId: string,
    artifact: WorkflowEntityRules,
): PageKnowledgeResourceDocument => Object.freeze({
    documentId,
    workflowName: workflow.name,
    kind: 'page_knowledge',
    name: artifact.name,
    persistedRevision: workflowArtifactRevision(artifact),
    edit: {
        kind: 'annotate_required',
        reason: 'Page Knowledge is edited through Annotate; it is not serialized into a text or JSON editor format.',
    } as const,
    ...(artifact.page?.kind ? {pageKind: artifact.page.kind} : {}),
    ...(artifact.page?.urlPattern ? {urlPattern: artifact.page.urlPattern} : {}),
    ruleCount: artifact.match.rules.length,
    bindingCount: artifact.annotation.bindings.length,
    dirty: false,
    diagnostics: Object.freeze([]),
    saveConflict: null,
});

const requireOpen = (open: Map<string, OpenResource>, documentId: string): OpenResource => {
    const value = open.get(documentId);
    if (!value) {throw new Error(`resource document not found: ${documentId}`);}
    return value;
};

const readArtifact = (workflow: Workflow, kind: ResourceKind, name: string): WorkflowCheckpoint | WorkflowEntityRules => {
    const value = workflow.get(name, {kind: artifactKind(kind)});
    if (!value) {throw new Error(`${kind} resource not found: ${name}`);}
    if (kind === 'page_knowledge') {
        if (value.kind !== 'entity_rules') {throw new Error(`resource kind mismatch for ${name}`);}
        return value;
    }
    if (value.kind !== 'checkpoint' || checkpointKind(value) !== kind) {
        throw new Error(`resource kind mismatch for ${name}`);
    }
    return value;
};

export const createWorkbenchResourceService = (
    options: WorkbenchResourceServiceOptions,
): WorkbenchResourceService => {
    const open = new Map<string, OpenResource>();
    const draftStorage = options.draftStorage ?? createWorkbenchDraftStorage({
        workspace: options.workflow.name,
        dataDir: options.dataDir,
    });
    const draftKeyFor = (kind: 'procedure' | 'recovery', name: string): string => `resource:${kind}:${name}`;
    const parsePersistedDraft = (
        kind: 'procedure' | 'recovery',
        name: string,
        value: unknown,
    ): PersistedResourceDraft | null => {
        if (value === null) {return null;}
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new Error(`invalid persisted resource draft: ${kind}:${name}`);
        }
        const record = value as Record<string, unknown>;
        if (record.schema !== 'rpa.workbench.resource-draft'
            || record.version !== 1
            || record.workflowName !== options.workflow.name
            || record.resourceKind !== kind
            || record.name !== name
            || typeof record.persistedRevision !== 'string'
            || typeof record.persistedSource !== 'string'
            || typeof record.draftSource !== 'string'
            || !record.stepResolves
            || typeof record.stepResolves !== 'object'
            || Array.isArray(record.stepResolves)) {
            throw new Error(`invalid persisted resource draft: ${kind}:${name}`);
        }
        return structuredClone(record) as PersistedResourceDraft;
    };
    const persistDraft = (state: OpenResource): void => {
        const document = state.document;
        if ((document.kind !== 'procedure' && document.kind !== 'recovery')
            || document.draftSource === undefined
            || !state.originalCheckpoint
            || state.persistedSource === undefined) {return;}
        const key = draftKeyFor(document.kind, document.name);
        if (!document.dirty) {
            draftStorage.delete(key);
            return;
        }
        draftStorage.save(key, {
            schema: 'rpa.workbench.resource-draft',
            version: 1,
            workflowName: options.workflow.name,
            resourceKind: document.kind,
            name: document.name,
            persistedRevision: document.persistedRevision,
            persistedSource: state.persistedSource,
            draftSource: document.draftSource,
            stepResolves: structuredClone(state.originalCheckpoint.stepResolves),
        } satisfies PersistedResourceDraft);
    };

    const openDocument = (kind: ResourceKind, name: string, documentId = `resource:${crypto.randomUUID()}`): ResourceDocument => {
        const artifact = readArtifact(options.workflow, kind, name);
        if (artifact.kind !== 'checkpoint') {
            const document = pageKnowledgeDocument(options.workflow, documentId, artifact);
            open.set(documentId, {document});
            return structuredClone(document);
        }
        const checkpointResourceKind = kind as 'procedure' | 'recovery';
        const durable = parsePersistedDraft(
            checkpointResourceKind,
            name,
            draftStorage.load(draftKeyFor(checkpointResourceKind, name)),
        );
        if (durable && durable.draftSource !== durable.persistedSource) {
            const originalCheckpoint: WorkflowCheckpoint = {
                ...structuredClone(artifact),
                bodyDsl: durable.persistedSource,
                stepResolves: structuredClone(durable.stepResolves),
            };
            const document = checkpointDocument(
                options.workflow,
                documentId,
                checkpointResourceKind,
                originalCheckpoint,
                durable.draftSource,
                [],
                null,
                {persistedRevision: durable.persistedRevision, persistedSource: durable.persistedSource},
            );
            open.set(documentId, {document, originalCheckpoint, persistedSource: durable.persistedSource});
            return structuredClone(document);
        }
        if (durable) {draftStorage.delete(draftKeyFor(checkpointResourceKind, name));}
        const document = checkpointDocument(options.workflow, documentId, checkpointResourceKind, artifact);
        open.set(documentId, {
            document,
            originalCheckpoint: structuredClone(artifact),
            ...(artifact.bodyDsl === undefined ? {} : {persistedSource: artifact.bodyDsl}),
        });
        return structuredClone(document);
    };

    const reload = (documentId: string): ResourceDocument => {
        const current = requireOpen(open, documentId).document;
        const artifact = readArtifact(options.workflow, current.kind, current.name);
        const document = artifact.kind === 'checkpoint'
            ? checkpointDocument(options.workflow, documentId, current.kind as 'procedure' | 'recovery', artifact)
            : pageKnowledgeDocument(options.workflow, documentId, artifact);
        open.set(documentId, {
            document,
            ...(artifact.kind === 'checkpoint' ? {
                originalCheckpoint: structuredClone(artifact),
                ...(artifact.bodyDsl === undefined ? {} : {persistedSource: artifact.bodyDsl}),
            } : {}),
        });
        if (current.kind === 'procedure' || current.kind === 'recovery') {
            draftStorage.delete(draftKeyFor(current.kind, current.name));
        }
        return structuredClone(document);
    };

    return {
        list: () => {
            const checkpoints = options.workflow.list({kind: 'checkpoint'}).flatMap((item) => {
                try {
                    const artifact = readArtifact(options.workflow, 'procedure', item.name);
                    if (artifact.kind !== 'checkpoint') {return [];}
                    return [{kind: checkpointKind(artifact), name: artifact.name, revision: workflowArtifactRevision(artifact)}] as const;
                } catch {
                    try {
                        const artifact = readArtifact(options.workflow, 'recovery', item.name);
                        return artifact.kind === 'checkpoint'
                            ? [{kind: 'recovery' as const, name: artifact.name, revision: workflowArtifactRevision(artifact)}]
                            : [];
                    } catch {return [];}
                }
            });
            const pages = options.workflow.list({kind: 'entity_rules'}).flatMap((item) => {
                const artifact = options.workflow.get(item.name, {kind: 'entity_rules'});
                return artifact?.kind === 'entity_rules'
                    ? [{kind: 'page_knowledge' as const, name: artifact.name, revision: workflowArtifactRevision(artifact)}]
                    : [];
            });
            return Object.freeze([...checkpoints, ...pages]);
        },
        open: (kind, name) => openDocument(kind, name),
        read: (documentId) => structuredClone(requireOpen(open, documentId).document),
        updateDraft: (documentId, source) => {
            const state = requireOpen(open, documentId);
            const document = state.document;
            if ((document.kind !== 'procedure' && document.kind !== 'recovery') || document.edit.kind !== 'dsl_source' || !state.originalCheckpoint) {
                throw new Error('resource is not editable as DSL source');
            }
            state.document = checkpointDocument(
                options.workflow,
                documentId,
                document.kind,
                state.originalCheckpoint,
                source,
                [],
                null,
                {persistedRevision: document.persistedRevision, persistedSource: state.persistedSource ?? state.originalCheckpoint.bodyDsl ?? ''},
            );
            persistDraft(state);
            return structuredClone(state.document);
        },
        validate: async (documentId) => {
            const state = requireOpen(open, documentId);
            const document = state.document;
            if ((document.kind !== 'procedure' && document.kind !== 'recovery') || document.edit.kind !== 'dsl_source' || document.draftSource === undefined || !state.originalCheckpoint) {
                return structuredClone(document);
            }
            const validation = await options.validateCheckpointSource(
                document.kind,
                document.name,
                document.draftSource,
                state.originalCheckpoint.stepResolves,
            );
            state.document = checkpointDocument(
                options.workflow,
                documentId,
                document.kind,
                state.originalCheckpoint,
                document.draftSource,
                validation.diagnostics,
                null,
                {persistedRevision: document.persistedRevision, persistedSource: state.persistedSource ?? state.originalCheckpoint.bodyDsl ?? ''},
            );
            return structuredClone(state.document);
        },
        save: async (documentId) => {
            const state = requireOpen(open, documentId);
            let document = state.document;
            if ((document.kind !== 'procedure' && document.kind !== 'recovery') || document.edit.kind !== 'dsl_source' || document.draftSource === undefined || !state.originalCheckpoint) {
                return {ok: false, code: 'ERR_RESOURCE_NOT_EDITABLE', document: structuredClone(document)};
            }
            const validation = await options.validateCheckpointSource(
                document.kind,
                document.name,
                document.draftSource,
                state.originalCheckpoint.stepResolves,
            );
            if (!validation.valid) {
                state.document = checkpointDocument(options.workflow, documentId, document.kind, state.originalCheckpoint, document.draftSource, validation.diagnostics, null, {persistedRevision: document.persistedRevision, persistedSource: state.persistedSource ?? state.originalCheckpoint.bodyDsl ?? ''});
                return {ok: false, code: 'ERR_RESOURCE_INVALID', document: structuredClone(state.document)};
            }
            const actual = readArtifact(options.workflow, document.kind, document.name);
            if (actual.kind !== 'checkpoint') {throw new Error('checkpoint resource disappeared');}
            const actualRevision = workflowArtifactRevision(actual);
            if (actualRevision !== document.persistedRevision) {
                state.document = checkpointDocument(
                    options.workflow,
                    documentId,
                    document.kind,
                    state.originalCheckpoint,
                    document.draftSource,
                    [],
                    {expectedRevision: document.persistedRevision, actualRevision},
                    {persistedRevision: document.persistedRevision, persistedSource: state.persistedSource ?? state.originalCheckpoint.bodyDsl ?? ''},
                );
                return {ok: false, code: 'ERR_RESOURCE_CONFLICT', document: structuredClone(state.document)};
            }
            const saved = options.workflow.save(
                {...actual, bodyDsl: document.draftSource},
                {expectedRevision: document.persistedRevision},
            );
            if (saved.kind !== 'checkpoint') {throw new Error('checkpoint save returned wrong artifact kind');}
            state.originalCheckpoint = structuredClone(saved);
            state.persistedSource = saved.bodyDsl;
            state.document = checkpointDocument(options.workflow, documentId, document.kind, saved);
            draftStorage.delete(draftKeyFor(document.kind, document.name));
            document = state.document;
            return {ok: true, document: structuredClone(document)};
        },
        rename: (documentId, newTitle) => {
            const state = requireOpen(open, documentId);
            const document = state.document;
            const title = newTitle.trim();
            const currentTitle = document.kind === 'page_knowledge' ? document.name : document.title;
            if (title === currentTitle) {
                return {ok: true, document: structuredClone(document), referencesChanged: 0, artifactsChanged: 0, changes: []};
            }
            if (!title || title.length > 80) {
                return {ok: false, code: 'ERR_RESOURCE_INVALID', document: structuredClone(document)};
            }
            const sameResource = [...open.entries()].filter(([, candidate]) =>
                candidate.document.kind === document.kind && candidate.document.name === document.name);
            if (sameResource.some(([, candidate]) => candidate.document.dirty)) {
                return {ok: false, code: 'ERR_RESOURCE_DIRTY', document: structuredClone(document)};
            }
            let newName = title;
            if (document.kind !== 'page_knowledge') {
                const checkpoints = options.workflow.list({kind: 'checkpoint'}).flatMap((item) => {
                    const artifact = options.workflow.get(item.name, {kind: 'checkpoint'});
                    return artifact?.kind === 'checkpoint' ? [artifact] : [];
                });
                if (checkpoints.some((artifact) => artifact.name !== document.name
                    && (artifact.checkpoint.name ?? '').trim() === title)) {
                    return {ok: false, code: 'ERR_RESOURCE_CONFLICT', document: structuredClone(document)};
                }
                newName = uniqueCheckpointArtifactId(
                    title,
                    document.kind,
                    checkpoints.map((artifact) => artifact.name).filter((name) => name !== document.name),
                );
            }
            let result;
            try {
                result = refactorResourceName(options.workflow, {
                    kind: document.kind,
                    from: document.name,
                    to: newName,
                    expectedRevision: document.persistedRevision,
                    ...(document.kind === 'page_knowledge' ? {} : {displayTitle: title}),
                });
            } catch (error) {
                const code = typeof error === 'object' && error !== null && 'code' in error
                    ? String(error.code)
                    : '';
                return {
                    ok: false,
                    code: code === 'ERR_CONFLICT' || code === 'ERR_WORKFLOW_CONFLICT'
                        ? 'ERR_RESOURCE_CONFLICT'
                        : 'ERR_RESOURCE_INVALID',
                    document: structuredClone(document),
                };
            }
            const changes: ResourceRefactorChange[] = [];
            for (const [id] of sameResource) {
                const renamedDocument = result.artifact.kind === 'checkpoint'
                    ? checkpointDocument(options.workflow, id, document.kind as 'procedure' | 'recovery', result.artifact)
                    : result.artifact.kind === 'entity_rules'
                        ? pageKnowledgeDocument(options.workflow, id, result.artifact)
                        : (() => {throw new Error('resource refactor returned an invalid artifact kind');})();
                open.set(id, {
                    document: renamedDocument,
                    ...(result.artifact.kind === 'checkpoint'
                        ? {
                            originalCheckpoint: structuredClone(result.artifact),
                            ...(result.artifact.bodyDsl === undefined ? {} : {persistedSource: result.artifact.bodyDsl}),
                        }
                        : {}),
                });
                changes.push({change: 'updated', document: structuredClone(renamedDocument)});
            }
            for (const [id, candidate] of open) {
                if (sameResource.some(([sourceId]) => sourceId === id)) {continue;}
                const before = candidate.document;
                if (before.dirty) {
                    try {
                        const current = readArtifact(options.workflow, before.kind, before.name);
                        const currentRevision = workflowArtifactRevision(current);
                        if (currentRevision !== before.persistedRevision) {
                            changes.push({
                                change: 'external_change',
                                documentId: id,
                                resourceKind: before.kind,
                                name: before.name,
                                previousRevision: before.persistedRevision,
                                currentRevision,
                            });
                        }
                    } catch { /* vanished dirty resource remains locally owned until explicit reconciliation */ }
                    continue;
                }
                try {
                    const reloaded = reload(id);
                    if (reloaded.persistedRevision !== before.persistedRevision || reloaded.name !== before.name) {
                        changes.push({change: 'updated', document: structuredClone(reloaded)});
                    }
                } catch { /* vanished unrelated resource remains stale until explicit refresh */ }
            }
            if (document.kind === 'procedure' || document.kind === 'recovery') {
                draftStorage.delete(draftKeyFor(document.kind, document.name));
                draftStorage.delete(draftKeyFor(document.kind, newName));
            }
            return {
                ok: true,
                document: structuredClone(requireOpen(open, documentId).document),
                referencesChanged: result.referencesChanged,
                artifactsChanged: result.artifactsChanged,
                changes: Object.freeze(changes.map((change) => structuredClone(change))),
            };
        },
        reload,
        close: (documentId, closeOptions) => {
            const state = requireOpen(open, documentId);
            if (state.document.dirty && closeOptions?.discardChanges !== true) {
                return {ok: false, code: 'ERR_RESOURCE_DIRTY'};
            }
            if (state.document.kind === 'procedure' || state.document.kind === 'recovery') {
                draftStorage.delete(draftKeyFor(state.document.kind, state.document.name));
            }
            open.delete(documentId);
            return {ok: true};
        },
    };
};
