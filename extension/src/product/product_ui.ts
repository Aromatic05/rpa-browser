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
} from './model/projection.js';
export {
    CHAT_DOCUMENT_ID,
    closeDocument,
    createDocumentsState,
    openDocument,
    runDocumentId,
    SCRIPT_DOCUMENT_ID,
} from './model/documents.js';
export type {
    ResourceKind,
    WorkbenchDocument,
    WorkbenchDocumentsState,
} from './model/documents.js';
export { projectChatTranscript } from './model/chatProjection.js';
export type { ChatBlock, ChatTranscript } from './model/chatProjection.js';
export {
    applySourceEdit,
    createDraftDocument,
    isProgramDirty,
    unavailableProgramDocuments,
} from './model/programDocument.js';
export type {
    ProgramDiagnostic,
    ProgramDocumentService,
    ProgramDocumentState,
} from './model/programDocument.js';
export { isWorkbenchRunTerminal } from './model/workbenchDocuments.js';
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
} from './model/workbenchDocuments.js';
export type { ComposerMode } from './components/composer.js';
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
} from './model/contracts.js';
export type { SurfaceContext, UiState } from './components/common.js';
