import type {AgentProgramExecutionStart, AgentProgram} from '@rpa/harness/execution';
import type {DslBreakpoint, DslDebugPort} from '@rpa/executor/debug';
import type {DslDebugExecutionSession, PausedDslDebugExecution} from '@rpa/harness/debug';
import type {AgentProgramLibrary} from '@rpa/harness/execution';
import type {DslDiagnostic} from '@rpa/script/syntax';
import type {AutomationRun, DslRunProjectionOptions, RunEvent, RunExecutionPort} from '../contracts';
import type {RunEventStorage} from '../storage';
import type {RunLaunchStorage} from './storage';
import type {
    AutomationRunCoordinator,
    RunControlResult,
} from '../service';

export type RunWorkspaceActivityKind = 'agent' | 'run' | 'recording' | 'replay' | 'annotate' | 'teach';

/** Narrow composition port. Workbench does not own or import the canonical
 * WorkspaceActivity contract; Service adapts the Workspace-owned coordinator. */
export type RunWorkspaceActivityPort = Readonly<{
    acquire: (owner: Readonly<{kind: 'run'; ownerId: string; phase: 'active'}>) =>
        | Readonly<{ok: true; activity: Readonly<{activityId: string}>}>
        | Readonly<{ok: false; current: Readonly<{kind: RunWorkspaceActivityKind}>}>;
    update: (
        activityId: string,
        patch: Readonly<{phase: 'active' | 'waiting' | 'stopping'}>,
    ) => Readonly<{ok: boolean}>;
    release: (activityId: string) => boolean;
}>;

export type SavedAutomationLoaderPort = Pick<AgentProgramLibrary, 'load'>;

export type SavedAutomationObservedSessionPort = Pick<
    DslDebugExecutionSession,
    'requestPause' | 'requestAbort'
>;

export type SavedAutomationRetainedSessionPort = Pick<
    DslDebugExecutionSession,
    'advance' | 'crossBarrier'
>;

export type SavedAutomationExecutionStart = Omit<AgentProgramExecutionStart, 'debug'> & Readonly<{
    debug?: Readonly<{
        session: SavedAutomationRetainedSessionPort;
        pause: PausedDslDebugExecution;
    }>;
}>;

export type SavedAutomationExecutorPort = ((program: AgentProgram) => Promise<SavedAutomationExecutionStart>) & Readonly<{
    preflight: (program: AgentProgram) => Promise<Readonly<{
        executable: boolean;
        diagnostics: readonly DslDiagnostic[];
    }>>;
    executeObserved?: (
        program: AgentProgram,
        observer: DslDebugPort,
        onSession?: (session: SavedAutomationObservedSessionPort) => void,
    ) => Promise<SavedAutomationExecutionStart>;
}>;

export type SavedAutomationRunCoordinatorFactory = (
    execution: RunExecutionPort,
) => AutomationRunCoordinator;

export type StartSavedAutomationRunInput = Readonly<{
    automationName: string;
    expectedRevision?: string;
    input: Readonly<Record<string, unknown>>;
    breakpoints?: readonly DslBreakpoint[];
}>;

export type StartFrozenAutomationRunInput = Readonly<{
    source: string;
    sourceHash: `sha256:${string}`;
    automationName?: string;
    input: Readonly<Record<string, unknown>>;
    breakpoints?: readonly DslBreakpoint[];
}>;

export type StartSavedAutomationRunResult =
    | Readonly<{status: 'started'; run: AutomationRun}>
    | Readonly<{status: 'preflight_rejected'; sourceHash: `sha256:${string}`; diagnostics: readonly DslDiagnostic[]}>
    | Readonly<{status: 'source_conflict'; expectedSourceHash: `sha256:${string}`; actualSourceHash: `sha256:${string}`}>
    | Readonly<{status: 'activity_conflict'; owner: RunWorkspaceActivityKind}>
    | Readonly<{status: 'not_found'; automationName: string}>
    | Readonly<{
        status: 'conflict';
        automationName: string;
        expectedRevision: string;
        actualRevision: string;
    }>
    | Readonly<{status: 'duplicate'; runId: string}>;

export type RestartAutomationRunResult =
    | Readonly<{ok: true; previousRun: AutomationRun; run: AutomationRun}>
    | Readonly<{ok: false; run: AutomationRun | null; reason: string}>;

export type SavedAutomationRunService = Readonly<{
    start: (input: StartSavedAutomationRunInput) => Promise<StartSavedAutomationRunResult>;
    startFrozen: (input: StartFrozenAutomationRunInput) => Promise<StartSavedAutomationRunResult>;
    get: (runId: string) => AutomationRun | null;
    events: (runId: string) => readonly RunEvent[];
    list: () => readonly AutomationRun[];
    pause: (runId: string) => Promise<RunControlResult>;
    resume: (runId: string) => Promise<RunControlResult>;
    stepInto: (runId: string) => Promise<RunControlResult>;
    stepOver: (runId: string) => Promise<RunControlResult>;
    stepOut: (runId: string) => Promise<RunControlResult>;
    approve: (runId: string, interactionId: string, decidedBy: string) => Promise<RunControlResult>;
    deny: (runId: string, interactionId: string, decidedBy: string, reason?: string) => Promise<RunControlResult>;
    restart: (runId: string) => Promise<RestartAutomationRunResult>;
    stop: (runId: string, reason?: string) => Promise<RunControlResult>;
}>;

export type CreateSavedAutomationRunServiceOptions = Readonly<{
    loader: SavedAutomationLoaderPort;
    executor: SavedAutomationExecutorPort;
    semanticAction?: DslRunProjectionOptions['semanticAction'];
    /** Production composition supplies the Workspace aggregate's canonical
     * Browser activity owner. Omitted only by isolated Run tests. */
    activity?: RunWorkspaceActivityPort;
    workspaceName?: string;
    dataDir?: string;
    eventStorage?: RunEventStorage;
    launchStorage?: RunLaunchStorage;
    coordinatorFactory?: SavedAutomationRunCoordinatorFactory;
    createRunId?: () => string;
    now?: () => number;
}>;
