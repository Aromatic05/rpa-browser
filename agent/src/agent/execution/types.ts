import type {AgentTraceSnapshot} from '../trace/collector';
import type {ModelRequestedInteraction} from '../interaction/contracts';
import type {GovernanceApprovalRequest, GovernanceStopReason} from '../governance/contracts';

export type AgentExecutionMode = 'program' | 'react-baseline';

export type AgentProgramWorldRevision = Readonly<{
    pageEpoch: string;
    captureRevision: number;
}>;

export type AgentProgramEffectSummary = Readonly<{
    sequence: number;
    stepName: string;
    status: 'succeeded' | 'failed';
    worldBefore: AgentProgramWorldRevision;
    worldAfter: AgentProgramWorldRevision;
    compensates?: number;
}>;

export type AgentProgramPauseReason = 'statement' | 'effect' | 'barrier' | 'failure';

export type AgentProgramPause = Readonly<{
    reason: AgentProgramPauseReason;
    continuationId: string;
    stepName?: string;
    risk?: 'unknown' | 'reversible' | 'compensatable' | 'irreversible';
    failure?: Readonly<{code: string; message: string}>;
}>;

export type AgentRunContinuation = Readonly<{
    resume: () => Promise<AgentRunResult>;
    /** Opaque, JSON-safe durable image. Concrete parsing belongs to the
     * workspace that created the continuation, never the service/session. */
    exportImage?: () => unknown;
}>;

export type AgentRunActivityEvent =
    | Readonly<{kind: 'assistant_text_delta'; delta: string}>
    | Readonly<{kind: 'assistant_text_end'}>
    | Readonly<{kind: 'assistant_thinking_started'}>
    | Readonly<{kind: 'assistant_thinking_delta'; delta: string}>
    | Readonly<{kind: 'assistant_thinking_end'}>
    | Readonly<{
        kind: 'tool_started';
        toolCallId: string;
        toolName: string;
        classification: 'read' | 'control' | 'effect';
        args: unknown;
        startedAt: number;
    }>
    | Readonly<{
        kind: 'tool_finished';
        toolCallId: string;
        toolName: string;
        classification: 'read' | 'control' | 'effect';
        isError: boolean;
        durationMs: number;
    }>
    | Readonly<{
        kind: 'tool_output_update';
        toolCallId: string;
        toolName: string;
        classification: 'read' | 'control' | 'effect';
    }>
    | Readonly<{
        kind: 'browser_action';
        action: Readonly<{
            presentationActionId: string;
            verb: string;
            entity?: string;
            entityBinding?: Readonly<{
                label: string;
                profileName: string;
                entityKey: string;
                businessTag: string;
            }>;
            effectSemantics: 'unknown' | 'reversible' | 'compensatable' | 'irreversible';
            state: 'started' | 'finished';
            status?: 'succeeded' | 'failed';
            sourceLocation?: Readonly<{source: string; line?: number}>;
        }>;
    }>;

export type AgentRunLiveControl = Readonly<{
    /** Amend an in-flight AgentSession after the current assistant tool batch. */
    steer: (text: string) => Promise<void>;
    /** Queue a user follow-up for the same AgentSession after it otherwise settles. */
    followUp: (text: string) => Promise<void>;
    /** Abort the active Pi AgentSession and wait for it to become idle. */
    abort: () => Promise<void>;
}>;

export type AgentRunControl = Readonly<{
    signal?: AbortSignal;
    pauseRequested?: () => boolean;
    onActivity?: (event: AgentRunActivityEvent) => void;
    /** Bound once the runner owns a live Pi AgentSession. The execution/session
     * layer may expose product-level Amend/Follow-up without creating a second
     * Agent loop. */
    bindLiveControl?: (control: AgentRunLiveControl) => void;
}>;

/**
 * Typed external control input delivered to the retained Agent control loop of
 * the SAME Task/run. These are never generic prompt blobs; each kind carries
 * the structured resolution the loop needs. The denied effect is never crossed.
 */
export type AgentControlInput =
    | Readonly<{kind: 'deny'; effectName: string; reason: string; requestedAlternative?: string}>
    | Readonly<{kind: 'clarification-answer'; question: string; answer: unknown}>
    | Readonly<{kind: 'recovery-choice'; optionId: string; optionLabel: string}>
    | Readonly<{kind: 'takeover-return'; savedReference?: string}>
    | Readonly<{kind: 'interaction-timeout'; interactionKind: string; reason: string}>;

export type AgentControlContinuation = Readonly<{
    control: (input: AgentControlInput) => Promise<AgentRunResult>;
}>;

export type AgentRunAttachment =
    | Readonly<{
          attachmentId: string;
          name: string;
          kind: 'text';
          mediaType: string;
          size: number;
          text: string;
      }>
    | Readonly<{
          attachmentId: string;
          name: string;
          kind: 'image';
          mediaType: string;
          size: number;
          data: string;
      }>;

export type AgentRunRequest = {
    prompt: string;
    attachments?: readonly AgentRunAttachment[];
    provider: string;
    model: string;
    /** Stable model-conversation identity. Multiple execution sessions may
     * append turns to the same structured conversation. */
    conversationId?: string;
    /** Product turn identity linked to the native Pi entry range produced by
     * this turn. Branch/edit/regenerate fork from those exact entry IDs instead
     * of reconstructing visible transcript. */
    conversationTurnId?: string;
    executionMode?: AgentExecutionMode;
    source?: string;
    input?: Record<string, unknown>;
    systemPrompt?: string;
};

export type AgentProgramExecutionSummary = Readonly<{
    source: string;
    materializedSource?: string;
    input: Readonly<Record<string, unknown>>;
    status: 'completed' | 'paused' | 'failed' | 'aborted' | 'invalid';
    text?: string;
    error?: Readonly<{code: string; message: string; details?: unknown}>;
    trace?: AgentTraceSnapshot;
    effects?: readonly AgentProgramEffectSummary[];
    pause?: AgentProgramPause;
    /** Sanitized summary of a human-taught Workflow Recovery applied to this
     *  retained Program transaction. Never exposes raw checkpoint bodies. */
    recovery?: Readonly<{
        checkpointId: string;
        checkpointName?: string;
        applied: boolean;
        retried?: boolean;
        blockedByApproval?: boolean;
    }>;
}>;

export type AgentProgramSavedArtifact = Readonly<{
    name: string;
    artifactRevision: string;
}>;

export type AgentRunGovernanceOutcome = Readonly<{
    stopReason?: GovernanceStopReason;
    pendingApproval?: GovernanceApprovalRequest;
}>;

export type AgentRunResult = {
    provider: string;
    model: string;
    text: string;
    trace: AgentTraceSnapshot;
    executionMode?: AgentExecutionMode;
    programs?: readonly AgentProgramExecutionSummary[];
    savedPrograms?: readonly AgentProgramSavedArtifact[];
    governance?: AgentRunGovernanceOutcome;
    continuation?: AgentRunContinuation;
    control?: AgentControlContinuation;
    /** Typed interaction the retained Agent control loop requested: the run
     *  paused for a human and the session creates the InteractionRecord. Never
     *  a generic prompt blob. Approval is excluded structurally: the model can
     *  request only clarification / recovery_decision / takeover. */
    requestedInteraction?: ModelRequestedInteraction;
    pausedByUser?: boolean;
};

export type AgentRunner = {
    run: (request: AgentRunRequest, control?: AgentRunControl) => Promise<AgentRunResult>;
};
