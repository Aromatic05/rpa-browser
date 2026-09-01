import {DslError, DslValidationError} from '../../../program/dsl/diagnostics';
import type {DslDiagnostic} from '../../../program/dsl/diagnostics';
import {workflowArtifactRevision, type Workflow, type WorkflowDsl} from '../../../automation/workflow';
import {saveWorkflowDsl} from '../../../automation/dsl/save';
import {
    createDslResolveResolver,
    type DslEntityRulesResolver,
} from '../../../automation/dsl/link';
import {validateDslSource} from '../../../automation/dsl/runtime';
import {validateDslCheckpointGraph} from '../../../automation/dsl/validate';
import type {DslCheckpointProvider} from '../../../automation/dsl/emit';
import type {StepResolve} from '../../../automation/runner/steps/types';
import {WorkflowError} from '../../../automation/workflow/errors';
import type {
    ProgramCloseResult,
    ProgramCreateInput,
    ProgramDocument,
    ProgramListItem,
    ProgramSaveResult,
    ProgramSourceValidation,
    ProgramValidationResult,
} from './contracts';

export type ProgramDocumentServiceOptions = Readonly<{
    workflow: Workflow;
    checkpointProvider: DslCheckpointProvider;
    entityRulesResolver?: DslEntityRulesResolver;
}>;

export type ProgramDocumentService = Readonly<{
    list: () => readonly ProgramListItem[];
    open: (programName: string) => ProgramDocument;
    create: (input: ProgramCreateInput) => ProgramDocument;
    read: (documentId: string) => ProgramDocument;
    updateDraft: (documentId: string, source: string) => ProgramDocument;
    validate: (documentId: string) => ProgramValidationResult;
    validateSource: (source: string, programName?: string) => ProgramSourceValidation;
    save: (documentId: string, options?: {expectedRevision?: string | null}) => ProgramSaveResult;
    close: (documentId: string, options?: {discardChanges?: boolean}) => ProgramCloseResult;
    reload: (documentId: string) => ProgramDocument;
    listPrograms: () => readonly ProgramListItem[];
    openProgram: (programName: string) => ProgramDocument;
    createProgram: (input: ProgramCreateInput) => ProgramDocument;
    updateProgramDraft: (documentId: string, source: string) => ProgramDocument;
    validateProgram: (documentId: string) => ProgramValidationResult;
    saveProgram: (documentId: string, options?: {expectedRevision?: string | null}) => ProgramSaveResult;
    closeProgram: (documentId: string, options?: {discardChanges?: boolean}) => ProgramCloseResult;
    reloadProgram: (documentId: string) => ProgramDocument;
}>;

type DraftRecord = {
    document: ProgramDocument;
    stepResolves: Record<string, StepResolve>;
    persistedSource: string;
};

export class ProgramDocumentError extends Error {
    readonly code: string;

    constructor(message: string, code: string) {
        super(message);
        this.name = 'ProgramDocumentError';
        this.code = code;
    }
}

const DSL_DUMMY = {kind: 'dsl' as const};

export const createProgramDocumentService = (
    options: ProgramDocumentServiceOptions,
): ProgramDocumentService => {
    const drafts = new Map<string, DraftRecord>();
    const {workflow} = options;

    const documentIdFor = (name: string): string => `${workflow.name}:program:${name}`;
    const requireDsl = (name: string): WorkflowDsl => {
        const value = workflow.get(name, DSL_DUMMY);
        if (value?.kind !== 'dsl') {
            throw new ProgramDocumentError(`program not found: ${name}`, 'ERR_NOT_FOUND');
        }
        return value;
    };
    const requireOpen = (documentId: string): DraftRecord => {
        const record = drafts.get(documentId);
        if (record?.document.lifecycle !== 'open') {
            throw new ProgramDocumentError(`program document not found: ${documentId}`, 'ERR_NOT_FOUND');
        }
        return record;
    };
    const snapshot = (record: DraftRecord): ProgramDocument => structuredClone(record.document);
    const makeDocument = (dsl: WorkflowDsl): ProgramDocument => ({
        documentId: documentIdFor(dsl.name),
        workflowName: workflow.name,
        programName: dsl.name,
        persistedRevision: workflowArtifactRevision(dsl),
        draftSource: dsl.content,
        dirty: false,
        diagnostics: [],
        saveConflict: null,
        lifecycle: 'open',
    });

    const list = (): readonly ProgramListItem[] => workflow.list(DSL_DUMMY).flatMap((item): ProgramListItem[] => {
        const dsl = workflow.get(item.name, DSL_DUMMY);
        if (dsl?.kind !== 'dsl') {return [];}
        return [{
            name: item.name,
            title: item.title,
            summary: item.summary,
            artifactRevision: workflowArtifactRevision(dsl),
            updatedAt: item.updatedAt,
        }];
    });

    const open = (programName: string): ProgramDocument => {
        const dsl = requireDsl(programName);
        const id = documentIdFor(programName);
        const existing = drafts.get(id);
        if (existing?.document.lifecycle === 'open') {return snapshot(existing);}
        const record = {document: makeDocument(dsl), stepResolves: structuredClone(dsl.stepResolves), persistedSource: dsl.content};
        drafts.set(id, record);
        return snapshot(record);
    };

    const create = (input: ProgramCreateInput): ProgramDocument => {
        const source = input.source ?? '';
        const stepResolves = structuredClone(input.stepResolves ?? {});
        const saved = saveWorkflowDsl({
            workflow,
            checkpointProvider: options.checkpointProvider,
            entityRulesResolver: options.entityRulesResolver,
            dslName: input.name,
            content: source,
            stepResolves,
            expectedRevision: null,
        });
        const record = {document: makeDocument(saved), stepResolves: structuredClone(saved.stepResolves), persistedSource: saved.content};
        drafts.set(documentIdFor(saved.name), record);
        return snapshot(record);
    };

    const read = (documentId: string): ProgramDocument => snapshot(requireOpen(documentId));

    const updateDraft = (documentId: string, source: string): ProgramDocument => {
        if (typeof source !== 'string') {
            throw new ProgramDocumentError('draft source must be a string', 'ERR_BAD_ARGS');
        }
        const record = requireOpen(documentId);
        record.document = {
            ...record.document,
            draftSource: source,
            dirty: source !== record.persistedSource,
            diagnostics: [],
            saveConflict: null,
        };
        return snapshot(record);
    };

    const validate = (documentId: string): ProgramValidationResult => {
        const record = requireOpen(documentId);
        const diagnostics = validateSource(
            record.document.draftSource,
            record.document.programName,
            record.stepResolves,
            options,
        );
        record.document = {...record.document, diagnostics};
        return {valid: diagnostics.length === 0, diagnostics: structuredClone(diagnostics), document: snapshot(record)};
    };

    const validateDraftSource = (source: string, programName = 'draft'): ProgramSourceValidation => {
        if (typeof source !== 'string') {
            throw new ProgramDocumentError('draft source must be a string', 'ERR_BAD_ARGS');
        }
        const diagnostics = validateSource(source, programName, {}, options);
        return {valid: diagnostics.length === 0, diagnostics: structuredClone(diagnostics)};
    };

    const save = (documentId: string, saveOptions: {expectedRevision?: string | null} = {}): ProgramSaveResult => {
        const record = requireOpen(documentId);
        const expectedRevision = saveOptions.expectedRevision === undefined
            ? record.document.persistedRevision
            : saveOptions.expectedRevision;
        if (expectedRevision !== null && (typeof expectedRevision !== 'string' || expectedRevision.length === 0)) {
            throw new ProgramDocumentError('expectedRevision must be a non-empty string or null', 'ERR_BAD_ARGS');
        }
        try {
            const saved = saveWorkflowDsl({
                workflow,
                checkpointProvider: options.checkpointProvider,
                entityRulesResolver: options.entityRulesResolver,
                dslName: record.document.programName,
                content: record.document.draftSource,
                stepResolves: record.stepResolves,
                expectedRevision,
            });
            record.document = makeDocument(saved);
            record.persistedSource = saved.content;
            return {ok: true, document: snapshot(record)};
        } catch (error) {
            if (error instanceof DslError) {
                const diagnostics = error instanceof DslValidationError
                    ? structuredClone(error.diagnostics) as DslDiagnostic[]
                    : [{code: error.code, message: error.message}];
                record.document = {...record.document, diagnostics};
                return {ok: false, reason: 'validation', diagnostics, document: snapshot(record)};
            }
            if (error instanceof WorkflowError && error.code === 'ERR_CONFLICT') {
                const current = workflow.get(record.document.programName, DSL_DUMMY);
                const conflict = {
                    expectedRevision,
                    actualRevision: current?.kind === 'dsl' ? workflowArtifactRevision(current) : null,
                };
                record.document = {...record.document, saveConflict: conflict};
                return {ok: false, reason: 'conflict', conflict, document: snapshot(record)};
            }
            throw error;
        }
    };

    const close = (documentId: string, closeOptions: {discardChanges?: boolean} = {}): ProgramCloseResult => {
        const record = requireOpen(documentId);
        if (record.document.dirty && closeOptions.discardChanges !== true) {
            return {ok: false, reason: 'dirty', document: snapshot(record)};
        }
        const closed = {...record.document, lifecycle: 'closed' as const};
        drafts.delete(documentId);
        return {ok: true, document: closed};
    };

    const reload = (documentId: string): ProgramDocument => {
        const record = requireOpen(documentId);
        const dsl = requireDsl(record.document.programName);
        record.document = makeDocument(dsl);
        record.stepResolves = structuredClone(dsl.stepResolves);
        record.persistedSource = dsl.content;
        return snapshot(record);
    };

    return {
        list, open, create, read, updateDraft, validate, validateSource: validateDraftSource, save, close, reload,
        listPrograms: list,
        openProgram: open,
        createProgram: create,
        updateProgramDraft: updateDraft,
        validateProgram: validate,
        saveProgram: save,
        closeProgram: close,
        reloadProgram: reload,
    };
};

const validateSource = (
    source: string,
    name: string,
    stepResolves: Record<string, StepResolve>,
    options: ProgramDocumentServiceOptions,
): DslDiagnostic[] => {
    const resolveResolver = createDslResolveResolver(options.workflow, new Map([[name, stepResolves]]));
    let validation: {diagnostics: DslDiagnostic[]};
    try {
        validation = validateDslSource(source, options.entityRulesResolver, resolveResolver);
    } catch (error) {
        if (error instanceof DslError) {
            return [{code: error.code, message: error.message}];
        }
        throw error;
    }
    if (validation.diagnostics.length > 0) {return [...validation.diagnostics];}
    return [
        ...validation.diagnostics,
        ...validateDslCheckpointGraph(source, options.checkpointProvider, {
            validateBody: ({checkpoint, source: bodySource, stepResolves: bodyResolves}) => validateDslSource(
                bodySource,
                options.entityRulesResolver,
                createDslResolveResolver(options.workflow, new Map([[checkpoint.id, bodyResolves]])),
            ).diagnostics,
        }),
    ];
};
