import type {BackendProgramAnalysis, BackendProgramDocument, WorkbenchBackendClient} from '../shared/product_transport.js';
import {
    createDraftDocument,
    type ProgramAnalysis,
    type ProgramDiagnostic,
    type ProgramDocumentService,
    type ProgramDocumentState,
} from "@rpa/ex-workbench/shell";

const diagnosticsFrom = (
    diagnostics: readonly Readonly<{code: string; message: string; path?: string}>[],
): ProgramDiagnostic[] => diagnostics.map((diagnostic) => ({
    severity: 'error',
    message: diagnostic.path ? `${diagnostic.message} (${diagnostic.path})` : diagnostic.message,
}));

const analysisFrom = (analysis: BackendProgramAnalysis): ProgramAnalysis => ({
    sourceHash: analysis.sourceHash,
    executable: analysis.executable,
    diagnostics: diagnosticsFrom(analysis.diagnostics),
});

const stateFrom = (document: BackendProgramDocument): ProgramDocumentState => ({
    automationName: document.programName,
    source: document.draftSource,
    savedSource: document.dirty ? '' : document.draftSource,
    revision: document.persistedRevision,
    analysis: document.analysis ? analysisFrom(document.analysis) : null,
});

/**
 * Adapts the persistent Workbench Program document API to the Script editor.
 * Named Automation typing stays local until explicit Save. Untitled Script
 * edits use the Workbench draft API so the buffer survives extension/backend
 * reconstruction without creating a Workflow artifact.
 */
export const createWorkbenchProgramDocuments = (
    workbench: WorkbenchBackendClient,
    options: Readonly<{onProgramSaved?: () => void | Promise<void>}> = {},
): ProgramDocumentService => {
    const documentIds = new Map<string, string>();
    let draftQueue: Promise<void> = Promise.resolve();
    const queueDraft = <T>(operation: () => Promise<T>): Promise<T> => {
        const result = draftQueue.then(operation, operation);
        draftQueue = result.then(() => undefined, () => undefined);
        return result;
    };
    const draftState = (source: string): ProgramDocumentState => ({
        source,
        savedSource: '',
        analysis: null,
    });
    const notifyProgramSaved = async (): Promise<void> => {
        try {
            await options.onProgramSaved?.();
        } catch {
            // The Program commit is authoritative. A failed Library refresh must
            // not turn an already-committed Save into a false editor failure.
        }
    };

    return {
        available: true,
        openProgram: async (name) => {
            const document = await workbench.programOpen(name);
            documentIds.set(document.programName, document.documentId);
            return stateFrom(document);
        },
        createDraft: createDraftDocument,
        loadDraft: async () => {
            const draft = await queueDraft(() => workbench.programDraftGet());
            return draftState(draft.source);
        },
        updateDraft: async (source) => {
            const draft = await queueDraft(() => workbench.programDraftUpdate(source));
            return draftState(draft.source);
        },
        discardDraft: async () => {
            const draft = await queueDraft(() => workbench.programDraftDiscard());
            return draftState(draft.source);
        },
        validateProgram: async (source) => {
            const result = await workbench.programValidateSource(source);
            return analysisFrom(result);
        },
        saveProgram: async (document, requestedName) => {
            const name = document.automationName ?? requestedName?.trim();
            if (!name) {throw new Error('Automation name is required before saving.');}

            if (!document.automationName) {
                const created = await workbench.programCreate(name, document.source);
                documentIds.set(created.programName, created.documentId);
                try {
                    await queueDraft(() => workbench.programDraftDiscard());
                } catch {
                    // The committed Program is authoritative after create succeeds.
                    // A stale Untitled draft is safer than reporting Save failure
                    // after the named artifact has already been committed.
                }
                await notifyProgramSaved();
                return stateFrom(created);
            }

            let documentId = documentIds.get(document.automationName);
            if (!documentId) {
                const opened = await workbench.programOpen(document.automationName);
                documentId = opened.documentId;
                documentIds.set(opened.programName, opened.documentId);
            }
            await workbench.programUpdateDraft(documentId, document.source);
            const saved = await workbench.programSave(documentId, document.revision);
            if (!saved.ok) {
                if (saved.reason === 'validation') {
                    const messages = diagnosticsFrom(saved.analysis.diagnostics).map((diagnostic) => diagnostic.message);
                    throw new Error(messages[0] ?? 'Automation validation failed.');
                }
                throw new Error('Automation changed outside this editor. Reload it before saving again.');
            }
            documentIds.set(saved.document.programName, saved.document.documentId);
            await notifyProgramSaved();
            return stateFrom(saved.document);
        },
    };
};
