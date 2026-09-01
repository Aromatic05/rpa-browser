import type {ChatDocumentView, ChatId, ChatTurn, MessageId} from '../chat';
import type {ProgramCreateInput, ProgramDocument, ProgramListItem, ProgramSaveResult, ProgramValidationResult, ProgramCloseResult} from '../program';
import type {SessionState} from '../../service/session/types';
import type {AutomationRun, RunEvent} from '../run';

export type ChatTurnControlState = Readonly<{
    sessionId: string;
    state: SessionState;
    resumable: boolean;
}>;

export type ActiveChatTurn = ChatTurnControlState & Readonly<{chatId: ChatId}>;

export type WorkbenchSnapshot = Readonly<{
    workspace: string;
    modelConfigured: boolean;
    defaultChatId?: ChatId;
    chats: readonly ChatId[];
    programs: readonly ProgramListItem[];
    openPrograms: readonly ProgramDocument[];
    activeTurns: readonly ActiveChatTurn[];
    runs: readonly AutomationRun[];
    connection: 'connected';
}>;

export type ChatAppendInput = Readonly<{chatId: ChatId; text: string; tabName?: string}>;
export type ChatAppendResult = Readonly<{chat: ChatDocumentView; turn: ChatTurn; assistantMessageId: MessageId; sessionId: string}>;

export type WorkbenchFacade = Readonly<{
    snapshot: () => WorkbenchSnapshot;
    chatOpen: (chatId: ChatId) => ChatDocumentView;
    chatCreate: (title?: string) => ChatDocumentView;
    chatGet: (chatId: ChatId) => ChatDocumentView;
    chatAppendUser: (input: ChatAppendInput) => ChatAppendResult;
    pauseTurn: (sessionId: string) => ChatTurnControlState | null;
    resumeTurn: (sessionId: string) => Promise<ChatTurnControlState | null>;
    stopTurn: (sessionId: string) => ChatTurnControlState | null;
    runGet: (runId: string) => AutomationRun | null;
    runEvents: (runId: string) => readonly RunEvent[];
    programList: () => readonly ProgramListItem[];
    programOpen: (name: string) => ProgramDocument;
    programCreate: (input: ProgramCreateInput) => ProgramDocument;
    programUpdateDraft: (documentId: string, source: string) => ProgramDocument;
    programValidate: (documentId: string) => ProgramValidationResult;
    programSave: (documentId: string, expectedRevision?: string | null) => ProgramSaveResult;
    programReload: (documentId: string) => ProgramDocument;
    programClose: (documentId: string, discardChanges?: boolean) => ProgramCloseResult;
}>;
