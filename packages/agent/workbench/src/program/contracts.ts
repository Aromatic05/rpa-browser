import type {DslDiagnostic} from '@rpa/script/syntax';
import type {StepResolve} from '@rpa/script/steps';

export type ProgramDocumentLifecycle = 'open' | 'closed';

export type ProgramSaveConflict = Readonly<{
    expectedRevision: string | null | undefined;
    actualRevision: string | null;
}>;

export type ProgramDocument = Readonly<{
    documentId: string;
    workflowName: string;
    programName: string;
    persistedRevision: string;
    draftSource: string;
    dirty: boolean;
    analysis: ProgramAnalysis | null;
    saveConflict: ProgramSaveConflict | null;
    lifecycle: ProgramDocumentLifecycle;
}>;

export type ProgramListItem = Readonly<{
    name: string;
    title: string;
    summary: string;
    artifactRevision: string;
    updatedAt?: number;
}>;

export type ProgramCreateInput = Readonly<{
    name: string;
    source?: string;
    stepResolves?: Record<string, StepResolve>;
}>;

export type ProgramSourceHash = `sha256:${string}`;

export type ProgramAnalysis = Readonly<{
    sourceHash: ProgramSourceHash;
    executable: boolean;
    diagnostics: readonly DslDiagnostic[];
}>;

export type ProgramValidationResult = Readonly<{
    analysis: ProgramAnalysis;
    document: ProgramDocument;
}>;

export type ProgramSaveResult =
    | Readonly<{ok: true; document: ProgramDocument}>
    | Readonly<{
        ok: false;
        reason: 'conflict';
        document: ProgramDocument;
        conflict: ProgramSaveConflict;
    }>
    | Readonly<{
        ok: false;
        reason: 'validation';
        document: ProgramDocument;
        analysis: ProgramAnalysis;
    }>;

export type ProgramCloseResult =
    | Readonly<{ok: true; document: ProgramDocument}>
    | Readonly<{ok: false; reason: 'dirty'; document: ProgramDocument}>;
