import type {
    GuidanceMode,
    InteractionKind,
    ProductRecoveryOption,
    TeachKind,
} from '@rpa/harness/interaction';
import type {
    WorkspaceHumanControl,
} from '@rpa/shared/activity';
import type {AgentModelSetupInput, AgentModelSetupStatus, AgentModelTestResult} from '@rpa/harness/model';

export type AgentTaskStatus =
    | 'draft'
    | 'running'
    | 'paused'
    | 'waiting_for_user'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'interrupted';

export type AgentTaskPhase = 'planning' | 'observing' | 'executing' | 'recovering' | 'interacting';

export type ClarificationCardSchema = Readonly<{
    field: string;
    type: 'text' | 'number' | 'date' | 'select';
    allowed?: ReadonlyArray<string>;
    min?: number;
    max?: number;
    maxLength?: number;
    default?: unknown;
}>;

export type ProductInteractionCard =
    | Readonly<{
        kind: 'approval';
        interactionToken: string;
        actionName: string;
        summary: string;
        risk: 'unknown' | 'reversible' | 'compensatable' | 'irreversible';
        deadlineAt: number;
    }>
    | Readonly<{
        kind: 'clarification';
        interactionToken: string;
        question: string;
        schema: ClarificationCardSchema;
        deadlineAt: number;
    }>
    | Readonly<{
        kind: 'recovery_decision';
        interactionToken: string;
        failureSummary: string;
        options: ReadonlyArray<ProductRecoveryOption>;
        deadlineAt: number;
    }>
    | Readonly<{
        kind: 'takeover';
        interactionToken: string;
        reason: string;
        scope: 'workspace' | 'tab';
        stage: 'offered' | 'active';
        guidanceModes: ReadonlyArray<GuidanceMode>;
        teachKind?: TeachKind;
        deadlineAt: number;
    }>;

export type AgentTaskResultView = Readonly<{
    outcome: 'completed' | 'failed' | 'cancelled' | 'interrupted';
    summary: string;
    saveEligible?: boolean;
}>;

export type AgentTaskErrorView = Readonly<{
    code: string;
    message: string;
}>;

export type AgentTaskView = Readonly<{
    taskId: string;
    status: AgentTaskStatus;
    /** Present only when the backend emitted a truthful phase; `interacting` is
     *  implied by a pending interaction. Absent => generic running. */
    phase?: AgentTaskPhase;
    interaction?: ProductInteractionCard;
    title: string;
    promptSummary: string;
    result?: AgentTaskResultView;
    error?: AgentTaskErrorView;
    reportAvailable: boolean;
    resumable: boolean;
    createdAt: number;
    endedAt: number | null;
    lastSeq: number;
}>;

export type ProductTaskDiagnostics = Readonly<{
    taskId: string;
    sessionId: string;
    state: AgentTaskStatus;
    resumable: boolean;
    reportAvailable: boolean;
    createdAt: number;
    startedAt: number;
    endedAt: number | null;
    run: Readonly<{
        provider: string;
        model: string;
        executionMode: 'program' | 'react-baseline' | 'unknown';
    }>;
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
        repair: Readonly<{
            rewindCalls: number;
            rollbackCalls: number;
            patchCalls: number;
            recomputeCalls: number;
            refreshCalls: number;
        }>;
    }>;
}>;

export type WorkspaceProductActivityView = Readonly<{
    revision: number;
    kind: 'idle' | 'agent' | 'run' | 'recording' | 'replay' | 'annotate' | 'teach';
    phase?: 'setup' | 'active' | 'recording' | 'review' | 'waiting' | 'stopping';
    ownerTaskId?: string;
    humanControl: WorkspaceHumanControl;
    /** Coarse Teach kind only; the internal Activity identity is not exposed. */
    teachKind?: 'procedure' | 'recovery' | 'demonstration';
}>;

/**
 * Bounded, sanitized Library projection (spec §9.3/§12.1): stable artifact
 * names, optional user-facing labels, and coarse evidence only. `status`/`health`
 * carry the real Library dependency-health evidence
 * (`ready|needs_review|broken|unknown`); the product surface never fabricates
 * `ready`. No bodies, steps, selectors, node ids, or transport ids.
 */
export type WorkspaceLibraryHealth = 'ready' | 'needs_review' | 'broken' | 'unknown';

export type WorkspaceLibrarySummary = Readonly<{
    automations: ReadonlyArray<Readonly<{name: string; description?: string; status?: WorkspaceLibraryHealth}>>;
    procedures: ReadonlyArray<Readonly<{name: string; label?: string; health?: WorkspaceLibraryHealth}>>;
    recoveries: ReadonlyArray<Readonly<{name: string; label?: string; health?: WorkspaceLibraryHealth}>>;
    demonstrations: ReadonlyArray<Readonly<{name: string; stepCount: number; health?: WorkspaceLibraryHealth}>>;
    pageKnowledge: ReadonlyArray<Readonly<{
        profileName: string;
        label: string;
        pageKind?: string;
        urlPattern?: string;
        entityCount: number;
        health?: WorkspaceLibraryHealth;
    }>>;
}>;

export type WorkspaceProductView = Readonly<{
    workspace: string;
    modelConfigured: boolean;
    activity: WorkspaceProductActivityView;
    activeTask?: AgentTaskView;
}>;

export type ProductModelSetupStatus = AgentModelSetupStatus;
export type ProductConfigureModelInput = AgentModelSetupInput;
export type ProductTestModelInput = AgentModelSetupInput;
export type ProductModelTestResult = AgentModelTestResult;

export type ProductEvent =
    | Readonly<{seq: number; taskId: string; at: number; kind: 'task_created'; promptSummary: string; startedAt: number}>
    | Readonly<{seq: number; taskId: string; at: number; kind: 'phase_changed'; phase: AgentTaskPhase}>
    | Readonly<{seq: number; taskId: string; at: number; kind: 'activity'; summary: string}>
    | Readonly<{seq: number; taskId: string; at: number; kind: 'assistant_output'; text: string}>
    | Readonly<{
        seq: number;
        taskId: string;
        at: number;
        kind: 'tool_started';
        callIndex: number;
        toolName: string;
        classification: 'read' | 'control' | 'effect';
    }>
    | Readonly<{
        seq: number;
        taskId: string;
        at: number;
        kind: 'tool_finished';
        callIndex: number;
        toolName: string;
        status: 'succeeded' | 'failed';
        durationMs: number;
    }>
    | Readonly<{
        seq: number;
        taskId: string;
        at: number;
        kind: 'interaction_requested';
        interactionKind: InteractionKind;
        headline: string;
        deadlineAt: number;
    }>
    | Readonly<{
        seq: number;
        taskId: string;
        at: number;
        kind: 'interaction_resolved';
        interactionKind: InteractionKind;
        decisionSummary: string;
    }>
    | Readonly<{seq: number; taskId: string; at: number; kind: 'human_guidance_started'; mode: GuidanceMode; purpose: string}>
    | Readonly<{
        seq: number;
        taskId: string;
        at: number;
        kind: 'human_guidance_completed';
        mode: GuidanceMode;
        savedAssetKind?: string;
        savedAssetRef?: string;
    }>
    | Readonly<{
        seq: number;
        taskId: string;
        at: number;
        kind: 'effect_applied';
        summary: string;
        status: 'succeeded' | 'failed';
    }>
    | Readonly<{seq: number; taskId: string; at: number; kind: 'world_conflict'; expected: string; actual: string}>
    | Readonly<{seq: number; taskId: string; at: number; kind: 'task_terminated'; outcome: AgentTaskStatus}>
    | Readonly<{seq: number; taskId: string; at: number; kind: 'report_ready'}>;

export type ProductEventsResponse = Readonly<{
    events: ReadonlyArray<ProductEvent>;
    nextSeq: number;
    /** True when the consumer's `afterSeq` no longer matches the log head; the
     *  consumer must refresh the authoritative snapshot instead of guessing. */
    gap: boolean;
}>;

export type ProductStartTaskInput = Readonly<{
    prompt: string;
    tabName?: string;
    provider?: string;
    model?: string;
    executionMode?: 'program' | 'react-baseline';
}>;

export type ProductStopTaskInput = Readonly<{taskId: string}>;
export type ProductPauseTaskInput = Readonly<{taskId: string}>;
export type ProductResumeTaskInput = Readonly<{taskId: string}>;
export type ProductRetryTaskInput = Readonly<{taskId: string}>;
export type ProductSaveAutomationInput = Readonly<{taskId: string; name: string}>;
export type ProductSaveAutomationResult = Readonly<{
    saved: boolean;
    name: string;
    reason?: 'conflict';
}>;
export type ProductApproveInput = Readonly<{taskId: string; interactionToken: string}>;
export type ProductDenyInput = Readonly<{
    taskId: string;
    interactionToken: string;
    reason: string;
    requestedAlternative?: string;
}>;
export type ProductAnswerInput = Readonly<{
    taskId: string;
    interactionToken: string;
    value: unknown;
}>;
export type ProductChooseRecoveryInput = Readonly<{
    taskId: string;
    interactionToken: string;
    optionId: string;
}>;
export type ProductBeginGuidanceInput = Readonly<{
    taskId: string;
    interactionToken: string;
    mode: GuidanceMode;
}>;
export type ProductReturnControlInput = Readonly<{
    taskId: string;
    interactionToken: string;
    mode: GuidanceMode;
    savedReference?: string;
}>;

/** Standalone authoring commands (spec §10/§13). Begin acquires the same
 * canonical WorkspaceActivity used by Agent/Run/Recording/Replay; conflicts
 * are rejected, never queued, and a waiting_for_user Agent keeps ownership. */
export type ProductBeginAuthoringInput = Readonly<
    | {activity: 'teach'; teachKind: 'procedure' | 'recovery' | 'demonstration'}
    | {activity: 'annotate'}
>;

/** Ends the active standalone authoring Activity. `saved` means the asset
 *  was persisted to the Library; `discarded` means the draft was thrown away.
 *  Agent-owned activities are never released through this command. */
export type ProductEndAuthoringInput = Readonly<{
    outcome: 'saved' | 'discarded';
}>;