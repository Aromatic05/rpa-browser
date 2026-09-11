/**
 * Program document contract (AgentProductUI §5-§6, WorkbenchInfrastructure §5.2).
 *
 * The Script tab is an editor host over this contract: the Automation DSL
 * Source is the canonical Build state, and every Agent/user modification is a
 * source-level change validated through the compile pipeline. This module is
 * types + pure state transitions only; the hypervisor wires a real
 * `ProgramDocumentService` (backed by `dsl.get/save/validate/run` + revision
 * CAS) when the backend document API lands. Until then the shell uses
 * `unavailableProgramDocuments`, which advertises `available: false` so the
 * Script tab renders its minimal empty state truthfully instead of faking an
 * editor. Untitled buffers use a separate Workbench draft API and never become
 * Workflow artifacts until an explicit named Save succeeds.
 */

/** A compile diagnostic anchored to a source position when known. */
export type ProgramDiagnostic = {
    severity: 'error' | 'warning';
    message: string;
    line?: number;
    column?: number;
};

export type ProgramSourceHash = `sha256:${string}`;

export type ProgramAnalysis = Readonly<{
    sourceHash: ProgramSourceHash;
    executable: boolean;
    diagnostics: readonly ProgramDiagnostic[];
}>;

/** Editor buffer state for one open Automation (or an unsaved draft). */
export type ProgramDocumentState = {
    /** Persisted automation name; undefined while the document is an unsaved draft. */
    automationName?: string;
    /** Current editor buffer. */
    source: string;
    /** Last persisted source; the buffer is dirty when it diverges. */
    savedSource: string;
    /** Opaque backend revision of `savedSource`, used for expected-revision saves. */
    revision?: string;
    analysis: ProgramAnalysis | null;
};

export const isProgramDirty = (state: ProgramDocumentState): boolean => state.source !== state.savedSource;

/**
 * Editor-facing document service. Every operation is explicit; saving is never
 * implicit (I18). Implementations must reject a save whose expected revision
 * no longer matches instead of silently overwriting (spec §6.2).
 */
export type ProgramDocumentService = {
    /** False when no backend document API is wired yet. */
    readonly available: boolean;
    openProgram(name: string): Promise<ProgramDocumentState>;
    createDraft(): ProgramDocumentState;
    loadDraft(): Promise<ProgramDocumentState>;
    updateDraft(source: string): Promise<ProgramDocumentState>;
    discardDraft(): Promise<ProgramDocumentState>;
    validateProgram(source: string): Promise<ProgramAnalysis>;
    saveProgram(document: ProgramDocumentState, name?: string): Promise<ProgramDocumentState>;
};

const unavailable = (): Promise<never> =>
    Promise.reject(new Error('Program document service is not connected.'));

/** Default service used until the hypervisor wires the real document API. */
export const unavailableProgramDocuments = (): ProgramDocumentService => ({
    available: false,
    openProgram: unavailable,
    createDraft: () => ({source: '', savedSource: '', analysis: null}),
    loadDraft: () => Promise.resolve(createDraftDocument()),
    updateDraft: (source) => Promise.resolve({...createDraftDocument(), source}),
    discardDraft: () => Promise.resolve(createDraftDocument()),
    validateProgram: unavailable,
    saveProgram: unavailable,
});

/** Apply an edit to the buffer; validation state resets until re-validated. */
export const applySourceEdit = (state: ProgramDocumentState, source: string): ProgramDocumentState => {
    if (source === state.source) {
        return state;
    }
    return {...state, source, analysis: null};
};

export const createDraftDocument = (): ProgramDocumentState => ({
    source: '',
    savedSource: '',
    analysis: null,
});
