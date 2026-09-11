/**
 * Workbench document service contract (WorkbenchInfrastructure §5): the
 * product-facing, typed boundary for the persistent Chat and Automation Run
 * documents. The product UI never imports the transport layer; the hypervisor
 * adapts the typed backend workbench client into this interface in content
 * (mirroring `createWorkbenchProgramDocuments` for the Script editor).
 *
 * Truthfulness rules carry over (W10/W13): blocks and run fields are semantic
 * presentations only. A stable tool name may cross this boundary solely for
 * typed renderer dispatch; raw args/results, durations and fabricated progress
 * do not. Optional run fields are rendered only when the backend reports them;
 * control buttons appear only when the backend capability says `supported`.
 */

import type {ProgramSourceHash} from './programDocument.js';
import type {ProductFault} from '@rpa/shared/product';

export type WorkbenchEntityKind = 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv' | 'unknown';

export type WorkbenchEntityRef = Readonly<{
    label: string;
    kind?: WorkbenchEntityKind;
    pageOrTab?: string;
    revealTarget?: string;
    resolvable: boolean;
}>;

export type WorkbenchChatAttachment = Readonly<{
    attachmentId: string;
    name: string;
    kind: 'text' | 'image';
    mediaType: string;
    size: number;
}>;

export type WorkbenchChatAttachmentPayload =
    | Readonly<WorkbenchChatAttachment & {kind: 'text'; text: string}>
    | Readonly<WorkbenchChatAttachment & {kind: 'image'; data: string}>;

export type WorkbenchChatBlock =
    | Readonly<{ kind: 'user_message'; blockId: string; text: string; attachments?: readonly WorkbenchChatAttachment[]; createdAt: number }>
    | Readonly<{ kind: 'user_amendment'; blockId: string; turnId: string; text: string; createdAt: number }>
    | Readonly<{
          kind: 'assistant_message';
          blockId: string;
          text: string;
          status: 'streaming' | 'complete' | 'failed';
          startedAt: number;
          finishedAt?: number;
          error?: Readonly<{code: string; message: string}>;
      }>
    | Readonly<{
          kind: 'thinking';
          blockId: string;
          text: string;
          status: 'streaming' | 'complete';
          startedAt: number;
          finishedAt?: number;
      }>
    | Readonly<{
          kind: 'tool_call';
          blockId: string;
          call: Readonly<{
              toolCallId: string;
              toolName: string;
              classification: 'read' | 'control' | 'effect';
              title: string;
              status: 'running' | 'succeeded' | 'failed';
              fields: readonly Readonly<{label: string; value: string}>[];
          }>;
          at: number;
      }>
    | Readonly<{
          kind: 'tool_output';
          blockId: string;
          output: Readonly<{
              toolCallId: string;
              toolName: string;
              status: 'pending' | 'streaming' | 'complete' | 'failed';
              summary: string;
          }>;
          at: number;
      }>
    | Readonly<{
          kind: 'browser_action';
          blockId: string;
          action: Readonly<{
              verb: string;
              entity?: string;
              entityRef?: WorkbenchEntityRef;
              valuePresentation?: string;
              state: 'started' | 'finished';
              status?: 'succeeded' | 'failed';
          }>;
          at: number;
      }>
    | Readonly<{
          kind: 'program_change';
          blockId: string;
          change: Readonly<{
              assetKind: 'automation' | 'procedure' | 'recovery' | 'page_knowledge';
              assetName?: string;
              summary: string;
              revision?: string;
              at: number;
          }>;
      }>
    | Readonly<{
          kind: 'interaction';
          blockId: string;
          interaction: Readonly<{
              kind: 'approval' | 'clarification' | 'recovery_decision' | 'takeover';
              headline: string;
              status: 'pending' | 'resolved';
          }>;
      }>
    | Readonly<{
          kind: 'system_notice';
          blockId: string;
          text: string;
          level: 'info' | 'warning' | 'error';
          at: number;
      }>;

export type WorkbenchChatDocument = Readonly<{
    chatId: string;
    title: string;
    /** Authoritative freshness from the backend. Older embedders may omit
     * these, but the production adapter always supplies both. */
    updatedAt?: number;
    lastSeq?: number;
    /** Branch metadata is present on the current backend. Optional here only
     * so older embedders/tests degrade to one implicit main branch. */
    activeBranchId?: string;
    branches?: readonly Readonly<{
        branchId: string;
        parentBranchId?: string;
        forkedFromTurnId?: string;
        createdAt: number;
        turnCount: number;
    }>[];
    turns?: readonly Readonly<{turnId: string; userMessageId: string; assistantMessageId: string}>[];
    blocks: readonly WorkbenchChatBlock[];
}>;

export type WorkbenchChatAppendResult = Readonly<{
    chat: WorkbenchChatDocument;
    turnId: string;
}>;

export type WorkbenchChatDelta = Readonly<{
    chatId: string;
    afterSeq: number;
    lastSeq: number;
    title: string;
    updatedAt: number;
    activeBranchId: string;
    status: 'unchanged' | 'delta' | 'reset_required';
    reason?: 'client_ahead' | 'seq_gap' | 'structural_change' | 'too_large';
    branchUpserts: readonly Readonly<{
        index: number;
        branch: NonNullable<WorkbenchChatDocument['branches']>[number];
    }>[];
    turnUpserts: readonly Readonly<{
        index: number;
        turn: NonNullable<WorkbenchChatDocument['turns']>[number];
    }>[];
    blockUpserts: readonly Readonly<{
        index: number;
        block: WorkbenchChatBlock;
    }>[];
}>;

export type WorkbenchChatAmendResult =
    | Readonly<{ok: true; sessionId: string; chat: WorkbenchChatDocument}>
    | Readonly<{ok: false; reason: 'no_active_turn' | 'not_running' | 'rejected'}>;

export type WorkbenchChatTurnControl = Readonly<{
    sessionId: string;
    state: 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
    resumable: boolean;
}>;

export type WorkbenchBuildProposal = Readonly<{
    proposalId: string;
    chat: WorkbenchChatDocument;
    source: string;
    semanticChangeSummary: string;
    changed: boolean;
}>;

export type WorkbenchEntityRevealResult = Readonly<{
    status: 'highlighted' | 'stale' | 'unresolved' | 'ambiguous';
    entity: WorkbenchEntityRef;
    message?: string;
}>;

export type WorkbenchResourceKind = 'procedure' | 'recovery' | 'page_knowledge';
export type WorkbenchResourceDiagnostic = Readonly<{code: string; message: string; line?: number; column?: number}>;
export type WorkbenchResourceEditCapability =
    | Readonly<{kind: 'dsl_source'}>
    | Readonly<{kind: 'teach_required'; reason: string}>
    | Readonly<{kind: 'annotate_required'; reason: string}>;
export type WorkbenchRecoveryResourceSemantics = Readonly<{
    errorState?: string;
    condition?: Readonly<{kind: 'not_found'} | {kind: 'text_visible'; value: string} | {kind: 'url_includes'; value: string}>;
    originalAction: 'any' | 'click' | 'fill' | 'select' | 'assert';
    retryOriginal: boolean;
}>;
export type WorkbenchResourceDocument = Readonly<{
    documentId: string;
    kind: WorkbenchResourceKind;
    name: string;
    title?: string;
    persistedRevision: string;
    edit: WorkbenchResourceEditCapability;
    draftSource?: string;
    inputs: readonly string[];
    outputs: readonly string[];
    recovery?: WorkbenchRecoveryResourceSemantics;
    pageKind?: string;
    urlPattern?: string;
    ruleCount?: number;
    bindingCount?: number;
    dirty: boolean;
    diagnostics: readonly WorkbenchResourceDiagnostic[];
    saveConflict: Readonly<{expectedRevision: string; actualRevision: string}> | null;
}>;
export type WorkbenchResourceSaveResult =
    | Readonly<{ok: true; document: WorkbenchResourceDocument}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_NOT_EDITABLE' | 'ERR_RESOURCE_INVALID' | 'ERR_RESOURCE_CONFLICT'; document: WorkbenchResourceDocument}>;
export type WorkbenchResourceRefactorChange =
    | Readonly<{change: 'updated'; document: WorkbenchResourceDocument}>
    | Readonly<{change: 'external_change'; documentId: string; resourceKind: WorkbenchResourceKind; name: string; previousRevision: string; currentRevision: string}>;
export type WorkbenchResourceRenameResult =
    | Readonly<{ok: true; document: WorkbenchResourceDocument; referencesChanged: number; artifactsChanged: number; changes: readonly WorkbenchResourceRefactorChange[]}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_DIRTY' | 'ERR_RESOURCE_CONFLICT' | 'ERR_RESOURCE_INVALID'; document: WorkbenchResourceDocument}>;
export type WorkbenchResourceCloseResult =
    | Readonly<{ok: true}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_DIRTY'}>;

export type WorkbenchRunStatus =
    | 'queued'
    | 'running'
    | 'paused'
    | 'waiting_for_user'
    | 'stopping'
    | 'completed'
    | 'failed'
    | 'stopped';

/** Backend-declared control capability; an absent/unsupported capability
 *  means the control is never offered. */
export type WorkbenchRunControlCapability = Readonly<{ supported: boolean; reason?: string }>;

export type WorkbenchRunControls = Readonly<{
    pause: WorkbenchRunControlCapability;
    resume: WorkbenchRunControlCapability;
    stepInto: WorkbenchRunControlCapability;
    stepOver: WorkbenchRunControlCapability;
    stepOut: WorkbenchRunControlCapability;
    restart: WorkbenchRunControlCapability;
    stop: WorkbenchRunControlCapability;
}>;

export type WorkbenchRunProgramNode = Readonly<{
    id: string;
    path: string;
    kind: 'sequence' | 'statement' | 'loop' | 'branch' | 'procedure' | 'output';
    label: string;
    source?: Readonly<{line: number; column: number; endLine: number; endColumn: number}>;
    parentId?: string;
    children: readonly string[];
    lifecycle: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
}>;

export type WorkbenchRunProgramProjection = Readonly<{
    nodes: readonly WorkbenchRunProgramNode[];
}>;

export type WorkbenchAutomationRun = Readonly<{
    runId: string;
    automation: Readonly<{ id: string; name?: string; revision: string }>;
    status: WorkbenchRunStatus;
    startedAt: number;
    endedAt?: number;
    /** Current statement location label, when the backend reports one. */
    location?: string;
    /** Structured instruction pointer from the runtime. This is the statement
     *  being executed or paused before, and is distinct from `currentNode`,
     *  which may still be the last completed Program node. */
    sourceLocation?: Readonly<{line: number; column: number; endLine: number; endColumn: number}>;
    /** Real iteration/statement counters; never estimated. */
    progress?: Readonly<{ completed: number; total?: number }>;
    /** Compiler/runtime-derived Program structure; never inferred from tool calls. */
    program?: WorkbenchRunProgramProjection;
    currentNode?: WorkbenchRunProgramNode;
    /** Semantic presentation of the current or last browser action. */
    action?: Readonly<{
        verb: string;
        entity?: string;
        entityRef?: WorkbenchEntityRef;
        state: 'started' | 'succeeded' | 'failed';
    }>;
    /** Terminal output as display text. */
    output?: string;
    failure?: Readonly<{ code: string; message: string }>;
    /** Cooperative Pause/Stop accepted by the runtime but not yet settled at
     * a concrete safe point. */
    controlRequest?: Readonly<{kind: 'pause' | 'stop'; requestedAt: number}>;
    /** Pending product interaction. Final high-risk semantics and controls are
     * rendered only on an extension-owned trusted interaction surface. */
    interaction?: Readonly<{
        interactionId: string;
        kind: 'approval' | 'clarification' | 'recovery_decision' | 'takeover';
        summary: string;
        risk?: 'unknown' | 'reversible' | 'compensatable' | 'irreversible';
    }>;
    controls?: WorkbenchRunControls;
}>;

export type WorkbenchRunEvent = Readonly<{
    runId: string;
    sequence: number;
    occurredAt: number;
    kind: string;
}>;

export type WorkbenchBreakpoint = Readonly<{line: number; condition?: string}>;

export type WorkbenchRunStartResult =
    | Readonly<{ status: 'started'; run: WorkbenchAutomationRun }>
    | Readonly<{status: 'preflight_rejected'; sourceHash: ProgramSourceHash; diagnostics: readonly Readonly<{code: string; message: string; path?: string}>[]}>
    | Readonly<{status: 'source_conflict'; expectedSourceHash: ProgramSourceHash; actualSourceHash: ProgramSourceHash}>
    | Readonly<{ status: 'not_found'; automationName: string }>
    | Readonly<{ status: 'conflict'; automationName: string; expectedRevision: string; actualRevision: string }>
    | Readonly<{ status: 'duplicate'; runId: string }>;

export type WorkbenchRunControlResult =
    | Readonly<{ ok: true; run: WorkbenchAutomationRun }>
    | Readonly<{ ok: false; run: WorkbenchAutomationRun | null; fault: ProductFault }>;

export type WorkbenchRunRestartResult =
    | Readonly<{ok: true; previousRun: WorkbenchAutomationRun; run: WorkbenchAutomationRun}>
    | Readonly<{ok: false; run: WorkbenchAutomationRun | null; fault: ProductFault}>;

export type WorkbenchActiveTurn = Readonly<{
    chatId: string;
    sessionId: string;
    state: 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
    resumable: boolean;
}>;

export type WorkbenchChatSummary = Readonly<{
    chatId: string;
    title: string;
    updatedAt: number;
    lastSeq: number;
}>;

export type WorkbenchRunSummary = Readonly<{
    runId: string;
    automation: WorkbenchAutomationRun['automation'];
    status: WorkbenchRunStatus;
    startedAt: number;
    endedAt?: number;
}>;

export type WorkbenchRunHistoryPage = Readonly<{
    items: readonly WorkbenchRunSummary[];
    nextCursor?: string;
}>;

export type WorkbenchSnapshot = Readonly<{
    workspace: string;
    modelConfigured: boolean;
    defaultChatId?: string;
    chats: readonly WorkbenchChatSummary[];
    activeTurns: readonly WorkbenchActiveTurn[];
    runs: readonly WorkbenchAutomationRun[];
}>;

/**
 * Document service consumed by the Chat and Run documents. The UI performs no
 * polling of its own: it loads once on mount and relies on the outer
 * controller pushing fresh `WorkbenchSnapshot`s through the mount handle.
 */
export type WorkbenchDocumentService = Readonly<{
    snapshot(): Promise<WorkbenchSnapshot>;
    openChat(chatId: string): Promise<WorkbenchChatDocument>;
    createChat(title?: string): Promise<WorkbenchChatDocument>;
    renameChat(chatId: string, title: string): Promise<WorkbenchChatDocument>;
    archiveChat(chatId: string): Promise<boolean>;
    getChat(chatId: string): Promise<WorkbenchChatDocument>;
    chatEvents(chatId: string, afterSeq: number): Promise<WorkbenchChatDelta>;
    appendUserMessage(chatId: string, text: string, attachments?: readonly WorkbenchChatAttachmentPayload[]): Promise<WorkbenchChatAppendResult>;
    amendChatTurn(chatId: string, text: string): Promise<WorkbenchChatAmendResult>;
    branchChat?(chatId: string, turnId: string): Promise<WorkbenchChatDocument>;
    selectChatBranch?(chatId: string, branchId: string): Promise<WorkbenchChatDocument>;
    editUserMessage?(chatId: string, turnId: string, text: string): Promise<WorkbenchChatAppendResult>;
    regenerateAssistant?(chatId: string, turnId: string): Promise<WorkbenchChatAppendResult>;
    pauseChatTurn(sessionId: string): Promise<WorkbenchChatTurnControl | null>;
    resumeChatTurn(sessionId: string): Promise<WorkbenchChatTurnControl | null>;
    stopChatTurn(sessionId: string): Promise<WorkbenchChatTurnControl | null>;
    buildPropose(chatId: string, source: string, instruction: string, programName?: string): Promise<WorkbenchBuildProposal>;
    buildCommit(proposalId: string): Promise<WorkbenchChatDocument>;
    buildDiscard(proposalId: string, reason?: string): Promise<WorkbenchChatDocument>;
    openResource(kind: WorkbenchResourceKind, name: string): Promise<WorkbenchResourceDocument>;
    updateResourceDraft(documentId: string, source: string): Promise<WorkbenchResourceDocument>;
    validateResource(documentId: string): Promise<WorkbenchResourceDocument>;
    saveResource(documentId: string): Promise<WorkbenchResourceSaveResult>;
    renameResource(documentId: string, newName: string): Promise<WorkbenchResourceRenameResult>;
    reloadResource(documentId: string): Promise<WorkbenchResourceDocument>;
    closeResource(documentId: string, discardChanges?: boolean): Promise<WorkbenchResourceCloseResult>;
    revealEntity(revealTarget: string, mode: 'hover' | 'reveal'): Promise<WorkbenchEntityRevealResult>;
    startRun(automationName: string, expectedRevision?: string, breakpoints?: readonly WorkbenchBreakpoint[]): Promise<WorkbenchRunStartResult>;
    startRunSource(source: string, sourceHash: ProgramSourceHash, automationName?: string, breakpoints?: readonly WorkbenchBreakpoint[]): Promise<WorkbenchRunStartResult>;
    getRun(runId: string): Promise<WorkbenchAutomationRun | null>;
    runHistory(query?: Readonly<{limit?: number; cursor?: string}>): Promise<WorkbenchRunHistoryPage>;
    runEvents(runId: string): Promise<readonly WorkbenchRunEvent[]>;
    pauseRun(runId: string): Promise<WorkbenchRunControlResult>;
    resumeRun(runId: string): Promise<WorkbenchRunControlResult>;
    stepIntoRun(runId: string): Promise<WorkbenchRunControlResult>;
    stepOverRun(runId: string): Promise<WorkbenchRunControlResult>;
    stepOutRun(runId: string): Promise<WorkbenchRunControlResult>;
    approveRun(runId: string, interactionId: string): Promise<WorkbenchRunControlResult>;
    denyRun(runId: string, interactionId: string, reason?: string): Promise<WorkbenchRunControlResult>;
    restartRun(runId: string): Promise<WorkbenchRunRestartResult>;
    stopRun(runId: string, reason?: string): Promise<WorkbenchRunControlResult>;
}>;

export const isWorkbenchRunTerminal = (status: WorkbenchRunStatus): boolean =>
    status === 'completed' || status === 'failed' || status === 'stopped';
