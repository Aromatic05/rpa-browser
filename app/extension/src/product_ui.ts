/**
 * Product UI entry point. The content-script mount wires this module to the
 * workspace product controller and renders the right-docked Browser
 * Automation Workbench: document tabs on top, the active document in the
 * middle, and the shared Agent Composer at the bottom.
 */
export { mountProductUI } from "@rpa/workbench/shell";
export type { ProductUIOptions, ProductUIHandle } from "@rpa/workbench/shell";
export {
    deriveTitle,
    interactionWaitingKind,
    isActiveActivity,
    isTerminalStatus,
    phaseLabel,
    relativeTimeLabel,
    sanitizeActivityEvent,
    sanitizeWorkspaceView,
    validateClarificationValue,
} from "@rpa/workbench/shell";
export {
    CHAT_DOCUMENT_ID,
    closeDocument,
    createDocumentsState,
    openDocument,
    runDocumentId,
    SCRIPT_DOCUMENT_ID,
} from "@rpa/workbench/shell";
export type {
    ResourceKind,
    WorkbenchDocument,
    WorkbenchDocumentsState,
} from "@rpa/workbench/shell";
export { projectChatTranscript } from '@rpa/workbench/pages';
export type { ChatBlock, ChatTranscript } from '@rpa/workbench/pages';
export {
    applySourceEdit,
    createDraftDocument,
    isProgramDirty,
    unavailableProgramDocuments,
} from "@rpa/workbench/shell";
export type {
    ProgramDiagnostic,
    ProgramDocumentService,
    ProgramDocumentState,
} from "@rpa/workbench/shell";
export { isWorkbenchRunTerminal } from "@rpa/workbench/shell";
export type {
    WorkbenchActiveTurn,
    WorkbenchAutomationRun,
    WorkbenchBuildProposal,
    WorkbenchEntityRef,
    WorkbenchEntityRevealResult,
    WorkbenchChatAppendResult,
    WorkbenchChatBlock,
    WorkbenchChatDocument,
    WorkbenchDocumentService,
    WorkbenchRunControlCapability,
    WorkbenchRunControlResult,
    WorkbenchRunControls,
    WorkbenchRunEvent,
    WorkbenchRunProgramNode,
    WorkbenchRunProgramProjection,
    WorkbenchRunStartResult,
    WorkbenchRunStatus,
    WorkbenchSnapshot,
} from "@rpa/workbench/shell";
export type { ComposerMode } from "@rpa/workbench/shell";
export type {
    ActivityEvent,
    AgentTaskView,
    AnnotateStage,
    AnnotateView,
    AutomationSummary,
    BusinessArea,
    ClarificationSchema,
    CommandPort,
    ConnectionState,
    DemonstrationSummary,
    GuidanceMode,
    InteractionRequest,
    LibrarySummary,
    PageKnowledgeRef,
    PageKnowledgeSummary,
    ProcedureSummary,
    ProductSurface,
    RecoveryOption,
    RecoverySummary,
    StartError,
    TeachKind,
    TeachPhase,
    TeachView,
    TaskHistoryEntry,
    TaskLifecycleStatus,
    TaskOutcome,
    TaskPhase,
    TaskResultView,
    WorkspaceProductView,
    WorkspaceReservation,
} from '@rpa/workbench/contracts';
export type { SurfaceContext, UiState } from "@rpa/workbench/ui";
