import type {DslDiagnostic} from '../../../program/dsl/diagnostics';
import type {StepResolve} from '../../../automation/runner/steps/types';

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
    diagnostics: readonly DslDiagnostic[];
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

export type ProgramSourceValidation = Readonly<{valid: boolean; diagnostics: readonly DslDiagnostic[]}>;

export type ProgramValidationResult = Readonly<{
    valid: boolean;
    diagnostics: readonly DslDiagnostic[];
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
        diagnostics: readonly DslDiagnostic[];
    }>;

export type ProgramCloseResult =
    | Readonly<{ok: true; document: ProgramDocument}>
    | Readonly<{ok: false; reason: 'dirty'; document: ProgramDocument}>;
