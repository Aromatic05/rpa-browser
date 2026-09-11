import {createHash} from 'node:crypto';
import {DslError, DslValidationError} from '@rpa/script/syntax';
import type {DslDiagnostic} from '@rpa/script/syntax';
import {workflowArtifactRevision, type WorkflowDsl} from '@rpa/workflow/artifact';
import {type Workflow} from '@rpa/workflow/storage';
import {saveWorkflowDsl} from '@rpa/executor/language';
import {createDslResolveResolver, type DslEntityRulesResolver} from '@rpa/executor/language';
import {validateDslSource} from '@rpa/executor/language';
import {validateDslCheckpointGraph} from '@rpa/executor/language';
import type {CheckpointProvider} from '@rpa/script/checkpoint';
import type {StepResolve} from '@rpa/script/steps';
import {WorkflowError} from '@rpa/workflow/storage';
import {createWorkbenchDraftStorage, type WorkbenchDraftStorage} from '../draft';
import type {
    ProgramAnalysis,
    ProgramCloseResult,
    ProgramCreateInput,
    ProgramDocument,
    ProgramListItem,
    ProgramSaveResult,
    ProgramValidationResult,
} from './contracts';

export type ProgramDocumentServiceOptions = Readonly<{
    workflow: Workflow;
    checkpointProvider: CheckpointProvider;
    entityRulesResolver?: DslEntityRulesResolver;
    dataDir?: string;
    draftStorage?: WorkbenchDraftStorage;
}>;

export type ProgramDocumentService = Readonly<{
    list: () => readonly ProgramListItem[];
    open: (programName: string) => ProgramDocument;
    create: (input: ProgramCreateInput) => ProgramDocument;
    read: (documentId: string) => ProgramDocument;
    updateDraft: (documentId: string, source: string) => ProgramDocument;
    validate: (documentId: string) => ProgramValidationResult;
    validateSource: (source: string, programName?: string) => ProgramAnalysis;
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

type PersistedProgramDraft = Readonly<{
    schema: 'rpa.workbench.program-draft';
    version: 1;
    workflowName: string;
    programName: string;
    persistedRevision: string;
    persistedSource: string;
    draftSource: string;
    stepResolves: Record<string, StepResolve>;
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
    const draftStorage = options.draftStorage ?? createWorkbenchDraftStorage({
        workspace: workflow.name,
        dataDir: options.dataDir,
    });

    const documentIdFor = (name: string): string => `${workflow.name}:program:${name}`;
    const draftKeyFor = (name: string): string => `program:${name}`;
    const parsePersistedDraft = (name: string, value: unknown): PersistedProgramDraft | null => {
        if (value === null) {return null;}
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new ProgramDocumentError(`invalid persisted program draft: ${name}`, 'ERR_PROGRAM_DRAFT_CORRUPT');
        }
        const record = value as Record<string, unknown>;
        if (record.schema !== 'rpa.workbench.program-draft'
            || record.version !== 1
            || record.workflowName !== workflow.name
            || record.programName !== name
            || typeof record.persistedRevision !== 'string'
            || typeof record.persistedSource !== 'string'
            || typeof record.draftSource !== 'string'
            || !record.stepResolves
            || typeof record.stepResolves !== 'object'
            || Array.isArray(record.stepResolves)) {
            throw new ProgramDocumentError(`invalid persisted program draft: ${name}`, 'ERR_PROGRAM_DRAFT_CORRUPT');
        }
        return structuredClone(record) as PersistedProgramDraft;
    };
    const persistDraft = (record: DraftRecord): void => {
        if (!record.document.dirty) {
            draftStorage.delete(draftKeyFor(record.document.programName));
            return;
        }
        const persisted: PersistedProgramDraft = {
            schema: 'rpa.workbench.program-draft',
            version: 1,
            workflowName: workflow.name,
            programName: record.document.programName,
            persistedRevision: record.document.persistedRevision,
            persistedSource: record.persistedSource,
            draftSource: record.document.draftSource,
            stepResolves: structuredClone(record.stepResolves),
        };
        draftStorage.save(draftKeyFor(record.document.programName), persisted);
    };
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
        analysis: null,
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
        const durable = parsePersistedDraft(programName, draftStorage.load(draftKeyFor(programName)));
        const record: DraftRecord = durable && durable.draftSource !== durable.persistedSource
            ? {
                document: {
                    ...makeDocument(dsl),
                    persistedRevision: durable.persistedRevision,
                    draftSource: durable.draftSource,
                    dirty: true,
                },
                stepResolves: structuredClone(durable.stepResolves),
                persistedSource: durable.persistedSource,
            }
            : {document: makeDocument(dsl), stepResolves: structuredClone(dsl.stepResolves), persistedSource: dsl.content};
        if (durable && durable.draftSource === durable.persistedSource) {draftStorage.delete(draftKeyFor(programName));}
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
        draftStorage.delete(draftKeyFor(saved.name));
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
            analysis: null,
            saveConflict: null,
        };
        persistDraft(record);
        return snapshot(record);
    };

    const validate = (documentId: string): ProgramValidationResult => {
        const record = requireOpen(documentId);
        const analysis = analyzeSource(
            record.document.draftSource,
            record.document.programName,
            record.stepResolves,
            options,
        );
        record.document = {...record.document, analysis};
        return {analysis: structuredClone(analysis), document: snapshot(record)};
    };

    const validateDraftSource = (source: string, programName = 'draft'): ProgramAnalysis => {
        if (typeof source !== 'string') {
            throw new ProgramDocumentError('draft source must be a string', 'ERR_BAD_ARGS');
        }
        return analyzeSource(source, programName, {}, options);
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
            record.stepResolves = structuredClone(saved.stepResolves);
            draftStorage.delete(draftKeyFor(saved.name));
            return {ok: true, document: snapshot(record)};
        } catch (error) {
            if (error instanceof DslError) {
                const diagnostics = error instanceof DslValidationError
                    ? structuredClone(error.diagnostics) as DslDiagnostic[]
                    : [{code: error.code, message: error.message}];
                const analysis = programAnalysis(record.document.draftSource, diagnostics);
                record.document = {...record.document, analysis};
                return {ok: false, reason: 'validation', analysis, document: snapshot(record)};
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
        if (closeOptions.discardChanges === true || !record.document.dirty) {
            draftStorage.delete(draftKeyFor(record.document.programName));
        }
        drafts.delete(documentId);
        return {ok: true, document: closed};
    };

    const reload = (documentId: string): ProgramDocument => {
        const record = requireOpen(documentId);
        const dsl = requireDsl(record.document.programName);
        record.document = makeDocument(dsl);
        record.stepResolves = structuredClone(dsl.stepResolves);
        record.persistedSource = dsl.content;
        draftStorage.delete(draftKeyFor(record.document.programName));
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

const programAnalysis = (source: string, diagnostics: readonly DslDiagnostic[]): ProgramAnalysis => Object.freeze({
    sourceHash: `sha256:${createHash('sha256').update(source, 'utf8').digest('hex')}`,
    executable: diagnostics.length === 0,
    diagnostics: Object.freeze(structuredClone([...diagnostics])),
});

const analyzeSource = (
    source: string,
    name: string,
    stepResolves: Record<string, StepResolve>,
    options: ProgramDocumentServiceOptions,
): ProgramAnalysis => {
    const resolveResolver = createDslResolveResolver(options.workflow, new Map([[name, stepResolves]]));
    let validation: {diagnostics: DslDiagnostic[]};
    try {
        validation = validateDslSource(source, options.entityRulesResolver, resolveResolver);
    } catch (error) {
        if (error instanceof DslError) {
            return programAnalysis(source, [{code: error.code, message: error.message}]);
        }
        throw error;
    }
    if (validation.diagnostics.length > 0) {return programAnalysis(source, validation.diagnostics);}
    const diagnostics = [
        ...validation.diagnostics,
        ...validateDslCheckpointGraph(source, options.checkpointProvider, {
            validateBody: ({checkpoint, source: bodySource, stepResolves: bodyResolves}) => validateDslSource(
                bodySource,
                options.entityRulesResolver,
                createDslResolveResolver(options.workflow, new Map([[checkpoint.id, bodyResolves]])),
            ).diagnostics,
        }),
    ];
    return programAnalysis(source, diagnostics);
};
