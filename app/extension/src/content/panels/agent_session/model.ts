export type AgentSessionState = 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';

export type AgentSessionProgramSummary = Readonly<{
    source: string;
    status: string;
    text?: string;
    error?: Readonly<{code: string; message: string}> | null;
}>;

export type AgentSessionSummary = Readonly<{
    sessionId: string;
    state: AgentSessionState;
    createdAt: number;
    startedAt: number;
    endedAt: number | null;
    request: Readonly<{
        prompt: string;
        provider: string;
        model: string;
        executionMode?: string;
        source?: string;
    }>;
    result: Readonly<{
        text: string;
        executionMode?: string;
        programs?: readonly AgentSessionProgramSummary[];
    }> | null;
    error: Readonly<{code: string; message: string}> | null;
    reportAvailable: boolean;
    resumable: boolean;
}>;

export type AgentSessionReportStatus = 'completed' | 'paused' | 'failed' | 'aborted' | 'invalid';

export type AgentSessionReportSummary = Readonly<{
    run: Readonly<{provider: string; model: string; executionMode: string}>;
    terminal: Readonly<{
        status: AgentSessionReportStatus;
        output?: string;
        error?: Readonly<{code: string; message: string}> | null;
    }>;
    toolMetrics: Readonly<{
        turns: number | null;
        toolCalls: number | null;
        effectCalls: number | null;
        failedToolCalls: number | null;
        repair: Readonly<{
            rewindCalls: number | null;
            rollbackCalls: number | null;
            patchCalls: number | null;
            recomputeCalls: number | null;
            refreshCalls: number | null;
        }>;
    }> | null;
    effects: Readonly<{
        availability: string;
        worldEffectCalls: number | null;
        failedWorldChangingEffects: number | null;
        compensationEffects: number | null;
    }> | null;
    programs: readonly Readonly<{
        index: number | null;
        status: string;
        source: string;
        output?: string;
        error?: Readonly<{code: string; message: string}> | null;
        effectsExposed: boolean;
        effectCount: number | null;
    }>[];
    savedArtifacts: readonly Readonly<{kind: string; name: string; artifactRevision: string}>[];
    toolCallCount: number | null;
}>;

export type AgentSessionReportViewState = Readonly<{
    sessionId: string;
    status: 'loaded' | 'missing';
    report?: AgentSessionReportSummary | null;
}>;

export type AgentSessionLoadingKind = 'list' | 'start';

export type AgentSessionViewStatus =
    | Readonly<{kind: 'idle'}>
    | Readonly<{kind: 'loading'; loading: AgentSessionLoadingKind}>
    | Readonly<{kind: 'error'; message: string}>;

export type AgentSessionInputs = {
    prompt: string;
    provider: string;
    model: string;
    executionMode: string;
};

export const AGENT_APPROVAL_ACTOR = 'extension-operator';

export type AgentInteractionStatus = 'pending' | 'approved' | 'denied' | 'cancelled' | 'expired';

export type AgentInteractionEvidence = Readonly<{
    summary: string;
    effectName?: string;
    toolName?: string;
    riskLevel?: 'low' | 'medium' | 'high' | 'critical';
    tags?: readonly string[];
}>;

export type AgentInteractionDecision = Readonly<{
    kind: string;
    actor: string;
    at: number;
    reason?: string;
}>;

export type AgentInteraction = Readonly<{
    id: string;
    kind: string;
    status: AgentInteractionStatus;
    createdAt: number;
    deadlineAt: number;
    revision: number;
    prompt: string;
    evidence: AgentInteractionEvidence | null;
    decision: AgentInteractionDecision | null;
}>;

export type AgentSessionHandlers = {
    start: (inputs: AgentSessionInputs) => void | Promise<void>;
    list: () => void | Promise<void>;
    status: (sessionId: string) => void | Promise<void>;
    cancel: (sessionId: string) => void | Promise<void>;
    clear: () => void;
    select?: (sessionId: string) => void | Promise<void>;
    report?: (sessionId: string) => void | Promise<void>;
    prune?: (maxCount: number) => void | Promise<void>;
    approve?: (input: {sessionId: string; interactionId: string; revision: number}) => void | Promise<void>;
    deny?: (input: {sessionId: string; interactionId: string; revision: number; reason: string}) => void | Promise<void>;
};

export type AgentSessionViewOptions = {
    sessions: readonly AgentSessionSummary[];
    inputs: AgentSessionInputs;
    onInputsChange?: (patch: Partial<AgentSessionInputs>) => void;
    handlers: AgentSessionHandlers;
    report?: AgentSessionReportViewState | null;
    pruneMaxCount?: number;
    status?: AgentSessionViewStatus;
    selectedSessionId?: string | null;
    pendingCancelSessionIds?: ReadonlySet<string>;
    interactions?: readonly AgentInteraction[] | null;
    interactionsSessionId?: string | null;
    interactionsLoading?: boolean;
    pendingDecisionInteractionIds?: ReadonlySet<string>;
    denyReasons?: Readonly<Record<string, string>>;
    onDenyReasonChange?: (interactionId: string, reason: string) => void;
    interactionError?: string | null;
};

export type AgentInteractionViewModel = Readonly<{
    sessionId: string;
    id: string;
    kind: string;
    status: AgentInteractionStatus;
    revision: number;
    lines: readonly string[];
    pending: boolean;
    denyReason: string;
    denyDisabled: boolean;
    decisionText: string | null;
}>;

export type AgentSessionItemViewModel = Readonly<{
    sessionId: string;
    state: AgentSessionState;
    reportAvailable: boolean;
    resumable: boolean;
    selected: boolean;
    heading: string;
    showStatus: boolean;
    showCancel: boolean;
    cancelLabel: string;
    cancelDisabled: boolean;
    showReport: boolean;
    pausedMessage: string | null;
    approval: Readonly<{
        loading: boolean;
        error: string | null;
        empty: boolean;
        interactions: readonly AgentInteractionViewModel[];
    }> | null;
    errorText: string | null;
    resultText: string | null;
    programStatusTexts: readonly string[];
}>;

export type AgentReportViewModel = Readonly<{
    sessionId: string;
    title: string;
    missing: boolean;
    lines: readonly string[];
}>;

export type AgentSessionViewModel = Readonly<{
    inputs: AgentSessionInputs;
    status: AgentSessionViewStatus;
    startPending: boolean;
    listPending: boolean;
    startLabel: string;
    listLabel: string;
    report: AgentReportViewModel | null;
    sessions: readonly AgentSessionItemViewModel[];
    pruneMaxCount: number;
    showPrune: boolean;
    noSessions: boolean;
    interactionsSessionId: string | null;
    interactionsLoading: boolean;
    interactionError: string | null;
    denyReasons: Record<string, string>;
}>;

const AGENT_SESSION_STATES: readonly AgentSessionState[] = ['running', 'paused', 'completed', 'failed', 'cancelled'];

const DEFAULT_PRUNE_MAX_COUNT = 20;

const EMPTY_DECISION_SET: ReadonlySet<string> = new Set();
const EMPTY_DENY_REASONS: Readonly<Record<string, string>> = {};

export const isAgentSessionState = (value: unknown): value is AgentSessionState =>
    typeof value === 'string' && (AGENT_SESSION_STATES as readonly string[]).includes(value);

const SECRET_KEY_RE = /(api[_-]?key|secret|token|password|passwd|authorization|credential|bearer|private[_-]?key)/i;

export const isSecretField = (key: string): boolean => SECRET_KEY_RE.test(key);

export const sanitizeForDisplay = (value: unknown, seen?: Set<object>): unknown => {
    if (value === null || typeof value !== 'object') {return value;}
    if (Array.isArray(value)) {return value.map((item) => sanitizeForDisplay(item, seen));}
    const visited = seen ?? new Set<object>();
    if (visited.has(value)) {return value;}
    visited.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
        if (isSecretField(key)) {
            out[key] = '***';
        } else {
            out[key] = sanitizeForDisplay(item, visited);
        }
    }
    return out;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

const normalizeProgram = (raw: unknown): AgentSessionProgramSummary | null => {
    if (!isRecord(raw)) {return null;}
    const status = str(raw.status);
    if (!status) {return null;}
    return {
        source: str(raw.source),
        status,
        text: typeof raw.text === 'string' ? raw.text : undefined,
        error: isRecord(raw.error) ? {code: str(raw.error.code), message: str(raw.error.message)} : undefined,
    };
};

export const normalizeAgentSession = (raw: unknown): AgentSessionSummary | null => {
    if (!isRecord(raw)) {return null;}
    const sessionId = str(raw.sessionId);
    if (!sessionId || !isAgentSessionState(raw.state)) {return null;}
    const requestRaw = isRecord(raw.request) ? raw.request : {};
    const resultRaw = isRecord(raw.result) ? raw.result : null;
    const errorRaw = isRecord(raw.error) ? raw.error : null;
    return {
        sessionId,
        state: raw.state,
        createdAt: num(raw.createdAt) ?? 0,
        startedAt: num(raw.startedAt) ?? 0,
        endedAt: num(raw.endedAt),
        request: {
            prompt: str(requestRaw.prompt),
            provider: str(requestRaw.provider),
            model: str(requestRaw.model),
            executionMode: typeof requestRaw.executionMode === 'string' ? requestRaw.executionMode : undefined,
            source: typeof requestRaw.source === 'string' ? requestRaw.source : undefined,
        },
        result: resultRaw === null
            ? null
            : {
                  text: str(resultRaw.text),
                  executionMode: typeof resultRaw.executionMode === 'string' ? resultRaw.executionMode : undefined,
                  programs: Array.isArray(resultRaw.programs)
                      ? resultRaw.programs.flatMap((program) => {
                            const normalized = normalizeProgram(program);
                            return normalized ? [normalized] : [];
                        })
                      : undefined,
              },
        error: errorRaw === null
            ? null
            : {code: str(errorRaw.code), message: str(errorRaw.message)},
        reportAvailable: raw.reportAvailable === true,
        resumable: raw.resumable === true,
    };
};

const INTERACTION_STATUSES: readonly AgentInteractionStatus[] = ['pending', 'approved', 'denied', 'cancelled', 'expired'];

const isInteractionStatus = (value: unknown): value is AgentInteractionStatus =>
    typeof value === 'string' && (INTERACTION_STATUSES as readonly string[]).includes(value);

const RISK_LEVELS: readonly string[] = ['low', 'medium', 'high', 'critical'];

export const normalizeAgentInteraction = (raw: unknown): AgentInteraction | null => {
    if (!isRecord(raw)) {return null;}
    const id = str(raw.id);
    const revision = num(raw.revision);
    if (!id || !isInteractionStatus(raw.status) || revision === null || revision < 0 || !Number.isInteger(revision)) {
        return null;
    }
    const evidenceRaw = isRecord(raw.evidence) ? raw.evidence : null;
    const decisionRaw = isRecord(raw.decision) ? raw.decision : null;
    const decisionKind = str(decisionRaw?.kind);
    let decision: AgentInteractionDecision | null = null;
    if (decisionKind && decisionRaw) {
        const isApprove = decisionKind === 'approve';
        const isDeny = decisionKind === 'deny';
        decision = {
            kind: decisionKind,
            actor: isApprove ? str(decisionRaw.approvedBy) : isDeny ? str(decisionRaw.deniedBy) : '',
            at: num(isApprove ? decisionRaw.approvedAt : isDeny ? decisionRaw.deniedAt : null) ?? 0,
            reason: isDeny && typeof decisionRaw.reason === 'string' ? decisionRaw.reason : undefined,
        };
    }
    return {
        id,
        kind: str(raw.kind),
        status: raw.status,
        createdAt: num(raw.createdAt) ?? 0,
        deadlineAt: num(raw.deadlineAt) ?? 0,
        revision,
        prompt: str(raw.prompt),
        evidence: evidenceRaw === null
            ? null
            : {
                  summary: str(evidenceRaw.summary),
                  ...(typeof evidenceRaw.effectName === 'string' ? {effectName: evidenceRaw.effectName} : {}),
                  ...(typeof evidenceRaw.toolName === 'string' ? {toolName: evidenceRaw.toolName} : {}),
                  ...(typeof evidenceRaw.riskLevel === 'string' && RISK_LEVELS.includes(evidenceRaw.riskLevel)
                      ? {riskLevel: evidenceRaw.riskLevel as AgentInteractionEvidence['riskLevel']}
                      : {}),
                  ...(Array.isArray(evidenceRaw.tags)
                      ? {tags: evidenceRaw.tags.filter((tag): tag is string => typeof tag === 'string')}
                      : {}),
              },
        decision,
    };
};

const REPORT_TERMINAL_STATUSES: readonly AgentSessionReportStatus[] = ['completed', 'paused', 'failed', 'aborted', 'invalid'];

const isReportTerminalStatus = (value: string): value is AgentSessionReportStatus =>
    (REPORT_TERMINAL_STATUSES as readonly string[]).includes(value);

const reportNum = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

const reportError = (raw: unknown): Readonly<{code: string; message: string}> | null =>
    isRecord(raw) ? {code: str(raw.code), message: str(raw.message)} : null;

export const normalizeAgentSessionReport = (raw: unknown): AgentSessionReportSummary | null => {
    if (!isRecord(raw)) {return null;}
    const terminalRaw = isRecord(raw.terminal) ? raw.terminal : null;
    if (!terminalRaw) {return null;}
    const terminalStatus = str(terminalRaw.status);
    if (!isReportTerminalStatus(terminalStatus)) {return null;}
    const runRaw = isRecord(raw.run) ? raw.run : null;
    const toolMetricsRaw = isRecord(raw.toolMetrics) ? raw.toolMetrics : null;
    const repairRaw = isRecord(toolMetricsRaw?.repair) ? toolMetricsRaw.repair : null;
    const effectsRaw = isRecord(raw.effects) ? raw.effects : null;
    return {
        run: {
            provider: runRaw ? str(runRaw.provider) : '',
            model: runRaw ? str(runRaw.model) : '',
            executionMode: runRaw ? str(runRaw.executionMode) : '',
        },
        terminal: {
            status: terminalStatus,
            output: typeof terminalRaw.output === 'string' && terminalRaw.output.trim() ? terminalRaw.output : undefined,
            error: reportError(terminalRaw.error),
        },
        toolMetrics: toolMetricsRaw === null ? null : {
            turns: reportNum(toolMetricsRaw.turns),
            toolCalls: reportNum(toolMetricsRaw.toolCalls),
            effectCalls: reportNum(toolMetricsRaw.effectCalls),
            failedToolCalls: reportNum(toolMetricsRaw.failedToolCalls),
            repair: {
                rewindCalls: repairRaw ? reportNum(repairRaw.rewindCalls) : null,
                rollbackCalls: repairRaw ? reportNum(repairRaw.rollbackCalls) : null,
                patchCalls: repairRaw ? reportNum(repairRaw.patchCalls) : null,
                recomputeCalls: repairRaw ? reportNum(repairRaw.recomputeCalls) : null,
                refreshCalls: repairRaw ? reportNum(repairRaw.refreshCalls) : null,
            },
        },
        effects: effectsRaw === null ? null : {
            availability: str(effectsRaw.availability) || 'not-exposed',
            worldEffectCalls: reportNum(effectsRaw.worldEffectCalls),
            failedWorldChangingEffects: Array.isArray(effectsRaw.failedWorldChangingEffects)
                ? effectsRaw.failedWorldChangingEffects.length
                : null,
            compensationEffects: Array.isArray(effectsRaw.compensationEffects)
                ? effectsRaw.compensationEffects.length
                : null,
        },
        programs: (Array.isArray(raw.programs) ? raw.programs : []).flatMap((program) => {
            if (!isRecord(program)) {return [];}
            const status = str(program.status);
            if (!status) {return [];}
            const error = reportError(program.error);
            return [{
                index: reportNum(program.index),
                status,
                source: str(program.source),
                output: typeof program.output === 'string' && program.output.trim() ? program.output : undefined,
                ...(error === null ? {} : {error}),
                effectsExposed: program.effectsExposed === true,
                effectCount: reportNum(program.effectCount),
            }];
        }),
        savedArtifacts: (Array.isArray(raw.savedArtifacts) ? raw.savedArtifacts : []).flatMap((artifact) => {
            if (!isRecord(artifact)) {return [];}
            const name = str(artifact.name);
            if (!name) {return [];}
            return [{
                kind: str(artifact.kind) || 'program',
                name,
                artifactRevision: str(artifact.artifactRevision),
            }];
        }),
        toolCallCount: Array.isArray(raw.toolCalls) ? raw.toolCalls.length : null,
    };
};

const STATE_LABELS: Record<AgentSessionState, string> = {
    running: 'running',
    paused: 'paused',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'cancelled',
};

const truncate = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max)}…`);

const formatDeadline = (deadlineAt: number): string => {
    if (deadlineAt <= 0) {return 'unknown';}
    return new Date(deadlineAt).toISOString();
};

const metricLabel = (label: string, value: number | null): string | null =>
    value === null ? null : `${label}: ${String(value)}`;

const interactionView = (
    sessionId: string,
    interaction: AgentInteraction,
    pending: ReadonlySet<string>,
    denyReasons: Readonly<Record<string, string>>,
): AgentInteractionViewModel => {
    const lines = [`[${interaction.status}] ${interaction.kind}`];
    if (interaction.evidence) {
        const evidence = interaction.evidence;
        lines.push(`evidence: ${evidence.summary}`);
        if (evidence.effectName) {lines.push(`effect: ${evidence.effectName}`);}
        if (evidence.toolName) {lines.push(`tool: ${evidence.toolName}`);}
        if (evidence.riskLevel) {lines.push(`risk: ${evidence.riskLevel}`);}
        if (evidence.tags && evidence.tags.length > 0) {lines.push(`tags: ${evidence.tags.join(', ')}`);}
    }
    if (interaction.prompt) {lines.push(`prompt: ${truncate(interaction.prompt, 120)}`);}
    lines.push(`deadline: ${formatDeadline(interaction.deadlineAt)}`);
    lines.push(`revision: ${String(interaction.revision)}`);
    const decision = interaction.decision;
    return {
        sessionId,
        id: interaction.id,
        kind: interaction.kind,
        status: interaction.status,
        revision: interaction.revision,
        lines,
        pending: pending.has(interaction.id),
        get denyReason(): string {
            return denyReasons[interaction.id] ?? '';
        },
        get denyDisabled(): boolean {
            return pending.has(interaction.id) || !(denyReasons[interaction.id] ?? '').trim();
        },
        decisionText: interaction.status === 'pending'
            ? null
            : decision
                ? `decision: ${decision.kind}${decision.actor ? ` by ${decision.actor}` : ''}${decision.reason ? ` — ${decision.reason}` : ''}`
                : 'no decision',
    };
};

const sessionView = (
    session: AgentSessionSummary,
    opts: AgentSessionViewOptions,
    interactions: readonly AgentInteraction[],
    interactionSessionId: string | null,
): AgentSessionItemViewModel => {
    const selected = session.sessionId === opts.selectedSessionId;
    const showApproval = session.state === 'paused' && selected && interactionSessionId === session.sessionId;
    const pendingCancel = opts.pendingCancelSessionIds?.has(session.sessionId) ?? false;
    const mode = session.request.executionMode ? ` · ${session.request.executionMode}` : '';
    const approval = showApproval
        ? {
              loading: opts.interactionsLoading ?? false,
              error: opts.interactionError ?? null,
              empty: !(opts.interactionsLoading ?? false) && !opts.interactionError && interactions.length === 0,
              interactions: interactions.map((interaction) => interactionView(
                  session.sessionId,
                  interaction,
                  opts.pendingDecisionInteractionIds ?? EMPTY_DECISION_SET,
                  opts.denyReasons ?? EMPTY_DENY_REASONS,
              )),
          }
        : null;
    const programs = session.result?.programs ?? [];
    return {
        sessionId: session.sessionId,
        state: session.state,
        reportAvailable: session.reportAvailable,
        resumable: session.resumable,
        selected,
        heading: `[${STATE_LABELS[session.state]}] ${session.request.model || session.request.provider || session.sessionId}${mode}`,
        showStatus: session.state === 'running',
        showCancel: session.state === 'running',
        cancelLabel: pendingCancel ? 'Cancelling…' : 'Cancel',
        cancelDisabled: pendingCancel,
        showReport: Boolean(opts.handlers.report && session.reportAvailable),
        pausedMessage: session.state === 'paused' && !showApproval
            ? 'Paused — select to review approval(s).'
            : null,
        approval,
        errorText: (session.state === 'failed' || session.state === 'cancelled') && session.error
            ? `${session.error.code}: ${session.error.message}`
            : null,
        resultText: session.result?.text.trim() ? `text: ${session.result.text.slice(0, 200)}` : null,
        programStatusTexts: programs.map((program) => {
            const text = `${program.status}: ${program.source || session.request.prompt.slice(0, 40)}`;
            return program.error?.message ? `${text} — ${program.error.message}` : text;
        }),
    };
};

const reportView = (reportState: AgentSessionReportViewState): AgentReportViewModel => {
    if (reportState.status === 'missing' || !reportState.report) {
        return {sessionId: reportState.sessionId, title: `Report — ${reportState.sessionId}`, missing: true, lines: ['Report unavailable for this session.']};
    }
    const report = reportState.report;
    const terminal = report.terminal;
    const lines: string[] = [`terminal: ${terminal.status}${terminal.output ? ` — ${truncate(terminal.output, 400)}` : ''}`];
    if (terminal.error?.message) {lines.push(`error: ${terminal.error.code}: ${terminal.error.message}`);}
    const runInfo = [report.run.provider, report.run.model, report.run.executionMode].filter(Boolean).join(' · ');
    if (runInfo) {lines.push(`run: ${runInfo}`);}
    lines.push('governance: unavailable');
    if (report.toolMetrics) {
        const metrics = report.toolMetrics;
        const repair = metrics.repair;
        const parts = [
            metricLabel('turns', metrics.turns),
            metricLabel('toolCalls', metrics.toolCalls),
            metricLabel('effectCalls', metrics.effectCalls),
            metricLabel('failedToolCalls', metrics.failedToolCalls),
            metricLabel('rewind', repair.rewindCalls),
            metricLabel('rollback', repair.rollbackCalls),
            metricLabel('patch', repair.patchCalls),
            metricLabel('recompute', repair.recomputeCalls),
            metricLabel('refresh', repair.refreshCalls),
        ].filter((part): part is string => part !== null);
        lines.push(`tool metrics: ${parts.length > 0 ? parts.join(' · ') : 'none'}`);
    } else {
        lines.push('tool metrics: unavailable');
    }
    if (report.effects) {
        const effects = report.effects;
        if (effects.availability === 'not-exposed') {
            lines.push('effects: not exposed (unavailable)');
        } else {
            const parts = [
                metricLabel('world effect calls', effects.worldEffectCalls),
                metricLabel('failed effects', effects.failedWorldChangingEffects),
                metricLabel('compensations', effects.compensationEffects),
            ].filter((part): part is string => part !== null);
            lines.push(`effects: ${parts.length > 0 ? parts.join(' · ') : 'none'}`);
        }
    } else {
        lines.push('effects: unavailable');
    }
    if (report.programs.length > 0) {
        for (const program of report.programs) {
            const index = program.index === null ? '?' : String(program.index);
            const effectsNote = program.effectsExposed && program.effectCount !== null
                ? ` · effects: ${String(program.effectCount)}`
                : '';
            const errorNote = program.error?.message ? ` — ${program.error.code}: ${program.error.message}` : '';
            lines.push(`program ${index}: ${program.status} — ${program.source}${effectsNote}${errorNote}`);
        }
    } else {
        lines.push('programs: none');
    }
    if (report.savedArtifacts.length > 0) {
        for (const artifact of report.savedArtifacts) {
            lines.push(`artifact: ${artifact.name} (${artifact.artifactRevision})`);
        }
    } else {
        lines.push('saved artifacts: none');
    }
    if (report.toolCallCount !== null) {
        lines.push(`tool calls recorded: ${String(report.toolCallCount)} (arguments not shown)`);
    }
    return {sessionId: reportState.sessionId, title: `Report — ${reportState.sessionId}`, missing: false, lines};
};

export const buildAgentSessionView = (opts: AgentSessionViewOptions): AgentSessionViewModel => {
    const status = opts.status ?? {kind: 'idle' as const};
    const startPending = status.kind === 'loading' && status.loading === 'start';
    const listPending = status.kind === 'loading' && status.loading === 'list';
    const interactionSessionId = opts.interactionsSessionId ?? null;
    const interactions = opts.interactions ?? [];
    const sessions = [...opts.sessions]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((session) => sessionView(session, opts, interactions, interactionSessionId));
    return {
        inputs: opts.inputs,
        status,
        startPending,
        listPending,
        startLabel: startPending ? 'Starting…' : 'Start',
        listLabel: listPending ? 'Refreshing…' : 'Refresh',
        report: opts.report ? reportView(opts.report) : null,
        sessions,
        pruneMaxCount: opts.pruneMaxCount ?? DEFAULT_PRUNE_MAX_COUNT,
        showPrune: Boolean(opts.handlers.prune),
        noSessions: sessions.length === 0 && !listPending,
        interactionsSessionId: interactionSessionId,
        interactionsLoading: opts.interactionsLoading ?? false,
        interactionError: opts.interactionError ?? null,
        denyReasons: opts.denyReasons ?? EMPTY_DENY_REASONS,
    };
};
