import type {DslDebugPort, DslEffectDescriptor, DslExecutionFrameSnapshot, DslFailureDescriptor, DslScopeSnapshot, DslStatementLocation, DslProgramEvent} from '@rpa/executor/debug';
import type {EntityRulePageKind} from '@rpa/workflow/artifact';
import type {EffectReversibility} from '@rpa/script/effects';

export type AutomationRunStatus =
    | 'queued'
    | 'running'
    | 'paused'
    | 'waiting_for_user'
    | 'stopping'
    | 'completed'
    | 'failed'
    | 'stopped';

export type RunAutomationIdentity = Readonly<{
    id: string;
    name?: string;
    revision: string;
}>;

export type FrozenRunDependency = Readonly<{
    kind: 'procedure' | 'recovery' | 'page_knowledge' | 'resolve';
    id: string;
    revision?: string;
}>;

export type FrozenRunProvenance = Readonly<{
    closureId?: string;
    dependencies: readonly FrozenRunDependency[];
}>;

export type RunLocation = Readonly<{
    programId: string;
    path: string;
    kind: DslStatementLocation['kind'];
    source?: DslStatementLocation['source'];
    callStack: readonly string[];
}>;

export type RunLoopFrame = Readonly<{
    path: string;
    item: string;
    iteration: number;
    total?: number;
}>;

export type RunProgress = Readonly<{
    completed: number;
    total?: number;
}>;

export type RunProgramNodeLifecycle = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

export type RunProgramNodeKind =
    | 'sequence' | 'statement' | 'loop' | 'branch' | 'procedure' | 'output';

export type RunProgramNode = Readonly<{
    id: string;
    programId: string;
    path: string;
    kind: RunProgramNodeKind;
    label: string;
    source?: DslStatementLocation['source'];
    parentId?: string;
    children: readonly string[];
    lifecycle: RunProgramNodeLifecycle;
}>;

export type RunProgramProjection = Readonly<{
    programId: string;
    source: string;
    nodes: readonly RunProgramNode[];
}>;

export type RunEntityRef = Readonly<{
    id: string;
    kind?: EntityRulePageKind | 'unknown';
    businessTag?: string;
    label?: string;
    pageOrTab?: string;
    revealTarget?: string;
    resolvable?: boolean;
}>;

export type RunAction = Readonly<{
    id: string;
    verb: string;
    state: 'started' | 'succeeded' | 'failed';
    risk: EffectReversibility;
    entity?: RunEntityRef;
    location: RunLocation;
}>;

export type RunHitlRequest = Readonly<{
    interactionId: string;
    kind: 'approval' | 'clarification' | 'recovery_decision' | 'takeover';
    summary: string;
    risk?: EffectReversibility;
}>;

/** A user decision is an authorization record, not a debugger control. The
 * actor is written by the trusted product boundary; page callers never supply
 * it. Formal Run currently resolves only approval interactions through this
 * contract. */
export type RunInteractionDecision =
    | Readonly<{kind: 'approved'; decidedBy: string}>
    | Readonly<{kind: 'denied'; decidedBy: string; reason?: string}>;

export type RunHitlState = Readonly<{
    pending?: RunHitlRequest;
    resolved: readonly Readonly<{interactionId: string; decision: RunInteractionDecision}>[];
}>;

export type RunRecoveryState = Readonly<{
    active?: Readonly<{checkpointId: string; name?: string}>;
    attempts: number;
    lastOutcome?: 'recovered' | 'failed' | 'blocked' | 'none';
}>;

export type RunFailure = Readonly<{
    code: string;
    message: string;
    kind: DslFailureDescriptor['kind'] | 'control';
    location?: RunLocation;
}>;

export type RunPause = Readonly<{
    reason: 'statement' | 'effect' | 'barrier' | 'failure';
    continuationId: string;
    location: RunLocation;
    risk?: EffectReversibility;
    failure?: RunFailure;
}>;

export type RunControlCapability = Readonly<{
    supported: boolean;
    reason?: string;
}>;

export type AutomationRunControls = Readonly<{
    pause: RunControlCapability;
    resume: RunControlCapability;
    stepInto: RunControlCapability;
    stepOver: RunControlCapability;
    stepOut: RunControlCapability;
    /** Restart is a Run-service capability rather than a continuation action:
     *  it creates a new runId from the original frozen launch spec. */
    restart: RunControlCapability;
    stop: RunControlCapability;
}>;

export type RunControlRequest = Readonly<{
    kind: 'pause' | 'stop';
    requestedAt: number;
}>;

export type AutomationRun = Readonly<{
    runId: string;
    automation: RunAutomationIdentity;
    input: Readonly<Record<string, unknown>>;
    status: AutomationRunStatus;
    startedAt: number;
    endedAt?: number;
    location?: RunLocation;
    callStack: readonly string[];
    loops: readonly RunLoopFrame[];
    progress?: RunProgress;
    program?: RunProgramProjection;
    currentNode?: RunProgramNode;
    entity?: RunEntityRef;
    action?: RunAction;
    output?: Readonly<Record<string, unknown>>;
    hitl: RunHitlState;
    recovery: RunRecoveryState;
    failure?: RunFailure;
    pause?: RunPause;
    /** A cooperative control request accepted by the runtime but not yet
     * settled at a concrete safe point. This is product state, not progress. */
    controlRequest?: RunControlRequest;
    provenance: FrozenRunProvenance;
    controls: AutomationRunControls;
    eventSequence: number;
}>;

export type RunEventBase = Readonly<{
    runId: string;
    sequence: number;
    occurredAt: number;
    automationRevision?: string;
}>;

export type RunEvent =
    | (RunEventBase & Readonly<{kind: 'run_started'; automation: RunAutomationIdentity; input: Readonly<Record<string, unknown>>; provenance?: FrozenRunProvenance; controls?: AutomationRunControls}>)
    | (RunEventBase & Readonly<{kind: 'statement_started'; location: DslStatementLocation; frames: readonly DslExecutionFrameSnapshot[]; scope?: DslScopeSnapshot}>)
    | (RunEventBase & Readonly<{kind: 'statement_finished'; location: DslStatementLocation}>)
    | (RunEventBase & Readonly<{kind: 'program_observed'; program: DslProgramEvent}>)
    | (RunEventBase & Readonly<{kind: 'browser_action_started'; action: Readonly<{id: string; verb?: string; risk: EffectReversibility; entity?: RunEntityRef}>; location: DslStatementLocation}>)
    | (RunEventBase & Readonly<{kind: 'browser_action_finished'; actionId: string; status: 'succeeded' | 'failed'; location: DslStatementLocation}>)
    | (RunEventBase & Readonly<{kind: 'iteration_changed'; location: DslStatementLocation; frames: readonly DslExecutionFrameSnapshot[]}>)
    | (RunEventBase & Readonly<{kind: 'interaction_requested'; interaction: RunHitlRequest}>)
    | (RunEventBase & Readonly<{kind: 'interaction_resolved'; interactionId: string; decision: RunInteractionDecision}>)
    | (RunEventBase & Readonly<{kind: 'recovery_started'; checkpointId: string; name?: string}>)
    | (RunEventBase & Readonly<{kind: 'recovery_finished'; outcome: 'recovered' | 'failed' | 'blocked' | 'none'}>)
    | (RunEventBase & Readonly<{kind: 'run_pause_requested'}>)
    | (RunEventBase & Readonly<{kind: 'run_paused'; pause: RunPause}>)
    | (RunEventBase & Readonly<{kind: 'run_resumed'}>)
    | (RunEventBase & Readonly<{kind: 'run_stop_requested'}>)
    | (RunEventBase & Readonly<{kind: 'run_completed'; output: Readonly<Record<string, unknown>>}>)
    | (RunEventBase & Readonly<{kind: 'run_failed'; failure: RunFailure}>)
    | (RunEventBase & Readonly<{kind: 'run_stopped'; reason?: string}>);

export type RunEventInput = RunEvent extends infer Event
    ? Event extends RunEvent
        ? Omit<Event, 'sequence'> & Partial<Pick<Event, 'sequence'>>
        : never
    : never;

export type RunExecutionPort = Readonly<{
    start?: (run: AutomationRun) => Promise<void> | void;
    pause?: (run: AutomationRun) => Promise<void> | void;
    resume?: (run: AutomationRun) => Promise<void> | void;
    stepInto?: (run: AutomationRun) => Promise<void> | void;
    stepOver?: (run: AutomationRun) => Promise<void> | void;
    stepOut?: (run: AutomationRun) => Promise<void> | void;
    /** Resolve a typed interaction after its decision has been durably
     * appended to the Run event log. Implementations may cross a governed
     * barrier only from the approved branch of this method. */
    resolveInteraction?: (
        run: AutomationRun,
        interaction: RunHitlRequest,
        decision: RunInteractionDecision,
    ) => Promise<void> | void;
    stop?: (run: AutomationRun) => Promise<void> | void;
}>;

export type RunEventStore = Readonly<{
    append: (event: RunEventInput) => AutomationRun;
    read: (runId: string) => AutomationRun | null;
    events: (runId: string) => readonly RunEvent[];
    list: () => readonly AutomationRun[];
}>;

export type DslRunProjectionOptions = Readonly<{
    runId: string;
    semanticAction?: (effect: DslEffectDescriptor, location: DslStatementLocation) => Readonly<{verb?: string; entity?: RunEntityRef}> | undefined;
    now?: () => number;
    emit: (event: RunEventInput) => void;
}>;

export type DslRunDebugPort = DslDebugPort;
