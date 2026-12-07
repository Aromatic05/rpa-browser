/**
 * Shared context handed to every Workbench document renderer. Documents are
 * projection-only views over the sanitized `WorkspaceProductView` plus the
 * local workbench state; every mutation goes through the typed `actions`
 * (which the shell maps onto the legacy `CommandPort`) — documents never call
 * backend RPCs directly.
 */
import type { AgentTaskView, CommandPort, WorkspaceProductView } from "../contracts/product";
import type { ResourceKind, WorkbenchDocumentsState } from './documents.js';
import type { ProgramDocumentService, ProgramDocumentState } from './programDocument.js';
import type { WorkbenchActiveTurn, WorkbenchAutomationRun, WorkbenchChatDocument, WorkbenchChatSummary } from './workbenchDocuments.js';
import type { WorkbenchResourceDocument } from './workbenchDocuments.js';
import type { UiState } from "../ui/common";
import type { RpaLanguageService } from "../contracts/language";
import type {ChatTurnMachine} from './chatMachine.js';
import type {WorkbenchKeybindings} from './keybindings.js';
import type {SourceEditorCommand} from './sourceEditor.js';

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
    | Readonly<{status: 'ready'; document: WorkbenchResourceDocument; savedSource?: string; busy: 'validating' | 'saving' | 'reloading' | 'renaming' | null; error?: string}>
    | Readonly<{status: 'error'; message: string}>;

export type WorkbenchRunMutationOperation = 'pause' | 'resume' | 'stepInto' | 'stepOver' | 'stepOut' | 'approve' | 'deny' | 'restart' | 'stop' | 'retry';
export type WorkbenchRunMutationState = Readonly<{
    operation: WorkbenchRunMutationOperation;
    pending: boolean;
    error?: string;
}>;

export type WorkbenchChatMutationOperation = 'create' | 'rename' | 'archive' | 'branch' | 'selectBranch' | 'edit' | 'regenerate';
export type WorkbenchChatMutationView = Readonly<{
    pending(operation: WorkbenchChatMutationOperation, targetId?: string): boolean;
    errors: readonly string[];
}>;

export type WorkbenchActions = {
    activateDocument(id: string): void;
    closeDocument(id: string): void;
    togglePin(id: string): void;
    openPalette(): void;
    closePalette(): void;
    openSettings(): void;
    openAutomation(name: string): void;
    openResource(kind: ResourceKind, name: string): void;
    editResourceSource(id: string, source: string): void;
    validateResource(id: string): void;
    saveResource(id: string): void;
    validateResourceDraft(id: string, source: string): Promise<WorkbenchResourceDocument | null>;
    saveResourceDraft(id: string, source: string): Promise<WorkbenchResourceDocument | null>;
    renameResource(id: string, newName: string): void;
    reloadResource(id: string): void;
    openRecentRun(taskId: string): void;
    editScriptSource(source: string): void;
    setScriptSelection(selection: Readonly<{startLine: number; endLine: number}> | null): void;
    toggleScriptBreakpoint(line: number, enabled: boolean): void;
    setScriptBreakpointEnabled(line: number, enabled: boolean): void;
    setScriptBreakpointCondition(line: number, condition: string | null): void;
    undoBuildChange(): void;
    validateScript(): void;
    saveScript(name?: string): void;
    /** Reload the persisted source for a saved automation, discarding edits. */
    reloadScript(): void;
    discardScriptDraft(): void;
    createDraft(): void;
    runAutomation(name: string): void;
    runScriptBuffer(): void;
    revealScriptLocation(
        location: Readonly<{line: number; column: number; endLine: number; endColumn: number}>,
        automationName?: string,
    ): void;
    replayDemonstration(name: string): void;
    /** Real Run controls; each goes through the Workbench document service. */
    pauseRun(runId: string): void;
    resumeRun(runId: string): void;
    stepIntoRun(runId: string): void;
    stepOverRun(runId: string): void;
    stepOutRun(runId: string): void;
    approveRun(runId: string, interactionId: string): void;
    denyRun(runId: string, interactionId: string, reason?: string): void;
    restartRun(runId: string): void;
    stopRun(runId: string): void;
    setRunCompareTarget(runId: string, targetRunId: string | null): void;
    /** Start a NEW run from the failed run's automation name + pinned revision. */
    retryRun(runId: string): void;
    createChat(): void;
    switchChat(chatId: string): void;
    renameChat(title: string): void;
    archiveChat(): void;
    branchChatTurn(turnId: string): void;
    selectChatBranch(branchId: string): void;
    editChatTurn(turnId: string, text: string): void;
    regenerateChatTurn(turnId: string): void;
    retryChatPrompt(prompt: string): void;
    pauseChatTurn(): void;
    resumeChatTurn(): void;
    stopChatTurn(): void;
    followChat(): void;
    revealEntity(revealTarget: string, mode: 'hover' | 'reveal'): void;
};

export type DocumentContext = {
    view: WorkspaceProductView;
    commands: CommandPort;
    ui: UiState;
    now: () => number;
    rerender: () => void;
    /** True only on extension-owned UI allowed to render final HITL semantics/controls. */
    trustedInteractionSurface?: boolean;
    documents: WorkbenchDocumentsState;
    /** The open Script editor buffer, if any. */
    script: ProgramDocumentState | null;
    /**
     * Monotonic identity of the Script editor model. It changes only when the
     * shell explicitly replaces/discards/reloads the document, never when the
     * same document is saved, validated, edited, or acquires a persisted name.
     */
    scriptDocumentEpoch: number;
    keybindings: WorkbenchKeybindings;
    scriptDebug: Readonly<{
        currentLine?: number;
        breakpointLines: readonly number[];
        disabledBreakpointLines: readonly number[];
        conditionalBreakpoints: readonly Readonly<{line: number; condition: string}>[];
    }>;
    scriptBuild: Readonly<{
        summary: string;
        baseSource: string;
        appliedSource: string;
        firstChangedLine: number;
        undoable: boolean;
    }> | null;
    buildBusy: boolean;
    programDocuments: ProgramDocumentService;
    languageService?: Promise<RpaLanguageService>;
    scriptBusy: 'saving' | 'validating' | 'reloading' | null;
    scriptError: string | null;
    /** Persistent Chat document state (disabled → legacy projection). */
    workbenchChat: WorkbenchChatState;
    chatId: string | null;
    chatIds: readonly string[];
    chatSummaries?: readonly WorkbenchChatSummary[];
    activeChatTurn?: WorkbenchActiveTurn;
    chatTurnMachine: ChatTurnMachine;
    chatControlBusy: 'pausing' | 'resuming' | 'stopping' | null;
    chatMutations: WorkbenchChatMutationView;
    chatNewActivity: boolean;
    resourceDocuments: ReadonlyMap<string, WorkbenchResourceState>;
    serviceRuns: readonly WorkbenchAutomationRun[];
    runMutations: ReadonlyMap<string, WorkbenchRunMutationState>;
    runCompareTargets: ReadonlyMap<string, string>;
    entityNotice: string | null;
    actions: WorkbenchActions;
};

/**
 * Persistent document view (spec §4.1): one stable DOM root per open document
 * plus an in-place `update`. Normal state updates re-render content inside the
 * root without destroying it, so editor handles, cursor/selection/scroll,
 * disclosure and focus survive streaming, validation, tab switches and
 * collapse. Run views receive their per-update task/run binding directly.
 */
type PersistentDocumentView = Readonly<{root: HTMLElement; destroy?: () => void}>;
type EditorDocumentView = Readonly<{
    executeEditorCommand(command: SourceEditorCommand): boolean;
    revealEditorRange(start: number, end: number): boolean;
}>;

export type DocumentView = PersistentDocumentView & (
    | ({ kind: 'script'; update(ctx: DocumentContext): void } & EditorDocumentView)
    | { kind: 'chat'; update(ctx: DocumentContext): void }
    | ({ kind: 'resource'; update(ctx: DocumentContext, resourceKind: ResourceKind, name: string): void } & EditorDocumentView)
    | { kind: 'run'; update(ctx: DocumentContext, task: AgentTaskView | undefined, readOnly: boolean): void }
    | {
          kind: 'service-run';
          update(ctx: DocumentContext, run: WorkbenchAutomationRun | undefined, title: string): void;
      }
);

/**
 * Page implementations injected into the shell by the composition root. The
 * shell owns document lifecycle and layout but must not import any concrete
 * page package; pages register through this surface instead.
 */
export type WorkbenchPageFactories = {
    createScriptDocumentView(ctx: DocumentContext): DocumentView;
    createChatDocumentView(): DocumentView;
    createResourceDocumentView(kind: ResourceKind, name: string): DocumentView;
    createRunDocumentView(): DocumentView;
    createServiceRunDocumentView(): DocumentView;
    renderTeachOverlay(root: HTMLElement, ctx: DocumentContext): void;
    renderAnnotateOverlay(root: HTMLElement, ctx: DocumentContext): void;
};
