import crypto from 'node:crypto';
import type {Workflow, WorkflowCheckpoint, WorkflowEntityRules} from '../../../automation/workflow';
import {workflowArtifactRevision} from '../../../automation/workflow';
import type {StepResolve} from '../../../automation/runner/steps/types';
import type {
    PageKnowledgeResourceDocument,
    ProcedureResourceDocument,
    ResourceCloseResult,
    ResourceDiagnostic,
    ResourceDocument,
    ResourceKind,
    ResourceRenameResult,
    ResourceSaveResult,
} from './contracts';
import {refactorResourceName} from './refactor';

export type ResourceSourceValidation = Readonly<{
    valid: boolean;
    diagnostics: readonly ResourceDiagnostic[];
}>;

export type WorkbenchResourceServiceOptions = Readonly<{
    workflow: Workflow;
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

type OpenResource = {
    document: ResourceDocument;
    originalCheckpoint?: WorkflowCheckpoint;
};

const artifactKind = (kind: ResourceKind): 'checkpoint' | 'entity_rules' =>
    kind === 'page_knowledge' ? 'entity_rules' : 'checkpoint';

const checkpointKind = (artifact: WorkflowCheckpoint): 'procedure' | 'recovery' =>
    artifact.checkpoint.kind === 'recovery' ? 'recovery' : 'procedure';

const checkpointDocument = (
    workflow: Workflow,
    documentId: string,
    kind: 'procedure' | 'recovery',
    artifact: WorkflowCheckpoint,
    draftSource = artifact.bodyDsl,
    diagnostics: readonly ResourceDiagnostic[] = [],
    saveConflict: ProcedureResourceDocument['saveConflict'] = null,
): ProcedureResourceDocument => {
    const persistedRevision = workflowArtifactRevision(artifact);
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
        dirty: editable && body !== artifact.bodyDsl,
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

    const openDocument = (kind: ResourceKind, name: string, documentId = `resource:${crypto.randomUUID()}`): ResourceDocument => {
        const artifact = readArtifact(options.workflow, kind, name);
        const document = artifact.kind === 'checkpoint'
            ? checkpointDocument(options.workflow, documentId, kind as 'procedure' | 'recovery', artifact)
            : pageKnowledgeDocument(options.workflow, documentId, artifact);
        open.set(documentId, {
            document,
            ...(artifact.kind === 'checkpoint' ? {originalCheckpoint: structuredClone(artifact)} : {}),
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
            ...(artifact.kind === 'checkpoint' ? {originalCheckpoint: structuredClone(artifact)} : {}),
        });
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
            );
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
                state.document = checkpointDocument(options.workflow, documentId, document.kind, state.originalCheckpoint, document.draftSource, validation.diagnostics, null);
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
                );
                return {ok: false, code: 'ERR_RESOURCE_CONFLICT', document: structuredClone(state.document)};
            }
            const saved = options.workflow.save(
                {...actual, bodyDsl: document.draftSource},
                {expectedRevision: document.persistedRevision},
            );
            if (saved.kind !== 'checkpoint') {throw new Error('checkpoint save returned wrong artifact kind');}
            state.originalCheckpoint = structuredClone(saved);
            state.document = checkpointDocument(options.workflow, documentId, document.kind, saved);
            document = state.document;
            return {ok: true, document: structuredClone(document)};
        },
        rename: (documentId, newName) => {
            const state = requireOpen(open, documentId);
            const document = state.document;
            if (newName === document.name) {
                return {ok: true, document: structuredClone(document), referencesChanged: 0, artifactsChanged: 0};
            }
            const sameResource = [...open.entries()].filter(([, candidate]) =>
                candidate.document.kind === document.kind && candidate.document.name === document.name);
            if (sameResource.some(([, candidate]) => candidate.document.dirty)) {
                return {ok: false, code: 'ERR_RESOURCE_DIRTY', document: structuredClone(document)};
            }
            let result;
            try {
                result = refactorResourceName(options.workflow, {
                    kind: document.kind,
                    from: document.name,
                    to: newName,
                    expectedRevision: document.persistedRevision,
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
            for (const [id] of sameResource) {
                const renamedDocument = result.artifact.kind === 'checkpoint'
                    ? checkpointDocument(options.workflow, id, document.kind as 'procedure' | 'recovery', result.artifact)
                    : result.artifact.kind === 'entity_rules'
                        ? pageKnowledgeDocument(options.workflow, id, result.artifact)
                        : (() => {throw new Error('resource refactor returned an invalid artifact kind');})();
                open.set(id, {
                    document: renamedDocument,
                    ...(result.artifact.kind === 'checkpoint'
                        ? {originalCheckpoint: structuredClone(result.artifact)}
                        : {}),
                });
            }
            for (const [id, candidate] of open) {
                if (sameResource.some(([sourceId]) => sourceId === id) || candidate.document.dirty) {continue;}
                try {reload(id);} catch { /* vanished unrelated resource remains stale until explicit refresh */ }
            }
            return {
                ok: true,
                document: structuredClone(requireOpen(open, documentId).document),
                referencesChanged: result.referencesChanged,
                artifactsChanged: result.artifactsChanged,
            };
        },
        reload,
        close: (documentId, closeOptions) => {
            const state = requireOpen(open, documentId);
            if (state.document.dirty && closeOptions?.discardChanges !== true) {
                return {ok: false, code: 'ERR_RESOURCE_DIRTY'};
            }
            open.delete(documentId);
            return {ok: true};
        },
    };
};
