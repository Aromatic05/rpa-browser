/**
 * Workbench document service contract (WorkbenchInfrastructure §5): the
 * product-facing, typed boundary for the persistent Chat and Automation Run
 * documents. The product UI never imports the transport layer; the hypervisor
 * adapts the typed backend workbench client into this interface in content
 * (mirroring `createWorkbenchProgramDocuments` for the Script editor).
 *
 * Truthfulness rules carry over (W10/W13): blocks and run fields are semantic
 * presentations only — no raw tool names, args, durations or fabricated
 * progress. Optional run fields are rendered only when the backend reports
 * them; control buttons appear only when the backend capability says
 * `supported`.
 */

export type WorkbenchEntityKind = 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv' | 'unknown';

export type WorkbenchEntityRef = Readonly<{
    label: string;
    kind?: WorkbenchEntityKind;
    pageOrTab?: string;
    revealTarget?: string;
    resolvable: boolean;
}>;

export type WorkbenchChatBlock =
    | Readonly<{ kind: 'user_message'; blockId: string; text: string; createdAt: number }>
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
    blocks: readonly WorkbenchChatBlock[];
}>;

export type WorkbenchChatAppendResult = Readonly<{
    chat: WorkbenchChatDocument;
    turnId: string;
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
    controls?: WorkbenchRunControls;
}>;

export type WorkbenchRunEvent = Readonly<{
    runId: string;
    sequence: number;
    occurredAt: number;
    kind: string;
}>;

export type WorkbenchRunStartResult =
    | Readonly<{ status: 'started'; run: WorkbenchAutomationRun }>
    | Readonly<{ status: 'not_found'; automationName: string }>
    | Readonly<{ status: 'conflict'; automationName: string; expectedRevision: string; actualRevision: string }>
    | Readonly<{ status: 'duplicate'; runId: string }>;

export type WorkbenchRunControlResult =
    | Readonly<{ ok: true; run: WorkbenchAutomationRun }>
    | Readonly<{ ok: false; run: WorkbenchAutomationRun | null; reason: string }>;

export type WorkbenchActiveTurn = Readonly<{
    chatId: string;
    sessionId: string;
    state: 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
    resumable: boolean;
}>;

export type WorkbenchSnapshot = Readonly<{
    workspace: string;
    modelConfigured: boolean;
    defaultChatId?: string;
    chats: readonly string[];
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
    getChat(chatId: string): Promise<WorkbenchChatDocument>;
    appendUserMessage(chatId: string, text: string): Promise<WorkbenchChatAppendResult>;
    buildPropose(chatId: string, source: string, instruction: string, programName?: string): Promise<WorkbenchBuildProposal>;
    buildCommit(proposalId: string): Promise<WorkbenchChatDocument>;
    buildDiscard(proposalId: string, reason?: string): Promise<WorkbenchChatDocument>;
    openResource(kind: WorkbenchResourceKind, name: string): Promise<WorkbenchResourceDocument>;
    updateResourceDraft(documentId: string, source: string): Promise<WorkbenchResourceDocument>;
    validateResource(documentId: string): Promise<WorkbenchResourceDocument>;
    saveResource(documentId: string): Promise<WorkbenchResourceSaveResult>;
    reloadResource(documentId: string): Promise<WorkbenchResourceDocument>;
    closeResource(documentId: string, discardChanges?: boolean): Promise<WorkbenchResourceCloseResult>;
    revealEntity(revealTarget: string, mode: 'hover' | 'reveal'): Promise<WorkbenchEntityRevealResult>;
    startRun(automationName: string, expectedRevision?: string): Promise<WorkbenchRunStartResult>;
    getRun(runId: string): Promise<WorkbenchAutomationRun | null>;
    runEvents(runId: string): Promise<readonly WorkbenchRunEvent[]>;
    pauseRun(runId: string): Promise<WorkbenchRunControlResult>;
    resumeRun(runId: string): Promise<WorkbenchRunControlResult>;
    stopRun(runId: string, reason?: string): Promise<WorkbenchRunControlResult>;
}>;

export const isWorkbenchRunTerminal = (status: WorkbenchRunStatus): boolean =>
    status === 'completed' || status === 'failed' || status === 'stopped';
