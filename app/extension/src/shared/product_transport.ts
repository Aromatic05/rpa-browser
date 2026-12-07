/**
 * Product backend transport — the typed product command surface shared by the
 * product UI (content side) and the SW. The ordinary product path runs over
 * the trusted workspace WebSocket as ONE `agent.product` Action; the SW never
 * reads service base URLs from chrome.storage and no token crosses into the
 * page. `createProductHttpClient` remains only as a direct/external utility
 * for tests and tooling that speak the `/agent/product` HTTP surface.
 *
 * Route authority: packages/agent/service/src/service/server.ts (`/agent/product`) and
 * packages/agent/service/src/service/control.ts (`agent.product` Action dispatch).
 */

import { MSG } from './protocol.js';
import {
    ProductFaultError,
    isProductFault,
    productFault,
    type ProductFault,
    type ProductFaultCategory,
    type ProductFaultOwner,
} from '@rpa/shared/product';

export type BackendTaskView = Record<string, unknown>;
export type BackendWorkspaceView = Record<string, unknown>;
export type BackendEvent = Record<string, unknown>;
export type BackendTaskList = Readonly<{ active: readonly BackendTaskView[]; history: readonly BackendTaskView[] }>;
export type BackendEventsResponse = Readonly<{ events: readonly BackendEvent[]; nextSeq: number; gap: boolean }>;
export type BackendTaskDiagnostics = Readonly<{
    taskId: string;
    sessionId: string;
    state: string;
    resumable: boolean;
    reportAvailable: boolean;
    createdAt: number;
    startedAt: number;
    endedAt: number | null;
    run: Readonly<{provider: string; model: string; executionMode: 'program' | 'react-baseline' | 'unknown'}>;
    context?: Readonly<{
        lastChars: number;
        lastBytes: number;
        peakChars: number;
        peakBytes: number;
        exceededBudgetTurns: number;
        turns: readonly Readonly<{turn: number; chars: number; bytes: number; exceededBudget: boolean}>[];
    }>;
    modelUsage?: Readonly<{
        requests: number;
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
        totalTokens: number;
        promptCacheReadRatio: number;
        costUsd: number;
    }>;
    toolMetrics?: Readonly<{
        turns: number;
        toolCalls: number;
        readCalls: number;
        controlCalls: number;
        effectCalls: number;
        failedToolCalls: number;
        postErrorEffectCalls: number;
        repair: Readonly<{rewindCalls: number; rollbackCalls: number; patchCalls: number; recomputeCalls: number; refreshCalls: number}>;
    }>;
}>;
export type BackendLibrarySummary = Record<string, unknown>;
export type BackendThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type BackendModelCredentialHealth = 'missing' | 'unknown' | 'accepted' | 'rejected';
export type BackendModelInvocationHealth = 'unknown' | 'healthy' | 'failed';
export type BackendModelFailureKind = 'authentication' | 'transport' | 'provider';
const BACKEND_THINKING_LEVELS = new Set<BackendThinkingLevel>(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
export type BackendModelSetupStatus = Readonly<{
    configured: boolean;
    credentialConfigured: boolean;
    credentialHealth: BackendModelCredentialHealth;
    invocationHealth: BackendModelInvocationHealth;
    lastFailureKind?: BackendModelFailureKind;
    provider?: string;
    model?: string;
    baseUrl?: string;
    thinkingLevel?: BackendThinkingLevel;
}>;
export type BackendModelTestFailureKind = 'authentication' | 'endpoint' | 'model' | 'rate_limit' | 'transport' | 'provider';
export type BackendModelTestResult = Readonly<{
    ok: boolean;
    kind?: BackendModelTestFailureKind;
    statusCode?: number;
    message: string;
    latencyMs: number;
}>;

export type BackendDslDiagnostic = Readonly<{code: string; message: string; path?: string}>;
export type BackendProgramDraft = Readonly<{source: string; updatedAt: number}>;
export type BackendProgramSourceHash = `sha256:${string}`;
export type BackendProgramAnalysis = Readonly<{
    sourceHash: BackendProgramSourceHash;
    executable: boolean;
    diagnostics: readonly BackendDslDiagnostic[];
}>;
export type BackendProgramDocument = Readonly<{
    documentId: string;
    workflowName: string;
    programName: string;
    persistedRevision: string;
    draftSource: string;
    dirty: boolean;
    analysis: BackendProgramAnalysis | null;
    saveConflict: Readonly<{expectedRevision: string | null | undefined; actualRevision: string | null}> | null;
    lifecycle: 'open' | 'closed';
}>;
export type BackendProgramListItem = Readonly<{
    name: string;
    title: string;
    summary: string;
    artifactRevision: string;
    updatedAt?: number;
}>;
export type BackendProgramValidationResult = Readonly<{
    analysis: BackendProgramAnalysis;
    document: BackendProgramDocument;
}>;
export type BackendProgramSaveResult =
    | Readonly<{ok: true; document: BackendProgramDocument}>
    | Readonly<{ok: false; reason: 'conflict'; document: BackendProgramDocument; conflict: NonNullable<BackendProgramDocument['saveConflict']>}>
    | Readonly<{ok: false; reason: 'validation'; document: BackendProgramDocument; analysis: BackendProgramAnalysis}>;
export type BackendProgramCloseResult =
    | Readonly<{ok: true; document: BackendProgramDocument}>
    | Readonly<{ok: false; reason: 'dirty'; document: BackendProgramDocument}>;

export type BackendEntityKind = 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv' | 'unknown';
export type BackendResourceKind = 'procedure' | 'recovery' | 'page_knowledge';
export type BackendResourceDiagnostic = Readonly<{code: string; message: string; line?: number; column?: number}>;
export type BackendResourceEditCapability =
    | Readonly<{kind: 'dsl_source'}>
    | Readonly<{kind: 'teach_required'; reason: string}>
    | Readonly<{kind: 'annotate_required'; reason: string}>;
export type BackendRecoveryResourceSemantics = Readonly<{
    errorState?: string;
    condition?: Readonly<{kind: 'not_found'} | {kind: 'text_visible'; value: string} | {kind: 'url_includes'; value: string}>;
    originalAction: 'any' | 'click' | 'fill' | 'select' | 'assert';
    retryOriginal: boolean;
}>;
export type BackendResourceDocument = Readonly<{
    documentId: string;
    workflowName: string;
    kind: BackendResourceKind;
    name: string;
    persistedRevision: string;
    edit: BackendResourceEditCapability;
    dirty: boolean;
    diagnostics: readonly BackendResourceDiagnostic[];
    saveConflict: Readonly<{expectedRevision: string; actualRevision: string}> | null;
    title?: string;
    draftSource?: string;
    inputs?: readonly string[];
    outputs?: readonly string[];
    recovery?: BackendRecoveryResourceSemantics;
    pageKind?: string;
    urlPattern?: string;
    ruleCount?: number;
    bindingCount?: number;
}>;
export type BackendResourceSaveResult =
    | Readonly<{ok: true; document: BackendResourceDocument}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_NOT_EDITABLE' | 'ERR_RESOURCE_INVALID' | 'ERR_RESOURCE_CONFLICT'; document: BackendResourceDocument}>;
export type BackendResourceRefactorChange =
    | Readonly<{change: 'updated'; document: BackendResourceDocument}>
    | Readonly<{change: 'external_change'; documentId: string; resourceKind: BackendResourceKind; name: string; previousRevision: string; currentRevision: string}>;
export type BackendResourceRenameResult =
    | Readonly<{ok: true; document: BackendResourceDocument; referencesChanged: number; artifactsChanged: number; changes: readonly BackendResourceRefactorChange[]}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_DIRTY' | 'ERR_RESOURCE_CONFLICT' | 'ERR_RESOURCE_INVALID'; document: BackendResourceDocument}>;
export type BackendResourceCloseResult =
    | Readonly<{ok: true}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_DIRTY'}>;

export type BackendChatEntityRef = Readonly<{
    entityId: string;
    label: string;
    kind?: BackendEntityKind;
    pageOrTab?: string;
    revealTarget?: string;
    resolvable: boolean;
}>;

export type BackendChatAttachment = Readonly<{
    attachmentId: string;
    name: string;
    kind: 'text' | 'image';
    mediaType: string;
    size: number;
}>;

export type BackendChatAttachmentPayload =
    | Readonly<BackendChatAttachment & {kind: 'text'; text: string}>
    | Readonly<BackendChatAttachment & {kind: 'image'; data: string}>;

export type BackendChatBlock =
    | Readonly<{kind: 'user_message'; blockId: string; text: string; attachments?: readonly BackendChatAttachment[]; createdAt: number}>
    | Readonly<{kind: 'user_amendment'; blockId: string; turnId: string; text: string; createdAt: number}>
    | Readonly<{kind: 'assistant_message'; blockId: string; text: string; status: 'streaming' | 'complete' | 'failed'; startedAt: number; finishedAt?: number; error?: Readonly<{code: string; message: string}>}>
    | Readonly<{kind: 'thinking'; blockId: string; text: string; status: 'streaming' | 'complete'; startedAt: number; finishedAt?: number}>
    | Readonly<{kind: 'tool_call'; blockId: string; call: Readonly<{toolCallId: string; toolName: string; classification: 'read' | 'control' | 'effect'; title: string; status: 'running' | 'succeeded' | 'failed'; fields: readonly Readonly<{label: string; value: string}>[]}>; at: number}>
    | Readonly<{kind: 'tool_output'; blockId: string; output: Readonly<{toolCallId: string; toolName: string; status: 'pending' | 'streaming' | 'complete' | 'failed'; summary: string}>; at: number}>
    | Readonly<{kind: 'browser_action'; blockId: string; action: Readonly<{presentationActionId: string; verb: string; entity?: string; entityRef?: BackendChatEntityRef; valuePresentation?: string; effectSemantics?: 'unknown' | 'reversible' | 'compensatable' | 'irreversible'; state: 'started' | 'finished'; status?: 'succeeded' | 'failed'}>; at: number}>
    | Readonly<{kind: 'program_change'; blockId: string; change: Readonly<{changeId: string; assetKind: 'automation' | 'procedure' | 'recovery' | 'page_knowledge'; assetName?: string; summary: string; revision?: string; at: number}>}>
    | Readonly<{kind: 'interaction'; blockId: string; interaction: Readonly<{interactionId: string; kind: 'approval' | 'clarification' | 'recovery_decision' | 'takeover'; headline: string; status: 'pending' | 'resolved'; resolvedAt?: number}>}>
    | Readonly<{kind: 'system_notice'; blockId: string; text: string; level: 'info' | 'warning' | 'error'; at: number}>;
export type BackendChatDocument = Readonly<{
    chatId: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    lastSeq: number;
    activeBranchId: string;
    branches: readonly Readonly<{
        branchId: string;
        parentBranchId?: string;
        forkedFromTurnId?: string;
        createdAt: number;
        turnCount: number;
    }>[];
    turns: readonly Readonly<{turnId: string; userMessageId: string; assistantMessageId: string}>[];
    blocks: readonly BackendChatBlock[];
}>;
export type BackendChatSummary = Readonly<Pick<
    BackendChatDocument,
    'chatId' | 'title' | 'updatedAt' | 'lastSeq'
>>;
export type BackendChatDelta = Readonly<{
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
        branch: BackendChatDocument['branches'][number];
    }>[];
    turnUpserts: readonly Readonly<{
        index: number;
        turn: BackendChatDocument['turns'][number];
    }>[];
    blockUpserts: readonly Readonly<{
        index: number;
        block: BackendChatBlock;
    }>[];
}>;
export type BackendChatAppendResult = Readonly<{
    chat: BackendChatDocument;
    turn: Readonly<{turnId: string; sessionId?: string; userMessageId: string; assistantMessageId: string; createdAt: number}>;
    assistantMessageId: string;
    sessionId: string;
}>;
export type BackendChatAmendResult =
    | Readonly<{ok: true; sessionId: string; chat: BackendChatDocument}>
    | Readonly<{ok: false; reason: 'no_active_turn' | 'not_running' | 'rejected'}>;
export type BackendBuildProposeResult = Readonly<{
    chat: BackendChatDocument;
    turn: Readonly<{turnId: string; userMessageId: string; assistantMessageId: string; createdAt: number}>;
    assistantMessageId: string;
    proposalId: string;
    source: string;
    semanticChangeSummary: string;
    changed: boolean;
}>;

export type BackendEntityRevealResult = Readonly<{
    status: 'highlighted' | 'stale' | 'unresolved' | 'ambiguous';
    entity: BackendChatEntityRef;
    message?: string;
}>;

export type BackendChatTurnControl = Readonly<{sessionId: string; state: 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'interrupted'; resumable: boolean}>;
export type BackendActiveChatTurn = BackendChatTurnControl & Readonly<{chatId: string}>;
export type BackendRunLocation = Readonly<{
    programId: string;
    path: string;
    kind: string;
    source?: Readonly<{line: number; column: number; endLine: number; endColumn: number}>;
    callStack: readonly string[];
}>;
export type BackendRunEntityRef = Readonly<{
    id: string;
    businessTag?: string;
    label?: string;
    kind?: BackendEntityKind;
    pageOrTab?: string;
    revealTarget?: string;
    resolvable?: boolean;
}>;
export type BackendRunProgramNode = Readonly<{
    id: string;
    programId: string;
    path: string;
    kind: 'sequence' | 'statement' | 'loop' | 'branch' | 'procedure' | 'output';
    label: string;
    source?: Readonly<{line: number; column: number; endLine: number; endColumn: number}>;
    parentId?: string;
    children: readonly string[];
    lifecycle: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
}>;
export type BackendRunProgramProjection = Readonly<{
    programId: string;
    source: string;
    nodes: readonly BackendRunProgramNode[];
}>;

export type BackendRunControlCapability = Readonly<{supported: boolean; reason?: string}>;
export type BackendAutomationRun = Readonly<{
    runId: string;
    automation: Readonly<{id: string; name?: string; revision: string}>;
    input: Readonly<Record<string, unknown>>;
    status: 'queued' | 'running' | 'paused' | 'waiting_for_user' | 'stopping' | 'completed' | 'failed' | 'stopped';
    startedAt: number;
    endedAt?: number;
    location?: BackendRunLocation;
    callStack: readonly string[];
    loops: readonly Readonly<{path: string; item: string; iteration: number; total?: number}>[];
    progress?: Readonly<{completed: number; total?: number}>;
    program?: BackendRunProgramProjection;
    currentNode?: BackendRunProgramNode;
    entity?: BackendRunEntityRef;
    action?: Readonly<{id: string; verb: string; state: 'started' | 'succeeded' | 'failed'; risk: 'unknown' | 'reversible' | 'compensatable' | 'irreversible'; entity?: BackendRunEntityRef; location: BackendRunLocation}>;
    output?: Readonly<Record<string, unknown>>;
    hitl: Readonly<{
        pending?: Readonly<{interactionId: string; kind: 'approval' | 'clarification' | 'recovery_decision' | 'takeover'; summary: string; risk?: 'unknown' | 'reversible' | 'compensatable' | 'irreversible'}>;
        resolved: readonly Readonly<{
            interactionId: string;
            decision: Readonly<{kind: 'approved' | 'denied'; decidedBy: string; reason?: string}>;
        }>[];
    }>;
    recovery: Readonly<{
        active?: Readonly<{checkpointId: string; name?: string}>;
        attempts: number;
        lastOutcome?: 'recovered' | 'failed' | 'blocked' | 'none';
    }>;
    failure?: Readonly<{code: string; message: string; kind: string; location?: BackendRunLocation}>;
    controlRequest?: Readonly<{kind: 'pause' | 'stop'; requestedAt: number}>;
    provenance: Readonly<{
        closureId?: string;
        dependencies: readonly Readonly<{kind: 'procedure' | 'recovery' | 'page_knowledge' | 'resolve'; id: string; revision?: string}>[];
    }>;
    controls: Readonly<{
        pause: BackendRunControlCapability;
        resume: BackendRunControlCapability;
        stepInto: BackendRunControlCapability;
        stepOver: BackendRunControlCapability;
        stepOut: BackendRunControlCapability;
        restart: BackendRunControlCapability;
        stop: BackendRunControlCapability;
    }>;
    eventSequence: number;
}>;
export type BackendRunEvent = Readonly<{runId: string; sequence: number; occurredAt: number; kind: string}>;
export type BackendBreakpoint = Readonly<{line: number; condition?: string}>;
export type BackendRunStartResult =
    | Readonly<{status: 'started'; run: BackendAutomationRun}>
    | Readonly<{status: 'preflight_rejected'; sourceHash: BackendProgramSourceHash; diagnostics: readonly BackendDslDiagnostic[]}>
    | Readonly<{status: 'source_conflict'; expectedSourceHash: BackendProgramSourceHash; actualSourceHash: BackendProgramSourceHash}>
    | Readonly<{status: 'not_found'; automationName: string}>
    | Readonly<{status: 'conflict'; automationName: string; expectedRevision: string; actualRevision: string}>
    | Readonly<{status: 'duplicate'; runId: string}>;
export type BackendRunControlResult =
    | Readonly<{ok: true; run: BackendAutomationRun}>
    | Readonly<{ok: false; run: BackendAutomationRun | null; fault: ProductFault}>;
export type BackendRunRestartResult =
    | Readonly<{ok: true; previousRun: BackendAutomationRun; run: BackendAutomationRun}>
    | Readonly<{ok: false; run: BackendAutomationRun | null; fault: ProductFault}>;
export type BackendRunSummary = Readonly<{
    runId: string;
    automation: BackendAutomationRun['automation'];
    status: BackendAutomationRun['status'];
    startedAt: number;
    endedAt?: number;
}>;
export type BackendRunHistoryPage = Readonly<{
    items: readonly BackendRunSummary[];
    nextCursor?: string;
}>;
export type BackendWorkbenchSnapshot = Readonly<{
    workspace: string;
    modelConfigured: boolean;
    defaultChatId?: string;
    chats: readonly BackendChatSummary[];
    programs: readonly BackendProgramListItem[];
    openPrograms: readonly BackendProgramDocument[];
    activeTurns: readonly BackendActiveChatTurn[];
    runs: readonly BackendAutomationRun[];
    connection: 'connected';
}>;
export type WorkbenchBackendClient = Readonly<{
    snapshot(): Promise<BackendWorkbenchSnapshot>;
    chatOpen(chatId: string): Promise<BackendChatDocument>;
    chatCreate(title?: string): Promise<BackendChatDocument>;
    chatRename(chatId: string, title: string): Promise<BackendChatDocument>;
    chatArchive(chatId: string): Promise<boolean>;
    chatGet(chatId: string): Promise<BackendChatDocument>;
    chatEvents(chatId: string, afterSeq: number): Promise<BackendChatDelta>;
    chatAppendUser(chatId: string, text: string, attachments?: readonly BackendChatAttachmentPayload[], tabName?: string): Promise<BackendChatAppendResult>;
    chatAmend(chatId: string, text: string): Promise<BackendChatAmendResult>;
    chatBranch(chatId: string, turnId: string): Promise<BackendChatDocument>;
    chatSelectBranch(chatId: string, branchId: string): Promise<BackendChatDocument>;
    chatEditUser(chatId: string, turnId: string, text: string, tabName?: string): Promise<BackendChatAppendResult>;
    chatRegenerate(chatId: string, turnId: string, tabName?: string): Promise<BackendChatAppendResult>;
    chatPause(sessionId: string): Promise<BackendChatTurnControl | null>;
    chatResume(sessionId: string): Promise<BackendChatTurnControl | null>;
    chatStop(sessionId: string): Promise<BackendChatTurnControl | null>;
    buildPropose(chatId: string, source: string, instruction: string, programName?: string): Promise<BackendBuildProposeResult>;
    buildCommit(proposalId: string): Promise<BackendChatDocument>;
    buildDiscard(proposalId: string, reason?: string): Promise<BackendChatDocument>;
    programDraftGet(): Promise<BackendProgramDraft>;
    programDraftUpdate(source: string): Promise<BackendProgramDraft>;
    programDraftDiscard(): Promise<BackendProgramDraft>;
    programList(): Promise<readonly BackendProgramListItem[]>;
    programOpen(name: string): Promise<BackendProgramDocument>;
    programCreate(name: string, source?: string): Promise<BackendProgramDocument>;
    programUpdateDraft(documentId: string, source: string): Promise<BackendProgramDocument>;
    programValidate(documentId: string): Promise<BackendProgramValidationResult>;
    programValidateSource(source: string, programName?: string): Promise<BackendProgramAnalysis>;
    programSave(documentId: string, expectedRevision?: string | null): Promise<BackendProgramSaveResult>;
    programReload(documentId: string): Promise<BackendProgramDocument>;
    programClose(documentId: string, discardChanges?: boolean): Promise<BackendProgramCloseResult>;
    resourceList(): Promise<readonly Readonly<{kind: BackendResourceKind; name: string; revision: string}>[]>;
    resourceOpen(kind: BackendResourceKind, name: string): Promise<BackendResourceDocument>;
    resourceRead(documentId: string): Promise<BackendResourceDocument>;
    resourceUpdateDraft(documentId: string, source: string): Promise<BackendResourceDocument>;
    resourceValidate(documentId: string): Promise<BackendResourceDocument>;
    resourceSave(documentId: string): Promise<BackendResourceSaveResult>;
    resourceRename(documentId: string, newName: string): Promise<BackendResourceRenameResult>;
    resourceReload(documentId: string): Promise<BackendResourceDocument>;
    resourceClose(documentId: string, discardChanges?: boolean): Promise<BackendResourceCloseResult>;
    entityReveal(revealTarget: string, mode: 'hover' | 'reveal', highlightMs?: number): Promise<BackendEntityRevealResult>;
    runStart(automationName: string, expectedRevision?: string, input?: Record<string, unknown>, breakpoints?: readonly BackendBreakpoint[]): Promise<BackendRunStartResult>;
    runStartSource(source: string, sourceHash: BackendProgramSourceHash, automationName?: string, input?: Record<string, unknown>, breakpoints?: readonly BackendBreakpoint[]): Promise<BackendRunStartResult>;
    runGet(runId: string): Promise<BackendAutomationRun | null>;
    runHistory(limit?: number, cursor?: string): Promise<BackendRunHistoryPage>;
    runEvents(runId: string): Promise<readonly BackendRunEvent[]>;
    runPause(runId: string): Promise<BackendRunControlResult>;
    runResume(runId: string): Promise<BackendRunControlResult>;
    runStepInto(runId: string): Promise<BackendRunControlResult>;
    runStepOver(runId: string): Promise<BackendRunControlResult>;
    runStepOut(runId: string): Promise<BackendRunControlResult>;
    runApprove(runId: string, interactionId: string): Promise<BackendRunControlResult>;
    runDeny(runId: string, interactionId: string, reason?: string): Promise<BackendRunControlResult>;
    runRestart(runId: string): Promise<BackendRunRestartResult>;
    runStop(runId: string, reason?: string): Promise<BackendRunControlResult>;
}>;

export type GuidanceMode = 'manual' | 'teach' | 'annotate';

export type TeachKind = 'procedure' | 'recovery' | 'demonstration';

export type AuthoringActivity = 'teach' | 'annotate';

export type AuthoringOutcome = 'saved' | 'discarded';

const productClientFault = (
    code: string,
    category: ProductFaultCategory,
    message: string,
    owner: ProductFaultOwner = 'product',
    retryable = false,
): ProductFault => productFault({
    code,
    category,
    message,
    owner,
    retryable,
    suggestedActions: retryable ? ['retry'] : category === 'credential' ? ['open_settings'] : [],
});

const transportFault = (): ProductFault =>
    productClientFault('ERR_TRANSPORT', 'transport', 'The product service is unavailable.', 'transport', true);

const preconditionFault = (code: string, message: string): ProductFault =>
    productClientFault(code, 'precondition', message);

/** Typed product command surface resolved for one agent product request. */
export interface ProductBackendClient {
    workspaceView(): Promise<BackendWorkspaceView>;
    modelStatus?(): Promise<BackendModelSetupStatus>;
    planExcel?(input: Readonly<{instruction: string; headers: readonly string[]; fields: ReadonlyArray<Readonly<{name: string; required: boolean}>>}>): Promise<unknown>;
    configureModel?(input: Readonly<{provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: BackendThinkingLevel}>): Promise<BackendModelSetupStatus>;
    testModel?(input: Readonly<{provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: BackendThinkingLevel}>): Promise<BackendModelTestResult>;
    listTasks(): Promise<BackendTaskList>;
    startTask(prompt: string): Promise<BackendTaskView>;
    taskView(taskId: string): Promise<BackendTaskView>;
    taskDiagnostics?(taskId: string): Promise<BackendTaskDiagnostics>;
    events(taskId: string, afterSeq: number): Promise<BackendEventsResponse>;
    pauseTask(taskId: string): Promise<BackendTaskView>;
    resumeTask(taskId: string): Promise<BackendTaskView>;
    stopTask(taskId: string): Promise<BackendTaskView>;
    retryTask(taskId: string): Promise<BackendTaskView>;
    saveAutomation(taskId: string, name: string): Promise<{saved: boolean; name: string; reason?: 'conflict'}>;
    approve(taskId: string, interactionToken: string): Promise<BackendTaskView>;
    deny(taskId: string, interactionToken: string, reason: string, requestedAlternative?: string): Promise<BackendTaskView>;
    answer(taskId: string, interactionToken: string, value: unknown): Promise<BackendTaskView>;
    chooseRecovery(taskId: string, interactionToken: string, optionId: string): Promise<BackendTaskView>;
    beginGuidance(taskId: string, interactionToken: string, mode: GuidanceMode): Promise<BackendTaskView>;
    returnControl(taskId: string, interactionToken: string, mode: GuidanceMode, savedReference?: string): Promise<BackendTaskView>;
    beginAuthoring(input: {activity: 'teach'; teachKind: TeachKind} | {activity: 'annotate'}): Promise<BackendWorkspaceView>;
    endAuthoring(outcome: AuthoringOutcome): Promise<BackendWorkspaceView>;
    librarySummary(): Promise<BackendLibrarySummary>;
    workbench?: WorkbenchBackendClient;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const taskBase = (taskId: string): string => `/agent/product/tasks/${encodeURIComponent(taskId)}`;

const toError = (res: {status: number}, body: unknown): ProductFaultError => {
    const record = isRecord(body) ? body : {};
    if (isProductFault(record.fault)) {return new ProductFaultError(record.fault);}
    const status = res.status;
    if (status === 401 || status === 403) {
        return new ProductFaultError(productClientFault(
            'ERR_CREDENTIAL',
            'credential',
            'Model or product credentials were rejected.',
            'model',
        ));
    }
    if (status === 404) {
        return new ProductFaultError(productClientFault(
            'ERR_NOT_FOUND',
            'stale',
            'The requested product item is no longer available.',
        ));
    }
    if (status === 409) {
        return new ProductFaultError(productClientFault(
            'ERR_CONFLICT',
            'conflict',
            'The product state changed before this action could be applied.',
            'workspace',
            true,
        ));
    }
    if (status === 400) {
        return new ProductFaultError(preconditionFault('ERR_BAD_ARGS', 'The product request is not valid.'));
    }
    return new ProductFaultError(transportFault());
};

export type ProductHttpClientOptions = {
    baseUrl: string;
    fetch?: typeof fetch;
};

export const createProductHttpClient = (options: ProductHttpClientOptions): ProductBackendClient => {
    const fetcher = options.fetch ?? fetch;
    const base = options.baseUrl.trim().replace(/\/+$/u, '');
    if (!/^https?:\/\//u.test(base)) {
        throw new ProductFaultError(preconditionFault('ERR_BAD_ARGS', 'The product service address is not valid.'));
    }

    const request = async <T>(method: 'GET' | 'POST', urlPath: string, body?: unknown): Promise<T> => {
        let res: Response;
        try {
            res = await fetcher(`${base}${urlPath}`, {
                method,
                headers: { 'content-type': 'application/json' },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
        } catch {
            throw new ProductFaultError(transportFault());
        }
        if (!res.ok) {
            let raw: unknown;
            try {
                raw = await res.json();
            } catch {
                raw = undefined;
            }
            throw toError(res, raw);
        }
        try {
            return (await res.json()) as T;
        } catch {
            throw new ProductFaultError(transportFault());
        }
    };

    return {
        workspaceView: () => request('GET', '/agent/product'),
        listTasks: () => request('GET', '/agent/product/tasks'),
        startTask: (prompt) => request('POST', '/agent/product/tasks', { prompt }),
        taskView: (taskId) => request('GET', taskBase(taskId)),
        taskDiagnostics: (taskId) => request('GET', `${taskBase(taskId)}/diagnostics`),
        events: (taskId, afterSeq) => request('GET', `${taskBase(taskId)}/events?afterSeq=${String(afterSeq)}`),
        pauseTask: (taskId) => request('POST', `${taskBase(taskId)}/pause`, {}),
        resumeTask: (taskId) => request('POST', `${taskBase(taskId)}/resume`, {}),
        stopTask: (taskId) => request('POST', `${taskBase(taskId)}/stop`, {}),
        retryTask: (taskId) => request('POST', `${taskBase(taskId)}/retry`, {}),
        saveAutomation: (taskId, name) => request('POST', `${taskBase(taskId)}/save`, {name}),
        approve: (taskId, interactionToken) =>
            request('POST', `${taskBase(taskId)}/approve`, { interactionToken }),
        deny: (taskId, interactionToken, reason, requestedAlternative) =>
            request('POST', `${taskBase(taskId)}/deny`, {
                interactionToken,
                reason,
                ...(requestedAlternative === undefined ? {} : { requestedAlternative }),
            }),
        answer: (taskId, interactionToken, value) =>
            request('POST', `${taskBase(taskId)}/answer`, { interactionToken, value }),
        chooseRecovery: (taskId, interactionToken, optionId) =>
            request('POST', `${taskBase(taskId)}/recovery`, { interactionToken, optionId }),
        beginGuidance: (taskId, interactionToken, mode) =>
            request('POST', `${taskBase(taskId)}/takeover`, { interactionToken, mode }),
        returnControl: (taskId, interactionToken, mode, savedReference) =>
            request('POST', `${taskBase(taskId)}/return-control`, {
                interactionToken,
                mode,
                ...(savedReference === undefined ? {} : { savedReference }),
            }),
        beginAuthoring: (input) => request('POST', '/agent/product/authoring/begin', input),
        endAuthoring: (outcome) => request('POST', '/agent/product/authoring/end', { outcome }),
        librarySummary: () => request('GET', '/agent/product/library'),
    };
};

export type ProductRequest =
    | { verb: 'workspaceView' }
    | { verb: 'modelStatus' }
    | { verb: 'planExcel'; input: Readonly<{instruction: string; headers: readonly string[]; fields: ReadonlyArray<Readonly<{name: string; required: boolean}>>}> }
    | { verb: 'configureModel'; provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: BackendThinkingLevel }
    | { verb: 'testModel'; provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: BackendThinkingLevel }
    | { verb: 'listTasks' }
    | { verb: 'startTask'; prompt: string; tabName?: string }
    | { verb: 'taskView'; taskId: string }
    | { verb: 'taskDiagnostics'; taskId: string }
    | { verb: 'events'; taskId: string; afterSeq: number }
    | { verb: 'pauseTask'; taskId: string }
    | { verb: 'resumeTask'; taskId: string }
    | { verb: 'stopTask'; taskId: string }
    | { verb: 'retryTask'; taskId: string }
    | { verb: 'saveAutomation'; taskId: string; name: string }
    | { verb: 'approve'; taskId: string; interactionToken: string }
    | { verb: 'deny'; taskId: string; interactionToken: string; reason: string; requestedAlternative?: string }
    | { verb: 'answer'; taskId: string; interactionToken: string; value: unknown }
    | { verb: 'recovery'; taskId: string; interactionToken: string; optionId: string }
    | { verb: 'takeover'; taskId: string; interactionToken: string; mode: GuidanceMode }
    | { verb: 'returnControl'; taskId: string; interactionToken: string; mode: GuidanceMode; savedReference?: string }
    | { verb: 'beginAuthoring'; activity: AuthoringActivity; teachKind?: TeachKind }
    | { verb: 'endAuthoring'; outcome: AuthoringOutcome }
    | { verb: 'librarySummary' };

export type WorkbenchProductRequest =
    | {verb: 'workbenchSnapshot'} | {verb: 'chatOpen'; chatId: string} | {verb: 'chatCreate'; title?: string}
    | {verb: 'chatRename'; chatId: string; title: string} | {verb: 'chatArchive'; chatId: string}
    | {verb: 'chatGet'; chatId: string} | {verb: 'chatEvents'; chatId: string; afterSeq: number}
    | {verb: 'chatAppendUser'; chatId: string; text: string; attachments?: readonly BackendChatAttachmentPayload[]; tabName?: string}
    | {verb: 'chatAmend'; chatId: string; text: string}
    | {verb: 'chatBranch'; chatId: string; turnId: string} | {verb: 'chatSelectBranch'; chatId: string; branchId: string}
    | {verb: 'chatEditUser'; chatId: string; turnId: string; text: string; tabName?: string}
    | {verb: 'chatRegenerate'; chatId: string; turnId: string; tabName?: string}
    | {verb: 'chatPause'; sessionId: string} | {verb: 'chatResume'; sessionId: string} | {verb: 'chatStop'; sessionId: string}
    | {verb: 'buildPropose'; chatId: string; source: string; instruction: string; programName?: string}
    | {verb: 'buildCommit'; proposalId: string}
    | {verb: 'buildDiscard'; proposalId: string; reason?: string}
    | {verb: 'programDraftGet'} | {verb: 'programDraftUpdate'; source: string} | {verb: 'programDraftDiscard'}
    | {verb: 'programList'} | {verb: 'programOpen'; name: string} | {verb: 'programCreate'; name: string; source?: string}
    | {verb: 'programUpdateDraft'; documentId: string; source: string} | {verb: 'programValidate'; documentId: string}
    | {verb: 'programValidateSource'; source: string; programName?: string}
    | {verb: 'programSave'; documentId: string; expectedRevision?: string | null} | {verb: 'programReload'; documentId: string}
    | {verb: 'programClose'; documentId: string; discardChanges?: boolean}
    | {verb: 'resourceList'} | {verb: 'resourceOpen'; kind: BackendResourceKind; name: string}
    | {verb: 'resourceRead'; documentId: string} | {verb: 'resourceUpdateDraft'; documentId: string; source: string}
    | {verb: 'resourceValidate'; documentId: string} | {verb: 'resourceSave'; documentId: string}
    | {verb: 'resourceRename'; documentId: string; newName: string}
    | {verb: 'resourceReload'; documentId: string} | {verb: 'resourceClose'; documentId: string; discardChanges?: boolean}
    | {verb: 'entityReveal'; revealTarget: string; mode: 'hover' | 'reveal'; highlightMs?: number}
    | {verb: 'runStart'; automationName: string; expectedRevision?: string; input?: Record<string, unknown>; breakpoints?: readonly BackendBreakpoint[]}
    | {verb: 'runStartSource'; source: string; sourceHash: BackendProgramSourceHash; automationName?: string; input?: Record<string, unknown>; breakpoints?: readonly BackendBreakpoint[]}
    | {verb: 'runGet'; runId: string} | {verb: 'runHistory'; limit?: number; cursor?: string} | {verb: 'runEvents'; runId: string}
    | {verb: 'runPause'; runId: string} | {verb: 'runResume'; runId: string}
    | {verb: 'runStepInto'; runId: string} | {verb: 'runStepOver'; runId: string} | {verb: 'runStepOut'; runId: string}
    | {verb: 'runApprove'; runId: string; interactionId: string}
    | {verb: 'runDeny'; runId: string; interactionId: string; reason?: string}
    | {verb: 'runRestart'; runId: string}
    | {verb: 'runStop'; runId: string; reason?: string};

export type ProductRequestEnvelope = ProductRequest | WorkbenchProductRequest;

/** Pure dispatcher: maps a typed product request onto the backend client. */
export const dispatchProductRequest = async (client: ProductBackendClient, request: ProductRequestEnvelope): Promise<unknown> => {
    const body = request as unknown as Record<string, unknown>;
    if (client.workbench && typeof body.verb === 'string' && (body.verb === 'workbenchSnapshot' || body.verb.startsWith('chat') || body.verb.startsWith('program') || body.verb.startsWith('resource') || body.verb.startsWith('run') || body.verb === 'buildPropose' || body.verb === 'buildCommit' || body.verb === 'buildDiscard' || body.verb === 'entityReveal')) {
        const wb = client.workbench;
        switch (body.verb) {
            case 'workbenchSnapshot': return await wb.snapshot();
            case 'chatOpen': return await wb.chatOpen(String(body.chatId));
            case 'chatCreate': return await wb.chatCreate(typeof body.title === 'string' ? body.title : undefined);
            case 'chatRename': return await wb.chatRename(String(body.chatId), String(body.title));
            case 'chatArchive': return await wb.chatArchive(String(body.chatId));
            case 'chatGet': return await wb.chatGet(String(body.chatId));
            case 'chatEvents': return await wb.chatEvents(
                String(body.chatId),
                typeof body.afterSeq === 'number' ? body.afterSeq : 0,
            );
            case 'chatAppendUser': return await wb.chatAppendUser(
                String(body.chatId),
                typeof body.text === 'string' ? body.text : '',
                Array.isArray(body.attachments) ? body.attachments as readonly BackendChatAttachmentPayload[] : undefined,
                typeof body.tabName === 'string' ? body.tabName : undefined,
            );
            case 'chatAmend': return await wb.chatAmend(String(body.chatId), String(body.text));
            case 'chatBranch': return await wb.chatBranch(String(body.chatId), String(body.turnId));
            case 'chatSelectBranch': return await wb.chatSelectBranch(String(body.chatId), String(body.branchId));
            case 'chatEditUser': return await wb.chatEditUser(String(body.chatId), String(body.turnId), String(body.text), typeof body.tabName === 'string' ? body.tabName : undefined);
            case 'chatRegenerate': return await wb.chatRegenerate(String(body.chatId), String(body.turnId), typeof body.tabName === 'string' ? body.tabName : undefined);
            case 'chatPause': return await wb.chatPause(String(body.sessionId));
            case 'chatResume': return await wb.chatResume(String(body.sessionId));
            case 'chatStop': return await wb.chatStop(String(body.sessionId));
            case 'buildPropose': return await wb.buildPropose(String(body.chatId), typeof body.source === 'string' ? body.source : '', String(body.instruction), typeof body.programName === 'string' ? body.programName : undefined);
            case 'buildCommit': return await wb.buildCommit(String(body.proposalId));
            case 'buildDiscard': return await wb.buildDiscard(String(body.proposalId), typeof body.reason === 'string' ? body.reason : undefined);
            case 'programDraftGet': return await wb.programDraftGet();
            case 'programDraftUpdate': return await wb.programDraftUpdate(typeof body.source === 'string' ? body.source : '');
            case 'programDraftDiscard': return await wb.programDraftDiscard();
            case 'programList': return await wb.programList();
            case 'programOpen': return await wb.programOpen(String(body.name));
            case 'programCreate': return await wb.programCreate(String(body.name), typeof body.source === 'string' ? body.source : undefined);
            case 'programUpdateDraft': return await wb.programUpdateDraft(String(body.documentId), String(body.source));
            case 'programValidate': return await wb.programValidate(String(body.documentId));
            case 'programValidateSource': return await wb.programValidateSource(String(body.source), typeof body.programName === 'string' ? body.programName : undefined);
            case 'programSave': return await wb.programSave(String(body.documentId), body.expectedRevision === undefined ? undefined : body.expectedRevision as string | null);
            case 'programReload': return await wb.programReload(String(body.documentId));
            case 'programClose': return await wb.programClose(String(body.documentId), body.discardChanges === true);
            case 'resourceList': return await wb.resourceList();
            case 'resourceOpen': return await wb.resourceOpen(body.kind as BackendResourceKind, String(body.name));
            case 'resourceRead': return await wb.resourceRead(String(body.documentId));
            case 'resourceUpdateDraft': return await wb.resourceUpdateDraft(String(body.documentId), String(body.source));
            case 'resourceValidate': return await wb.resourceValidate(String(body.documentId));
            case 'resourceSave': return await wb.resourceSave(String(body.documentId));
            case 'resourceRename': return await wb.resourceRename(String(body.documentId), String(body.newName));
            case 'resourceReload': return await wb.resourceReload(String(body.documentId));
            case 'resourceClose': return await wb.resourceClose(String(body.documentId), body.discardChanges === true);
            case 'entityReveal': return await wb.entityReveal(String(body.revealTarget), body.mode === 'hover' ? 'hover' : 'reveal', typeof body.highlightMs === 'number' ? body.highlightMs : undefined);
            case 'runStart': return await wb.runStart(String(body.automationName), typeof body.expectedRevision === 'string' ? body.expectedRevision : undefined, typeof body.input === 'object' && body.input !== null && !Array.isArray(body.input) ? body.input as Record<string, unknown> : undefined, Array.isArray(body.breakpoints) ? body.breakpoints as readonly BackendBreakpoint[] : undefined);
            case 'runStartSource': {
                if (typeof body.sourceHash !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(body.sourceHash)) {
                    throw new Error('runStartSource requires a sha256 sourceHash');
                }
                return await wb.runStartSource(
                    typeof body.source === 'string' ? body.source : '',
                    body.sourceHash as BackendProgramSourceHash,
                    typeof body.automationName === 'string' ? body.automationName : undefined,
                    typeof body.input === 'object' && body.input !== null && !Array.isArray(body.input) ? body.input as Record<string, unknown> : undefined,
                    Array.isArray(body.breakpoints) ? body.breakpoints as readonly BackendBreakpoint[] : undefined,
                );
            }
            case 'runGet': return await wb.runGet(String(body.runId));
            case 'runHistory': return await wb.runHistory(
                typeof body.limit === 'number' ? body.limit : undefined,
                typeof body.cursor === 'string' ? body.cursor : undefined,
            );
            case 'runEvents': return await wb.runEvents(String(body.runId));
            case 'runPause': return await wb.runPause(String(body.runId));
            case 'runResume': return await wb.runResume(String(body.runId));
            case 'runStepInto': return await wb.runStepInto(String(body.runId));
            case 'runStepOver': return await wb.runStepOver(String(body.runId));
            case 'runStepOut': return await wb.runStepOut(String(body.runId));
            case 'runApprove': return await wb.runApprove(String(body.runId), String(body.interactionId));
            case 'runDeny': return await wb.runDeny(String(body.runId), String(body.interactionId), typeof body.reason === 'string' ? body.reason : undefined);
            case 'runRestart': return await wb.runRestart(String(body.runId));
            case 'runStop': return await wb.runStop(String(body.runId), typeof body.reason === 'string' ? body.reason : undefined);
        }
    }
    switch (body.verb) {
        case 'workspaceView':
            return await client.workspaceView();
        case 'modelStatus':
            if (!client.modelStatus) {throw new ProductFaultError(productClientFault('ERR_UNSUPPORTED', 'unsupported', 'Model settings are not available.', 'model'));}
            return await client.modelStatus();
        case 'planExcel':
            if (!client.planExcel) {throw new ProductFaultError(productClientFault('ERR_UNSUPPORTED', 'unsupported', 'Excel planning is not available.', 'model'));}
            return await client.planExcel(body.input as Parameters<NonNullable<ProductBackendClient['planExcel']>>[0]);
        case 'configureModel':
            if (!client.configureModel) {throw new ProductFaultError(productClientFault('ERR_UNSUPPORTED', 'unsupported', 'Model settings are not available.', 'model'));}
            if (body.thinkingLevel !== undefined && (
                typeof body.thinkingLevel !== 'string'
                || !BACKEND_THINKING_LEVELS.has(body.thinkingLevel as BackendThinkingLevel)
            )) {
                throw new ProductFaultError(preconditionFault('ERR_BAD_ARGS', 'The selected model thinking level is not valid.'));
            }
            return await client.configureModel({
                provider: typeof body.provider === 'string' ? body.provider : '',
                model: typeof body.model === 'string' ? body.model : '',
                baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
                ...(typeof body.apiKey === 'string' ? {apiKey: body.apiKey} : {}),
                ...(typeof body.thinkingLevel === 'string' ? {thinkingLevel: body.thinkingLevel as BackendThinkingLevel} : {}),
            });
        case 'testModel':
            if (!client.testModel) {throw new ProductFaultError(productClientFault('ERR_UNSUPPORTED', 'unsupported', 'Model connection testing is not available.', 'model'));}
            if (body.thinkingLevel !== undefined && (
                typeof body.thinkingLevel !== 'string'
                || !BACKEND_THINKING_LEVELS.has(body.thinkingLevel as BackendThinkingLevel)
            )) {
                throw new ProductFaultError(preconditionFault('ERR_BAD_ARGS', 'The selected model thinking level is not valid.'));
            }
            return await client.testModel({
                provider: typeof body.provider === 'string' ? body.provider : '',
                model: typeof body.model === 'string' ? body.model : '',
                baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
                ...(typeof body.apiKey === 'string' ? {apiKey: body.apiKey} : {}),
                ...(typeof body.thinkingLevel === 'string' ? {thinkingLevel: body.thinkingLevel as BackendThinkingLevel} : {}),
            });
        case 'listTasks':
            return await client.listTasks();
        case 'startTask':
            return await client.startTask(typeof body.prompt === 'string' ? body.prompt : '');
        case 'taskView':
            return await client.taskView(typeof body.taskId === 'string' ? body.taskId : '');
        case 'taskDiagnostics':
            if (!client.taskDiagnostics) {throw new ProductFaultError(productClientFault('ERR_UNSUPPORTED', 'unsupported', 'Task diagnostics are not available.'));}
            return await client.taskDiagnostics(typeof body.taskId === 'string' ? body.taskId : '');
        case 'events':
            return await client.events(
                typeof body.taskId === 'string' ? body.taskId : '',
                typeof body.afterSeq === 'number' ? body.afterSeq : 0,
            );
        case 'pauseTask':
            return await client.pauseTask(typeof body.taskId === 'string' ? body.taskId : '');
        case 'resumeTask':
            return await client.resumeTask(typeof body.taskId === 'string' ? body.taskId : '');
        case 'stopTask':
            return await client.stopTask(typeof body.taskId === 'string' ? body.taskId : '');
        case 'retryTask':
            return await client.retryTask(typeof body.taskId === 'string' ? body.taskId : '');
        case 'saveAutomation':
            return await client.saveAutomation(
                typeof body.taskId === 'string' ? body.taskId : '',
                typeof body.name === 'string' ? body.name : '',
            );
        case 'approve':
            return await client.approve(
                typeof body.taskId === 'string' ? body.taskId : '',
                typeof body.interactionToken === 'string' ? body.interactionToken : '',
            );
        case 'deny':
            return await client.deny(
                typeof body.taskId === 'string' ? body.taskId : '',
                typeof body.interactionToken === 'string' ? body.interactionToken : '',
                typeof body.reason === 'string' ? body.reason : '',
                typeof body.requestedAlternative === 'string' ? body.requestedAlternative : undefined,
            );
        case 'answer':
            return await client.answer(
                typeof body.taskId === 'string' ? body.taskId : '',
                typeof body.interactionToken === 'string' ? body.interactionToken : '',
                body.value,
            );
        case 'recovery':
            return await client.chooseRecovery(
                typeof body.taskId === 'string' ? body.taskId : '',
                typeof body.interactionToken === 'string' ? body.interactionToken : '',
                typeof body.optionId === 'string' ? body.optionId : '',
            );
        case 'takeover':
            return await client.beginGuidance(
                typeof body.taskId === 'string' ? body.taskId : '',
                typeof body.interactionToken === 'string' ? body.interactionToken : '',
                body.mode === 'manual' || body.mode === 'teach' || body.mode === 'annotate' ? body.mode : 'manual',
            );
        case 'returnControl':
            return await client.returnControl(
                typeof body.taskId === 'string' ? body.taskId : '',
                typeof body.interactionToken === 'string' ? body.interactionToken : '',
                body.mode === 'manual' || body.mode === 'teach' || body.mode === 'annotate' ? body.mode : 'manual',
                typeof body.savedReference === 'string' ? body.savedReference : undefined,
            );
        case 'beginAuthoring':
            if (body.activity === 'annotate') {
                return await client.beginAuthoring({ activity: 'annotate' });
            }
            if (body.activity === 'teach') {
                const teachKind = body.teachKind === 'recovery' || body.teachKind === 'demonstration'
                    ? body.teachKind
                    : 'procedure';
                return await client.beginAuthoring({ activity: 'teach', teachKind });
            }
            throw new ProductFaultError(preconditionFault('ERR_BAD_ARGS', 'The requested authoring activity is not valid.'));
        case 'endAuthoring':
            return await client.endAuthoring(body.outcome === 'saved' ? 'saved' : 'discarded');
        case 'librarySummary':
            return await client.librarySummary();
        default:
            throw new ProductFaultError(preconditionFault('ERR_BAD_ARGS', 'The requested product action is not supported.'));
    }
};

export type ProductMessageReply =
    | { ok: true; data?: unknown }
    | { ok: false; error: ProductFault };

/** Content-side client: proxies each product call to the SW which holds the
 *  CORS-free HTTP fetch against the configured product service. */
export const createProductMessageClient = (): ProductBackendClient => {
    const call = async (request: ProductRequestEnvelope): Promise<unknown> => {
        const reply: ProductMessageReply | undefined = await chrome.runtime.sendMessage({
            type: MSG.PRODUCT,
            request,
        });
        if (reply?.ok) {
            return reply.data;
        }
        throw new ProductFaultError(reply?.error && isProductFault(reply.error) ? reply.error : transportFault());
    };
    const workbench: WorkbenchBackendClient = {
        snapshot: () => call({verb: 'workbenchSnapshot'}) as Promise<BackendWorkbenchSnapshot>,
        chatOpen: (chatId) => call({verb: 'chatOpen', chatId}) as Promise<BackendChatDocument>,
        chatCreate: (title) => call({verb: 'chatCreate', ...(title === undefined ? {} : {title})}) as Promise<BackendChatDocument>,
        chatRename: (chatId, title) => call({verb: 'chatRename', chatId, title}) as Promise<BackendChatDocument>,
        chatArchive: (chatId) => call({verb: 'chatArchive', chatId}) as Promise<boolean>,
        chatGet: (chatId) => call({verb: 'chatGet', chatId}) as Promise<BackendChatDocument>,
        chatEvents: (chatId, afterSeq) => call({verb: 'chatEvents', chatId, afterSeq}) as Promise<BackendChatDelta>,
        chatAppendUser: (chatId, text, attachments, tabName) => call({
            verb: 'chatAppendUser',
            chatId,
            text,
            ...(attachments === undefined ? {} : {attachments}),
            ...(tabName === undefined ? {} : {tabName}),
        }) as Promise<BackendChatAppendResult>,
        chatAmend: (chatId, text) => call({verb: 'chatAmend', chatId, text}) as Promise<BackendChatAmendResult>,
        chatBranch: (chatId, turnId) => call({verb: 'chatBranch', chatId, turnId}) as Promise<BackendChatDocument>,
        chatSelectBranch: (chatId, branchId) => call({verb: 'chatSelectBranch', chatId, branchId}) as Promise<BackendChatDocument>,
        chatEditUser: (chatId, turnId, text, tabName) => call({verb: 'chatEditUser', chatId, turnId, text, ...(tabName === undefined ? {} : {tabName})}) as Promise<BackendChatAppendResult>,
        chatRegenerate: (chatId, turnId, tabName) => call({verb: 'chatRegenerate', chatId, turnId, ...(tabName === undefined ? {} : {tabName})}) as Promise<BackendChatAppendResult>,
        chatPause: (sessionId) => call({verb: 'chatPause', sessionId}) as Promise<BackendChatTurnControl | null>,
        chatResume: (sessionId) => call({verb: 'chatResume', sessionId}) as Promise<BackendChatTurnControl | null>,
        chatStop: (sessionId) => call({verb: 'chatStop', sessionId}) as Promise<BackendChatTurnControl | null>,
        buildPropose: (chatId, source, instruction, programName) => call({verb: 'buildPropose', chatId, source, instruction, ...(programName === undefined ? {} : {programName})}) as Promise<BackendBuildProposeResult>,
        buildCommit: (proposalId) => call({verb: 'buildCommit', proposalId}) as Promise<BackendChatDocument>,
        buildDiscard: (proposalId, reason) => call({verb: 'buildDiscard', proposalId, ...(reason === undefined ? {} : {reason})}) as Promise<BackendChatDocument>,
        programDraftGet: () => call({verb: 'programDraftGet'}) as Promise<BackendProgramDraft>,
        programDraftUpdate: (source) => call({verb: 'programDraftUpdate', source}) as Promise<BackendProgramDraft>,
        programDraftDiscard: () => call({verb: 'programDraftDiscard'}) as Promise<BackendProgramDraft>,
        programList: () => call({verb: 'programList'}) as Promise<readonly BackendProgramListItem[]>,
        programOpen: (name) => call({verb: 'programOpen', name}) as Promise<BackendProgramDocument>,
        programCreate: (name, source) => call({verb: 'programCreate', name, ...(source === undefined ? {} : {source})}) as Promise<BackendProgramDocument>,
        programUpdateDraft: (documentId, source) => call({verb: 'programUpdateDraft', documentId, source}) as Promise<BackendProgramDocument>,
        programValidate: (documentId) => call({verb: 'programValidate', documentId}) as Promise<BackendProgramValidationResult>,
        programValidateSource: (source, programName) => call({verb: 'programValidateSource', source, ...(programName === undefined ? {} : {programName})}) as Promise<BackendProgramAnalysis>,
        programSave: (documentId, expectedRevision) => call({verb: 'programSave', documentId, ...(expectedRevision === undefined ? {} : {expectedRevision})}) as Promise<BackendProgramSaveResult>,
        programReload: (documentId) => call({verb: 'programReload', documentId}) as Promise<BackendProgramDocument>,
        programClose: (documentId, discardChanges) => call({verb: 'programClose', documentId, ...(discardChanges === undefined ? {} : {discardChanges})}) as Promise<BackendProgramCloseResult>,
        resourceList: () => call({verb: 'resourceList'}) as Promise<readonly Readonly<{kind: BackendResourceKind; name: string; revision: string}>[]>,
        resourceOpen: (kind, name) => call({verb: 'resourceOpen', kind, name}) as Promise<BackendResourceDocument>,
        resourceRead: (documentId) => call({verb: 'resourceRead', documentId}) as Promise<BackendResourceDocument>,
        resourceUpdateDraft: (documentId, source) => call({verb: 'resourceUpdateDraft', documentId, source}) as Promise<BackendResourceDocument>,
        resourceValidate: (documentId) => call({verb: 'resourceValidate', documentId}) as Promise<BackendResourceDocument>,
        resourceSave: (documentId) => call({verb: 'resourceSave', documentId}) as Promise<BackendResourceSaveResult>,
        resourceRename: (documentId, newName) => call({verb: 'resourceRename', documentId, newName}) as Promise<BackendResourceRenameResult>,
        resourceReload: (documentId) => call({verb: 'resourceReload', documentId}) as Promise<BackendResourceDocument>,
        resourceClose: (documentId, discardChanges) => call({verb: 'resourceClose', documentId, ...(discardChanges === undefined ? {} : {discardChanges})}) as Promise<BackendResourceCloseResult>,
        entityReveal: (revealTarget, mode, highlightMs) => call({verb: 'entityReveal', revealTarget, mode, ...(highlightMs === undefined ? {} : {highlightMs})}) as Promise<BackendEntityRevealResult>,
        runStart: (automationName, expectedRevision, input, breakpoints) => call({verb: 'runStart', automationName, ...(expectedRevision === undefined ? {} : {expectedRevision}), ...(input === undefined ? {} : {input}), ...(breakpoints === undefined ? {} : {breakpoints})}) as Promise<BackendRunStartResult>,
        runStartSource: (source, sourceHash, automationName, input, breakpoints) => call({verb: 'runStartSource', source, sourceHash, ...(automationName === undefined ? {} : {automationName}), ...(input === undefined ? {} : {input}), ...(breakpoints === undefined ? {} : {breakpoints})}) as Promise<BackendRunStartResult>,
        runGet: (runId) => call({verb: 'runGet', runId}) as Promise<BackendAutomationRun | null>,
        runHistory: (limit, cursor) => call({
            verb: 'runHistory',
            ...(limit === undefined ? {} : {limit}),
            ...(cursor === undefined ? {} : {cursor}),
        }) as Promise<BackendRunHistoryPage>,
        runEvents: (runId) => call({verb: 'runEvents', runId}) as Promise<readonly BackendRunEvent[]>,
        runPause: (runId) => call({verb: 'runPause', runId}) as Promise<BackendRunControlResult>,
        runResume: (runId) => call({verb: 'runResume', runId}) as Promise<BackendRunControlResult>,
        runStepInto: (runId) => call({verb: 'runStepInto', runId}) as Promise<BackendRunControlResult>,
        runStepOver: (runId) => call({verb: 'runStepOver', runId}) as Promise<BackendRunControlResult>,
        runStepOut: (runId) => call({verb: 'runStepOut', runId}) as Promise<BackendRunControlResult>,
        runApprove: (runId, interactionId) => call({verb: 'runApprove', runId, interactionId}) as Promise<BackendRunControlResult>,
        runDeny: (runId, interactionId, reason) => call({verb: 'runDeny', runId, interactionId, ...(reason === undefined ? {} : {reason})}) as Promise<BackendRunControlResult>,
        runRestart: (runId) => call({verb: 'runRestart', runId}) as Promise<BackendRunRestartResult>,
        runStop: (runId, reason) => call({verb: 'runStop', runId, ...(reason === undefined ? {} : {reason})}) as Promise<BackendRunControlResult>,
    };
    return {
        workspaceView: () => call({ verb: 'workspaceView' }) as Promise<BackendWorkspaceView>,
        modelStatus: () => call({verb: 'modelStatus'}) as Promise<BackendModelSetupStatus>,
        planExcel: (input) => call({verb: 'planExcel', input}),
        configureModel: (input) => call({
            verb: 'configureModel',
            provider: input.provider,
            model: input.model,
            baseUrl: input.baseUrl,
            ...(input.apiKey === undefined ? {} : {apiKey: input.apiKey}),
            ...(input.thinkingLevel === undefined ? {} : {thinkingLevel: input.thinkingLevel}),
        }) as Promise<BackendModelSetupStatus>,
        testModel: (input) => call({
            verb: 'testModel',
            provider: input.provider,
            model: input.model,
            baseUrl: input.baseUrl,
            ...(input.apiKey === undefined ? {} : {apiKey: input.apiKey}),
            ...(input.thinkingLevel === undefined ? {} : {thinkingLevel: input.thinkingLevel}),
        }) as Promise<BackendModelTestResult>,
        listTasks: () => call({ verb: 'listTasks' }) as Promise<BackendTaskList>,
        startTask: (prompt) => call({ verb: 'startTask', prompt }) as Promise<BackendTaskView>,
        taskView: (taskId) => call({ verb: 'taskView', taskId }) as Promise<BackendTaskView>,
        taskDiagnostics: (taskId) => call({ verb: 'taskDiagnostics', taskId }) as Promise<BackendTaskDiagnostics>,
        events: (taskId, afterSeq) => call({ verb: 'events', taskId, afterSeq }) as Promise<BackendEventsResponse>,
        pauseTask: (taskId) => call({ verb: 'pauseTask', taskId }) as Promise<BackendTaskView>,
        resumeTask: (taskId) => call({ verb: 'resumeTask', taskId }) as Promise<BackendTaskView>,
        stopTask: (taskId) => call({ verb: 'stopTask', taskId }) as Promise<BackendTaskView>,
        retryTask: (taskId) => call({ verb: 'retryTask', taskId }) as Promise<BackendTaskView>,
        saveAutomation: (taskId, name) =>
            call({ verb: 'saveAutomation', taskId, name }) as Promise<{saved: boolean; name: string; reason?: 'conflict'}>,
        approve: (taskId, interactionToken) =>
            call({ verb: 'approve', taskId, interactionToken }) as Promise<BackendTaskView>,
        deny: (taskId, interactionToken, reason, requestedAlternative) =>
            call({ verb: 'deny', taskId, interactionToken, reason, requestedAlternative }) as Promise<BackendTaskView>,
        answer: (taskId, interactionToken, value) =>
            call({ verb: 'answer', taskId, interactionToken, value }) as Promise<BackendTaskView>,
        chooseRecovery: (taskId, interactionToken, optionId) =>
            call({ verb: 'recovery', taskId, interactionToken, optionId }) as Promise<BackendTaskView>,
        beginGuidance: (taskId, interactionToken, mode) =>
            call({ verb: 'takeover', taskId, interactionToken, mode }) as Promise<BackendTaskView>,
        returnControl: (taskId, interactionToken, mode, savedReference) =>
            call({ verb: 'returnControl', taskId, interactionToken, mode, savedReference }) as Promise<BackendTaskView>,
        beginAuthoring: (input) =>
            call({
                verb: 'beginAuthoring',
                activity: input.activity,
                ...(input.activity === 'teach' ? { teachKind: input.teachKind } : {}),
            }) as Promise<BackendWorkspaceView>,
        endAuthoring: (outcome) => call({ verb: 'endAuthoring', outcome }) as Promise<BackendWorkspaceView>,
        librarySummary: () => call({ verb: 'librarySummary' }) as Promise<BackendLibrarySummary>,
        workbench,
    };
};

/** Action is only a transport envelope. Canonical ProductFault is preserved
 * byte-for-byte when present; legacy/non-product failures receive one safe
 * fallback projection here and never expose the raw Action message. */
export type ProductActionReplyLike = Readonly<{
    v: number;
    type: string;
    payload?: unknown;
    replyTo?: string;
}>;

const fallbackActionFault = (code: string): ProductFault => {
    if (code === 'ERR_STALE' || code === 'ERR_INTERACTION_CONCURRENCY' || code === 'ERR_NOT_FOUND'
        || code === 'ERR_WORKSPACE_SNAPSHOT_NOT_FOUND') {
        return productClientFault('ERR_STALE', 'stale', 'The product view is out of date. Refresh and try again.');
    }
    if (code === 'ERR_CONFLICT' || code === 'ERR_ACTIVITY_CONFLICT') {
        return productClientFault('ERR_CONFLICT', 'conflict', 'The workspace changed before this action could be applied.', 'workspace', true);
    }
    if (code === 'ERR_BAD_ARGS' || code === 'ERR_BAD_STATE') {
        return preconditionFault(code, 'This product action is not valid in the current state.');
    }
    if (code === 'ERR_UNSUPPORTED') {
        return productClientFault('ERR_UNSUPPORTED', 'unsupported', 'This product action is not supported.');
    }
    if (code === 'ERR_TIMEOUT' || code === 'ERR_CLOSED' || code === 'ERR_CONNECT' || code === 'ERR_RECONNECT') {
        return transportFault();
    }
    return productClientFault('ERR_INTERNAL', 'internal', 'The product action failed.');
};

export const productReplyFromAction = (reply: ProductActionReplyLike): ProductMessageReply => {
    if (reply.type.endsWith('.result')) {
        return { ok: true, data: reply.payload };
    }
    const record = isRecord(reply.payload) ? reply.payload : {};
    const code = typeof record.code === 'string' ? record.code : 'ERR_INTERNAL';
    const details = isRecord(record.details) ? record.details : undefined;
    const fault = isProductFault(details?.productFault) ? details.productFault : fallbackActionFault(code);
    return {
        ok: false,
        error: fault,
    };
};
