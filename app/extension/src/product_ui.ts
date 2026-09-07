/**
 * Product UI entry point. The content-script mount wires this module to the
 * workspace product controller and renders the right-docked Browser
 * Automation Workbench: document tabs on top, the active document in the
 * middle, and the shared Agent Composer at the bottom.
 */
export { mountProductUI } from './shell/mount.js';
export type { ProductUIOptions, ProductUIHandle } from './shell/mount.js';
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
} from './shell/projection.js';
export {
    CHAT_DOCUMENT_ID,
    closeDocument,
    createDocumentsState,
    openDocument,
    runDocumentId,
    SCRIPT_DOCUMENT_ID,
} from './shell/documents.js';
export type {
    ResourceKind,
    WorkbenchDocument,
    WorkbenchDocumentsState,
} from './shell/documents.js';
export { projectChatTranscript } from './pages/chatProjection.js';
export type { ChatBlock, ChatTranscript } from './pages/chatProjection.js';
export {
    applySourceEdit,
    createDraftDocument,
    isProgramDirty,
    unavailableProgramDocuments,
} from './shell/programDocument.js';
export type {
    ProgramDiagnostic,
    ProgramDocumentService,
    ProgramDocumentState,
} from './shell/programDocument.js';
export { isWorkbenchRunTerminal } from './shell/workbenchDocuments.js';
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
} from './shell/workbenchDocuments.js';
export type { ComposerMode } from './shell/composer.js';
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
} from '@rpa/extension-contracts/product';
export type { SurfaceContext, UiState } from "@rpa/workbench-ui/common";
