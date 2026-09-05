import type {WorkbenchBackendClient} from '../shared/product_transport.js';
import {
    createDraftDocument,
    type ProgramDiagnostic,
    type ProgramDocumentService,
    type ProgramDocumentState,
} from '../product/model/programDocument.js';

const diagnosticsFrom = (
    diagnostics: readonly Readonly<{code: string; message: string; path?: string}>[],
): ProgramDiagnostic[] => diagnostics.map((diagnostic) => ({
    severity: 'error',
    message: diagnostic.path ? `${diagnostic.message} (${diagnostic.path})` : diagnostic.message,
}));

const stateFrom = (document: Readonly<{
    programName: string;
    persistedRevision: string;
    draftSource: string;
    dirty: boolean;
    diagnostics: readonly Readonly<{code: string; message: string; path?: string}>[];
}>): ProgramDocumentState => ({
    automationName: document.programName,
    source: document.draftSource,
    savedSource: document.dirty ? '' : document.draftSource,
    revision: document.persistedRevision,
    compileState: document.diagnostics.length > 0 ? 'invalid' : 'idle',
    diagnostics: diagnosticsFrom(document.diagnostics),
});

/**
 * Adapts the persistent Workbench Program document API to the Script editor.
 * The editor buffer stays local: typing never calls updateDraft/save. Validation
 * is a pure compile request; persistence happens only from explicit Save.
 */
export const createWorkbenchProgramDocuments = (
    workbench: WorkbenchBackendClient,
): ProgramDocumentService => {
    const documentIds = new Map<string, string>();

    return {
        available: true,
        openProgram: async (name) => {
            const document = await workbench.programOpen(name);
            documentIds.set(document.programName, document.documentId);
            return stateFrom(document);
        },
        createDraft: createDraftDocument,
        validateProgram: async (source) => {
            const result = await workbench.programValidateSource(source);
            return diagnosticsFrom(result.diagnostics);
        },
        saveProgram: async (document, requestedName) => {
            const name = document.automationName ?? requestedName?.trim();
            if (!name) {throw new Error('Automation name is required before saving.');}

            if (!document.automationName) {
                const created = await workbench.programCreate(name, document.source);
                documentIds.set(created.programName, created.documentId);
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
                    const messages = diagnosticsFrom(saved.diagnostics).map((diagnostic) => diagnostic.message);
                    throw new Error(messages[0] ?? 'Automation validation failed.');
                }
                throw new Error('Automation changed outside this editor. Reload it before saving again.');
            }
            documentIds.set(saved.document.programName, saved.document.documentId);
            return stateFrom(saved.document);
        },
    };
};
