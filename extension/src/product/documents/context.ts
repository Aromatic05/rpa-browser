/**
 * Shared context handed to every Workbench document renderer. Documents are
 * projection-only views over the sanitized `WorkspaceProductView` plus the
 * local workbench state; every mutation goes through the typed `actions`
 * (which the shell maps onto the legacy `CommandPort`) — documents never call
 * backend RPCs directly.
 */
import type { CommandPort, WorkspaceProductView } from '../model/contracts.js';
import type { ResourceKind, WorkbenchDocumentsState } from '../model/documents.js';
import type { ProgramDocumentService, ProgramDocumentState } from '../model/programDocument.js';
import type { WorkbenchChatDocument } from '../model/workbenchDocuments.js';
import type { WorkbenchResourceDocument } from '../model/workbenchDocuments.js';
import type { UiState } from '../components/common.js';
import type { RpaLanguageService } from '../language/contracts.js';

/**
 * Persistent Chat document state. `disabled` means no Workbench document
 * service is wired and the Chat tab falls back to the legacy task-timeline
 * projection.
 */
export type WorkbenchChatState =
    | Readonly<{ status: 'disabled' }>
    | Readonly<{ status: 'loading' }>
    | Readonly<{ status: 'ready'; chat: WorkbenchChatDocument }>
    | Readonly<{ status: 'error'; message: string }>;

export type WorkbenchResourceState =
    | Readonly<{status: 'loading'}>
    | Readonly<{status: 'ready'; document: WorkbenchResourceDocument; savedSource?: string; busy: 'validating' | 'saving' | 'reloading' | null; error?: string}>
    | Readonly<{status: 'error'; message: string}>;

export type WorkbenchActions = {
    activateDocument(id: string): void;
    closeDocument(id: string): void;
    togglePin(id: string): void;
    openPalette(): void;
    closePalette(): void;
    openAutomation(name: string): void;
    openResource(kind: ResourceKind, name: string): void;
    editResourceSource(id: string, source: string): void;
    validateResource(id: string): void;
    saveResource(id: string): void;
    validateResourceDraft(id: string, source: string): Promise<WorkbenchResourceDocument | null>;
    saveResourceDraft(id: string, source: string): Promise<WorkbenchResourceDocument | null>;
    reloadResource(id: string): void;
    openRecentRun(taskId: string): void;
    editScriptSource(source: string): void;
    validateScript(): void;
    saveScript(): void;
    /** Reload the persisted source for a saved automation, discarding edits. */
    reloadScript(): void;
    discardScriptDraft(): void;
    createDraft(): void;
    runAutomation(name: string): void;
    replayDemonstration(name: string): void;
    /** Real Run controls; each goes through the Workbench document service. */
    pauseRun(runId: string): void;
    resumeRun(runId: string): void;
    stopRun(runId: string): void;
    /** Start a NEW run from the failed run's automation name + pinned revision. */
    retryRun(runId: string): void;
    revealEntity(revealTarget: string, mode: 'hover' | 'reveal'): void;
};

export type DocumentContext = {
    view: WorkspaceProductView;
    commands: CommandPort;
    ui: UiState;
    now: () => number;
    rerender: () => void;
    documents: WorkbenchDocumentsState;
    /** The open Script editor buffer, if any. */
    script: ProgramDocumentState | null;
    programDocuments: ProgramDocumentService;
    languageService?: Promise<RpaLanguageService>;
    scriptBusy: 'saving' | 'validating' | 'reloading' | null;
    scriptError: string | null;
    /** Persistent Chat document state (disabled → legacy projection). */
    workbenchChat: WorkbenchChatState;
    resourceDocuments: ReadonlyMap<string, WorkbenchResourceState>;
    entityNotice: string | null;
    actions: WorkbenchActions;
};
