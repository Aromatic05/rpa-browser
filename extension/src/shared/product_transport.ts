/**
 * Product backend transport — the typed product command surface shared by the
 * product UI (content side) and the SW. The ordinary product path runs over
 * the trusted workspace WebSocket as ONE `agent.product` Action; the SW never
 * reads service base URLs from chrome.storage and no token crosses into the
 * page. `createProductHttpClient` remains only as a direct/external utility
 * for tests and tooling that speak the `/agent/product` HTTP surface.
 *
 * Route authority: agent/src/agent/service/server.ts (`/agent/product`) and
 * agent/src/agent/service/control.ts (`agent.product` Action dispatch).
 */

import { MSG } from './protocol.js';

export type BackendTaskView = Record<string, unknown>;
export type BackendWorkspaceView = Record<string, unknown>;
export type BackendEvent = Record<string, unknown>;
export type BackendTaskList = Readonly<{ active: readonly BackendTaskView[]; history: readonly BackendTaskView[] }>;
export type BackendEventsResponse = Readonly<{ events: readonly BackendEvent[]; nextSeq: number; gap: boolean }>;
export type BackendLibrarySummary = Record<string, unknown>;
export type BackendModelSetupStatus = Readonly<{
    configured: boolean;
    credentialConfigured: boolean;
    provider?: string;
    model?: string;
    baseUrl?: string;
}>;

export type BackendDslDiagnostic = Readonly<{code: string; message: string; path?: string}>;
export type BackendProgramDocument = Readonly<{
    documentId: string;
    workflowName: string;
    programName: string;
    persistedRevision: string;
    draftSource: string;
    dirty: boolean;
    diagnostics: readonly BackendDslDiagnostic[];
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
export type BackendProgramSourceValidation = Readonly<{valid: boolean; diagnostics: readonly BackendDslDiagnostic[]}>;
export type BackendProgramValidationResult = Readonly<{
    valid: boolean;
    diagnostics: readonly BackendDslDiagnostic[];
    document: BackendProgramDocument;
}>;
export type BackendProgramSaveResult =
    | Readonly<{ok: true; document: BackendProgramDocument}>
    | Readonly<{ok: false; reason: 'conflict'; document: BackendProgramDocument; conflict: NonNullable<BackendProgramDocument['saveConflict']>}>
    | Readonly<{ok: false; reason: 'validation'; document: BackendProgramDocument; diagnostics: readonly BackendDslDiagnostic[]}>;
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
    pageKind?: string;
    urlPattern?: string;
    ruleCount?: number;
    bindingCount?: number;
}>;
export type BackendResourceSaveResult =
    | Readonly<{ok: true; document: BackendResourceDocument}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_NOT_EDITABLE' | 'ERR_RESOURCE_INVALID' | 'ERR_RESOURCE_CONFLICT'; document: BackendResourceDocument}>;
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

export type BackendChatBlock =
    | Readonly<{kind: 'user_message'; blockId: string; text: string; createdAt: number}>
    | Readonly<{kind: 'assistant_message'; blockId: string; text: string; status: 'streaming' | 'complete' | 'failed'; startedAt: number; finishedAt?: number; error?: Readonly<{code: string; message: string}>}>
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
    turns: readonly Readonly<{turnId: string}>[];
    blocks: readonly BackendChatBlock[];
}>;
export type BackendChatAppendResult = Readonly<{
    chat: BackendChatDocument;
    turn: Readonly<{turnId: string; sessionId?: string; userMessageId: string; assistantMessageId: string; createdAt: number}>;
    assistantMessageId: string;
    sessionId: string;
}>;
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
        resolved: readonly Readonly<{interactionId: string; status: string}>[];
    }>;
    recovery: Readonly<{
        active?: Readonly<{checkpointId: string; name?: string}>;
        attempts: number;
        lastOutcome?: 'recovered' | 'failed' | 'blocked' | 'none';
    }>;
    failure?: Readonly<{code: string; message: string; kind: string; location?: BackendRunLocation}>;
    provenance: Readonly<{
        closureId?: string;
        dependencies: readonly Readonly<{kind: 'procedure' | 'recovery' | 'page_knowledge' | 'resolve'; id: string; revision?: string}>[];
    }>;
    controls: Readonly<{
        pause: BackendRunControlCapability;
        resume: BackendRunControlCapability;
        stop: BackendRunControlCapability;
    }>;
    eventSequence: number;
}>;
export type BackendRunEvent = Readonly<{runId: string; sequence: number; occurredAt: number; kind: string}>;
export type BackendRunStartResult =
    | Readonly<{status: 'started'; run: BackendAutomationRun}>
    | Readonly<{status: 'not_found'; automationName: string}>
    | Readonly<{status: 'conflict'; automationName: string; expectedRevision: string; actualRevision: string}>
    | Readonly<{status: 'duplicate'; runId: string}>;
export type BackendRunControlResult =
    | Readonly<{ok: true; run: BackendAutomationRun}>
    | Readonly<{ok: false; run: BackendAutomationRun | null; reason: string}>;
export type BackendWorkbenchSnapshot = Readonly<{
    workspace: string;
    modelConfigured: boolean;
    defaultChatId?: string;
    chats: readonly string[];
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
    chatGet(chatId: string): Promise<BackendChatDocument>;
    chatAppendUser(chatId: string, text: string, tabName?: string): Promise<BackendChatAppendResult>;
    chatPause(sessionId: string): Promise<BackendChatTurnControl | null>;
    chatResume(sessionId: string): Promise<BackendChatTurnControl | null>;
    chatStop(sessionId: string): Promise<BackendChatTurnControl | null>;
    buildPropose(chatId: string, source: string, instruction: string, programName?: string): Promise<BackendBuildProposeResult>;
    buildCommit(proposalId: string): Promise<BackendChatDocument>;
    buildDiscard(proposalId: string, reason?: string): Promise<BackendChatDocument>;
    programList(): Promise<readonly BackendProgramListItem[]>;
    programOpen(name: string): Promise<BackendProgramDocument>;
    programCreate(name: string, source?: string): Promise<BackendProgramDocument>;
    programUpdateDraft(documentId: string, source: string): Promise<BackendProgramDocument>;
    programValidate(documentId: string): Promise<BackendProgramValidationResult>;
    programValidateSource(source: string, programName?: string): Promise<BackendProgramSourceValidation>;
    programSave(documentId: string, expectedRevision?: string | null): Promise<BackendProgramSaveResult>;
    programReload(documentId: string): Promise<BackendProgramDocument>;
    programClose(documentId: string, discardChanges?: boolean): Promise<BackendProgramCloseResult>;
    resourceList(): Promise<readonly Readonly<{kind: BackendResourceKind; name: string; revision: string}>[]>;
    resourceOpen(kind: BackendResourceKind, name: string): Promise<BackendResourceDocument>;
    resourceRead(documentId: string): Promise<BackendResourceDocument>;
    resourceUpdateDraft(documentId: string, source: string): Promise<BackendResourceDocument>;
    resourceValidate(documentId: string): Promise<BackendResourceDocument>;
    resourceSave(documentId: string): Promise<BackendResourceSaveResult>;
    resourceReload(documentId: string): Promise<BackendResourceDocument>;
    resourceClose(documentId: string, discardChanges?: boolean): Promise<BackendResourceCloseResult>;
    entityReveal(revealTarget: string, mode: 'hover' | 'reveal', highlightMs?: number): Promise<BackendEntityRevealResult>;
    runStart(automationName: string, expectedRevision?: string, input?: Record<string, unknown>): Promise<BackendRunStartResult>;
    runGet(runId: string): Promise<BackendAutomationRun | null>;
    runEvents(runId: string): Promise<readonly BackendRunEvent[]>;
    runPause(runId: string): Promise<BackendRunControlResult>;
    runResume(runId: string): Promise<BackendRunControlResult>;
    runStop(runId: string, reason?: string): Promise<BackendRunControlResult>;
}>;

export type GuidanceMode = 'manual' | 'teach' | 'annotate';

export type TeachKind = 'procedure' | 'recovery' | 'demonstration';

export type AuthoringActivity = 'teach' | 'annotate';

export type AuthoringOutcome = 'saved' | 'discarded';

export type ProductTransportErrorCode =
    | 'unreachable'
    | 'auth'
    | 'not_found'
    | 'stale'
    | 'conflict'
    | 'bad_args'
    | 'http';

export class ProductTransportError extends Error {
    readonly code: ProductTransportErrorCode;
    readonly status?: number;
    readonly detailCode?: string;

    constructor(
        code: ProductTransportErrorCode,
        message: string,
        details?: { status?: number; detailCode?: string },
    ) {
        super(message);
        this.name = 'ProductTransportError';
        this.code = code;
        this.status = details?.status;
        this.detailCode = details?.detailCode;
    }
}

export const isProductTransportError = (error: unknown): error is ProductTransportError =>
    error instanceof ProductTransportError;

/** Typed product command surface resolved for one agent product request. */
export interface ProductBackendClient {
    workspaceView(): Promise<BackendWorkspaceView>;
    modelStatus?(): Promise<BackendModelSetupStatus>;
    configureModel?(input: Readonly<{provider: string; model: string; baseUrl: string; apiKey?: string}>): Promise<BackendModelSetupStatus>;
    listTasks(): Promise<BackendTaskList>;
    startTask(prompt: string): Promise<BackendTaskView>;
    taskView(taskId: string): Promise<BackendTaskView>;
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

const toError = (res: {status: number}, body: unknown): ProductTransportError => {
    const record = isRecord(body) ? body : {};
    const detailCode = typeof record.code === 'string' ? record.code : undefined;
    const message =
        (typeof record.error === 'string' && record.error.trim() ? record.error.trim() : '')
        || (typeof record.message === 'string' && record.message.trim() ? record.message.trim() : '')
        || `HTTP ${String(res.status)}`;
    const status = res.status;
    if (status === 401 || status === 403) {
        return new ProductTransportError('auth', message, { status, detailCode });
    }
    if (status === 404) {
        return new ProductTransportError('not_found', message, { status, detailCode });
    }
    if (status === 409 && (detailCode === 'ERR_STALE' || detailCode === 'ERR_INTERACTION_CONCURRENCY')) {
        return new ProductTransportError('stale', message, { status, detailCode });
    }
    if (status === 409) {
        return new ProductTransportError('conflict', message, { status, detailCode });
    }
    if (status === 400) {
        return new ProductTransportError('bad_args', message, { status, detailCode });
    }
    return new ProductTransportError('http', message, { status, detailCode });
};

export type ProductHttpClientOptions = {
    baseUrl: string;
    fetch?: typeof fetch;
};

export const createProductHttpClient = (options: ProductHttpClientOptions): ProductBackendClient => {
    const fetcher = options.fetch ?? fetch;
    const base = options.baseUrl.trim().replace(/\/+$/u, '');
    if (!/^https?:\/\//u.test(base)) {
        throw new ProductTransportError('unreachable', 'product service base URL must be an absolute http(s) URL');
    }

    const request = async <T>(method: 'GET' | 'POST', urlPath: string, body?: unknown): Promise<T> => {
        let res: Response;
        try {
            res = await fetcher(`${base}${urlPath}`, {
                method,
                headers: { 'content-type': 'application/json' },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
        } catch (error) {
            throw new ProductTransportError(
                'unreachable',
                error instanceof Error ? error.message : 'network request failed',
            );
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
            throw new ProductTransportError('unreachable', 'empty or malformed product response');
        }
    };

    return {
        workspaceView: () => request('GET', '/agent/product'),
        listTasks: () => request('GET', '/agent/product/tasks'),
        startTask: (prompt) => request('POST', '/agent/product/tasks', { prompt }),
        taskView: (taskId) => request('GET', taskBase(taskId)),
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
    | { verb: 'configureModel'; provider: string; model: string; baseUrl: string; apiKey?: string }
    | { verb: 'listTasks' }
    | { verb: 'startTask'; prompt: string; tabName?: string }
    | { verb: 'taskView'; taskId: string }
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
    | {verb: 'chatGet'; chatId: string} | {verb: 'chatAppendUser'; chatId: string; text: string; tabName?: string}
    | {verb: 'chatPause'; sessionId: string} | {verb: 'chatResume'; sessionId: string} | {verb: 'chatStop'; sessionId: string}
    | {verb: 'buildPropose'; chatId: string; source: string; instruction: string; programName?: string}
    | {verb: 'buildCommit'; proposalId: string}
    | {verb: 'buildDiscard'; proposalId: string; reason?: string}
    | {verb: 'programList'} | {verb: 'programOpen'; name: string} | {verb: 'programCreate'; name: string; source?: string}
    | {verb: 'programUpdateDraft'; documentId: string; source: string} | {verb: 'programValidate'; documentId: string}
    | {verb: 'programValidateSource'; source: string; programName?: string}
    | {verb: 'programSave'; documentId: string; expectedRevision?: string | null} | {verb: 'programReload'; documentId: string}
    | {verb: 'programClose'; documentId: string; discardChanges?: boolean}
    | {verb: 'resourceList'} | {verb: 'resourceOpen'; kind: BackendResourceKind; name: string}
    | {verb: 'resourceRead'; documentId: string} | {verb: 'resourceUpdateDraft'; documentId: string; source: string}
    | {verb: 'resourceValidate'; documentId: string} | {verb: 'resourceSave'; documentId: string}
    | {verb: 'resourceReload'; documentId: string} | {verb: 'resourceClose'; documentId: string; discardChanges?: boolean}
    | {verb: 'entityReveal'; revealTarget: string; mode: 'hover' | 'reveal'; highlightMs?: number}
    | {verb: 'runStart'; automationName: string; expectedRevision?: string; input?: Record<string, unknown>}
    | {verb: 'runGet'; runId: string} | {verb: 'runEvents'; runId: string}
    | {verb: 'runPause'; runId: string} | {verb: 'runResume'; runId: string} | {verb: 'runStop'; runId: string; reason?: string};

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
            case 'chatGet': return await wb.chatGet(String(body.chatId));
            case 'chatAppendUser': return await wb.chatAppendUser(String(body.chatId), String(body.text), typeof body.tabName === 'string' ? body.tabName : undefined);
            case 'chatPause': return await wb.chatPause(String(body.sessionId));
            case 'chatResume': return await wb.chatResume(String(body.sessionId));
            case 'chatStop': return await wb.chatStop(String(body.sessionId));
            case 'buildPropose': return await wb.buildPropose(String(body.chatId), typeof body.source === 'string' ? body.source : '', String(body.instruction), typeof body.programName === 'string' ? body.programName : undefined);
            case 'buildCommit': return await wb.buildCommit(String(body.proposalId));
            case 'buildDiscard': return await wb.buildDiscard(String(body.proposalId), typeof body.reason === 'string' ? body.reason : undefined);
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
            case 'resourceReload': return await wb.resourceReload(String(body.documentId));
            case 'resourceClose': return await wb.resourceClose(String(body.documentId), body.discardChanges === true);
            case 'entityReveal': return await wb.entityReveal(String(body.revealTarget), body.mode === 'hover' ? 'hover' : 'reveal', typeof body.highlightMs === 'number' ? body.highlightMs : undefined);
            case 'runStart': return await wb.runStart(String(body.automationName), typeof body.expectedRevision === 'string' ? body.expectedRevision : undefined, typeof body.input === 'object' && body.input !== null && !Array.isArray(body.input) ? body.input as Record<string, unknown> : undefined);
            case 'runGet': return await wb.runGet(String(body.runId));
            case 'runEvents': return await wb.runEvents(String(body.runId));
            case 'runPause': return await wb.runPause(String(body.runId));
            case 'runResume': return await wb.runResume(String(body.runId));
            case 'runStop': return await wb.runStop(String(body.runId), typeof body.reason === 'string' ? body.reason : undefined);
        }
    }
    switch (body.verb) {
        case 'workspaceView':
            return await client.workspaceView();
        case 'modelStatus':
            if (!client.modelStatus) {throw new ProductTransportError('bad_args', 'model settings are unavailable');}
            return await client.modelStatus();
        case 'configureModel':
            if (!client.configureModel) {throw new ProductTransportError('bad_args', 'model settings are unavailable');}
            return await client.configureModel({
                provider: typeof body.provider === 'string' ? body.provider : '',
                model: typeof body.model === 'string' ? body.model : '',
                baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
                ...(typeof body.apiKey === 'string' ? {apiKey: body.apiKey} : {}),
            });
        case 'listTasks':
            return await client.listTasks();
        case 'startTask':
            return await client.startTask(typeof body.prompt === 'string' ? body.prompt : '');
        case 'taskView':
            return await client.taskView(typeof body.taskId === 'string' ? body.taskId : '');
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
            throw new ProductTransportError('bad_args', `unsupported authoring activity: ${String(body.activity)}`);
        case 'endAuthoring':
            return await client.endAuthoring(body.outcome === 'saved' ? 'saved' : 'discarded');
        case 'librarySummary':
            return await client.librarySummary();
        default:
            throw new ProductTransportError('bad_args', `unsupported product request verb: ${String(body.verb)}`);
    }
};

export type ProductMessageError = {
    code: ProductTransportErrorCode;
    message: string;
    status?: number;
    detailCode?: string;
};

export type ProductMessageReply =
    | { ok: true; data?: unknown }
    | { ok: false; error: ProductMessageError };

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
        const failed = reply?.error ?? { code: 'unreachable' as const, message: 'product transport failed' };
        throw new ProductTransportError(failed.code, failed.message, {
            status: failed.status,
            detailCode: failed.detailCode,
        });
    };
    const workbench: WorkbenchBackendClient = {
        snapshot: () => call({verb: 'workbenchSnapshot'}) as Promise<BackendWorkbenchSnapshot>,
        chatOpen: (chatId) => call({verb: 'chatOpen', chatId}) as Promise<BackendChatDocument>,
        chatCreate: (title) => call({verb: 'chatCreate', ...(title === undefined ? {} : {title})}) as Promise<BackendChatDocument>,
        chatGet: (chatId) => call({verb: 'chatGet', chatId}) as Promise<BackendChatDocument>,
        chatAppendUser: (chatId, text, tabName) => call({verb: 'chatAppendUser', chatId, text, ...(tabName === undefined ? {} : {tabName})}) as Promise<BackendChatAppendResult>,
        chatPause: (sessionId) => call({verb: 'chatPause', sessionId}) as Promise<BackendChatTurnControl | null>,
        chatResume: (sessionId) => call({verb: 'chatResume', sessionId}) as Promise<BackendChatTurnControl | null>,
        chatStop: (sessionId) => call({verb: 'chatStop', sessionId}) as Promise<BackendChatTurnControl | null>,
        buildPropose: (chatId, source, instruction, programName) => call({verb: 'buildPropose', chatId, source, instruction, ...(programName === undefined ? {} : {programName})}) as Promise<BackendBuildProposeResult>,
        buildCommit: (proposalId) => call({verb: 'buildCommit', proposalId}) as Promise<BackendChatDocument>,
        buildDiscard: (proposalId, reason) => call({verb: 'buildDiscard', proposalId, ...(reason === undefined ? {} : {reason})}) as Promise<BackendChatDocument>,
        programList: () => call({verb: 'programList'}) as Promise<readonly BackendProgramListItem[]>,
        programOpen: (name) => call({verb: 'programOpen', name}) as Promise<BackendProgramDocument>,
        programCreate: (name, source) => call({verb: 'programCreate', name, ...(source === undefined ? {} : {source})}) as Promise<BackendProgramDocument>,
        programUpdateDraft: (documentId, source) => call({verb: 'programUpdateDraft', documentId, source}) as Promise<BackendProgramDocument>,
        programValidate: (documentId) => call({verb: 'programValidate', documentId}) as Promise<BackendProgramValidationResult>,
        programValidateSource: (source, programName) => call({verb: 'programValidateSource', source, ...(programName === undefined ? {} : {programName})}) as Promise<BackendProgramSourceValidation>,
        programSave: (documentId, expectedRevision) => call({verb: 'programSave', documentId, ...(expectedRevision === undefined ? {} : {expectedRevision})}) as Promise<BackendProgramSaveResult>,
        programReload: (documentId) => call({verb: 'programReload', documentId}) as Promise<BackendProgramDocument>,
        programClose: (documentId, discardChanges) => call({verb: 'programClose', documentId, ...(discardChanges === undefined ? {} : {discardChanges})}) as Promise<BackendProgramCloseResult>,
        resourceList: () => call({verb: 'resourceList'}) as Promise<readonly Readonly<{kind: BackendResourceKind; name: string; revision: string}>[]>,
        resourceOpen: (kind, name) => call({verb: 'resourceOpen', kind, name}) as Promise<BackendResourceDocument>,
        resourceRead: (documentId) => call({verb: 'resourceRead', documentId}) as Promise<BackendResourceDocument>,
        resourceUpdateDraft: (documentId, source) => call({verb: 'resourceUpdateDraft', documentId, source}) as Promise<BackendResourceDocument>,
        resourceValidate: (documentId) => call({verb: 'resourceValidate', documentId}) as Promise<BackendResourceDocument>,
        resourceSave: (documentId) => call({verb: 'resourceSave', documentId}) as Promise<BackendResourceSaveResult>,
        resourceReload: (documentId) => call({verb: 'resourceReload', documentId}) as Promise<BackendResourceDocument>,
        resourceClose: (documentId, discardChanges) => call({verb: 'resourceClose', documentId, ...(discardChanges === undefined ? {} : {discardChanges})}) as Promise<BackendResourceCloseResult>,
        entityReveal: (revealTarget, mode, highlightMs) => call({verb: 'entityReveal', revealTarget, mode, ...(highlightMs === undefined ? {} : {highlightMs})}) as Promise<BackendEntityRevealResult>,
        runStart: (automationName, expectedRevision, input) => call({verb: 'runStart', automationName, ...(expectedRevision === undefined ? {} : {expectedRevision}), ...(input === undefined ? {} : {input})}) as Promise<BackendRunStartResult>,
        runGet: (runId) => call({verb: 'runGet', runId}) as Promise<BackendAutomationRun | null>,
        runEvents: (runId) => call({verb: 'runEvents', runId}) as Promise<readonly BackendRunEvent[]>,
        runPause: (runId) => call({verb: 'runPause', runId}) as Promise<BackendRunControlResult>,
        runResume: (runId) => call({verb: 'runResume', runId}) as Promise<BackendRunControlResult>,
        runStop: (runId, reason) => call({verb: 'runStop', runId, ...(reason === undefined ? {} : {reason})}) as Promise<BackendRunControlResult>,
    };
    return {
        workspaceView: () => call({ verb: 'workspaceView' }) as Promise<BackendWorkspaceView>,
        modelStatus: () => call({verb: 'modelStatus'}) as Promise<BackendModelSetupStatus>,
        configureModel: (input) => call({
            verb: 'configureModel',
            provider: input.provider,
            model: input.model,
            baseUrl: input.baseUrl,
            ...(input.apiKey === undefined ? {} : {apiKey: input.apiKey}),
        }) as Promise<BackendModelSetupStatus>,
        listTasks: () => call({ verb: 'listTasks' }) as Promise<BackendTaskList>,
        startTask: (prompt) => call({ verb: 'startTask', prompt }) as Promise<BackendTaskView>,
        taskView: (taskId) => call({ verb: 'taskView', taskId }) as Promise<BackendTaskView>,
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

/** Action-plane classification of an `agent.product` reply from the SW's
 *  trusted WebSocket; the UI keeps consuming only ProductMessageReply. */
export type ProductActionReplyLike = Readonly<{
    v: number;
    type: string;
    payload?: unknown;
    replyTo?: string;
}>;

const ACTION_ERROR_CODE_TO_TRANSPORT: Record<string, ProductTransportErrorCode> = {
    ERR_STALE: 'stale',
    ERR_INTERACTION_CONCURRENCY: 'stale',
    ERR_NOT_FOUND: 'not_found',
    ERR_WORKSPACE_SNAPSHOT_NOT_FOUND: 'not_found',
    ERR_CONFLICT: 'conflict',
    ERR_ACTIVITY_CONFLICT: 'conflict',
    ERR_BAD_STATE: 'conflict',
    ERR_BAD_ARGS: 'bad_args',
    ERR_UNSUPPORTED: 'bad_args',
    ERR_TIMEOUT: 'unreachable',
    ERR_CLOSED: 'unreachable',
    ERR_CONNECT: 'unreachable',
    ERR_RECONNECT: 'unreachable',
};

export const productReplyFromAction = (reply: ProductActionReplyLike): ProductMessageReply => {
    if (reply.type.endsWith('.result')) {
        return { ok: true, data: reply.payload };
    }
    const record = isRecord(reply.payload) ? reply.payload : {};
    const code = typeof record.code === 'string' ? record.code : 'ERR_INTERNAL';
    const message = typeof record.message === 'string' && record.message.trim().length > 0
        ? record.message
        : `product action failed: ${code}`;
    const details = isRecord(record.details) ? record.details : undefined;
    const detailCode = typeof details?.productCode === 'string' ? details.productCode : code;
    return {
        ok: false,
        error: {
            code: ACTION_ERROR_CODE_TO_TRANSPORT[code] ?? 'http',
            message,
            detailCode,
        },
    };
};
