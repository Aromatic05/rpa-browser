import type {BranchId, ChatAttachmentPayload, ChatDeltaView, ChatDocumentView, ChatId, ChatTurn, MessageId, TurnId} from '../chat';
import type {ProgramAnalysis, ProgramCloseResult, ProgramCreateInput, ProgramDocument, ProgramListItem, ProgramSaveResult, ProgramValidationResult, UntitledProgramDraft} from '../program';
import type {SessionState} from '@rpa/harness/session';
import type {ProductFault} from '@rpa/shared/product';
import type {AutomationRun, RunEvent} from '../run';
import type {StartFrozenAutomationRunInput, StartSavedAutomationRunInput, StartSavedAutomationRunResult} from '../run/runtime';
import type {EntityRevealMode, EntityRevealResult} from '../entity';
import type {ResourceCloseResult, ResourceDocument, ResourceKind, ResourceRenameResult, ResourceSaveResult} from '../resource';

export type ChatTurnControlState = Readonly<{
    sessionId: string;
    state: SessionState;
    resumable: boolean;
}>;

export type ActiveChatTurn = ChatTurnControlState & Readonly<{chatId: ChatId}>;

export type WorkbenchChatSummary = Readonly<Pick<
    ChatDocumentView,
    'chatId' | 'title' | 'updatedAt' | 'lastSeq'
>>;

export type WorkbenchRunSummary = Readonly<{
    runId: AutomationRun['runId'];
    automation: AutomationRun['automation'];
    status: AutomationRun['status'];
    startedAt: AutomationRun['startedAt'];
    endedAt?: AutomationRun['endedAt'];
}>;

export type WorkbenchRunControlResult =
    | Readonly<{ok: true; run: AutomationRun}>
    | Readonly<{ok: false; run: AutomationRun | null; fault: ProductFault}>;

export type WorkbenchRunRestartResult =
    | Readonly<{ok: true; previousRun: AutomationRun; run: AutomationRun}>
    | Readonly<{ok: false; run: AutomationRun | null; fault: ProductFault}>;

export type WorkbenchRunHistoryPage = Readonly<{
    items: readonly WorkbenchRunSummary[];
    nextCursor?: string;
}>;

export type WorkbenchRunHistoryQuery = Readonly<{
    limit?: number;
    cursor?: string;
}>;

export type WorkbenchSnapshot = Readonly<{
    workspace: string;
    modelConfigured: boolean;
    defaultChatId?: ChatId;
    chats: readonly WorkbenchChatSummary[];
    programs: readonly ProgramListItem[];
    openPrograms: readonly ProgramDocument[];
    activeTurns: readonly ActiveChatTurn[];
    runs: readonly AutomationRun[];
    connection: 'connected';
}>;


export type BuildProposeInput = Readonly<{
    chatId: ChatId;
    source: string;
    instruction: string;
    programName?: string;
}>;

export type BuildProposeResult = Readonly<{
    chat: ChatDocumentView;
    turn: ChatTurn;
    assistantMessageId: MessageId;
    proposalId: string;
    source: string;
    semanticChangeSummary: string;
    changed: boolean;
}>;

export type ChatAppendInput = Readonly<{chatId: ChatId; text: string; attachments?: readonly ChatAttachmentPayload[]; tabName?: string}>;
export type ChatAppendResult = Readonly<{chat: ChatDocumentView; turn: ChatTurn; assistantMessageId: MessageId; sessionId: string}>;
export type ChatAmendInput = Readonly<{chatId: ChatId; text: string}>;
export type ChatAmendResult = Readonly<{ok: true; sessionId: string; chat: ChatDocumentView}> | Readonly<{ok: false; reason: 'no_active_turn' | 'not_running' | 'rejected'}>;
export type ChatBranchInput = Readonly<{chatId: ChatId; turnId: TurnId}>;
export type ChatEditInput = Readonly<{chatId: ChatId; turnId: TurnId; text: string; tabName?: string}>;
export type ChatRegenerateInput = Readonly<{chatId: ChatId; turnId: TurnId; tabName?: string}>;

export type WorkbenchFacade = Readonly<{
    snapshot: () => WorkbenchSnapshot;
    chatOpen: (chatId: ChatId) => ChatDocumentView;
    chatCreate: (title?: string) => ChatDocumentView;
    chatRename: (chatId: ChatId, title: string) => ChatDocumentView;
    chatArchive: (chatId: ChatId) => boolean;
    chatGet: (chatId: ChatId) => ChatDocumentView;
    chatEvents: (chatId: ChatId, afterSeq: number) => ChatDeltaView;
    chatAppendUser: (input: ChatAppendInput) => ChatAppendResult;
    chatAmend: (input: ChatAmendInput) => Promise<ChatAmendResult>;
    chatBranch: (input: ChatBranchInput) => Promise<ChatDocumentView>;
    chatSelectBranch: (chatId: ChatId, branchId: BranchId) => ChatDocumentView;
    chatEditUser: (input: ChatEditInput) => Promise<ChatAppendResult>;
    chatRegenerate: (input: ChatRegenerateInput) => Promise<ChatAppendResult>;
    buildPropose: (input: BuildProposeInput) => Promise<BuildProposeResult>;
    buildCommit: (proposalId: string) => ChatDocumentView;
    buildDiscard: (proposalId: string, reason?: string) => ChatDocumentView;
    pauseTurn: (sessionId: string) => ChatTurnControlState | null;
    resumeTurn: (sessionId: string) => Promise<ChatTurnControlState | null>;
    stopTurn: (sessionId: string) => ChatTurnControlState | null;
    runStart: (input: StartSavedAutomationRunInput) => Promise<StartSavedAutomationRunResult>;
    runStartSource: (input: StartFrozenAutomationRunInput) => Promise<StartSavedAutomationRunResult>;
    runGet: (runId: string) => AutomationRun | null;
    runHistory: (query?: WorkbenchRunHistoryQuery) => WorkbenchRunHistoryPage;
    runEvents: (runId: string) => readonly RunEvent[];
    runPause: (runId: string) => Promise<WorkbenchRunControlResult>;
    runResume: (runId: string) => Promise<WorkbenchRunControlResult>;
    runStepInto: (runId: string) => Promise<WorkbenchRunControlResult>;
    runStepOver: (runId: string) => Promise<WorkbenchRunControlResult>;
    runStepOut: (runId: string) => Promise<WorkbenchRunControlResult>;
    runApprove: (runId: string, interactionId: string, decidedBy: string) => Promise<WorkbenchRunControlResult>;
    runDeny: (runId: string, interactionId: string, decidedBy: string, reason?: string) => Promise<WorkbenchRunControlResult>;
    runRestart: (runId: string) => Promise<WorkbenchRunRestartResult>;
    runStop: (runId: string, reason?: string) => Promise<WorkbenchRunControlResult>;
    programDraftGet: () => UntitledProgramDraft;
    programDraftUpdate: (source: string) => UntitledProgramDraft;
    programDraftDiscard: () => UntitledProgramDraft;
    programList: () => readonly ProgramListItem[];
    programOpen: (name: string) => ProgramDocument;
    programCreate: (input: ProgramCreateInput) => ProgramDocument;
    programUpdateDraft: (documentId: string, source: string) => ProgramDocument;
    programValidate: (documentId: string) => ProgramValidationResult;
    programValidateSource: (source: string, programName?: string) => ProgramAnalysis;
    programSave: (documentId: string, expectedRevision?: string | null) => ProgramSaveResult;
    programReload: (documentId: string) => ProgramDocument;
    programClose: (documentId: string, discardChanges?: boolean) => ProgramCloseResult;
    resourceList: () => readonly Readonly<{kind: ResourceKind; name: string; revision: string}>[];
    resourceOpen: (kind: ResourceKind, name: string) => ResourceDocument;
    resourceRead: (documentId: string) => ResourceDocument;
    resourceUpdateDraft: (documentId: string, source: string) => ResourceDocument;
    resourceValidate: (documentId: string) => Promise<ResourceDocument>;
    resourceSave: (documentId: string) => Promise<ResourceSaveResult>;
    resourceRename: (documentId: string, newName: string) => ResourceRenameResult;
    resourceReload: (documentId: string) => ResourceDocument;
    resourceClose: (documentId: string, discardChanges?: boolean) => ResourceCloseResult;
    entityReveal: (revealTarget: string, mode: EntityRevealMode, highlightMs?: number) => Promise<EntityRevealResult>;
}>;
