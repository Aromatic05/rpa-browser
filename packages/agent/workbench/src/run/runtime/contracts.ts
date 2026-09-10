import type {AgentProgramExecutionStart, AgentProgram} from '@rpa/harness/execution';
import type {DslBreakpoint, DslDebugPort} from '@rpa/executor/debug';
import type {DslDebugExecutionSession, PausedDslDebugExecution} from '@rpa/harness/debug';
import type {AgentProgramLibrary} from '@rpa/harness/execution';
import type {AutomationRun, DslRunProjectionOptions, RunEvent, RunExecutionPort} from '../contracts';
import type {RunEventStorage} from '../storage';
import type {RunLaunchStorage} from './storage';
import type {
    AutomationRunCoordinator,
    RunControlResult,
} from '../service';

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
    automationName?: string;
    input: Readonly<Record<string, unknown>>;
    breakpoints?: readonly DslBreakpoint[];
}>;

export type StartSavedAutomationRunResult =
    | Readonly<{status: 'started'; run: AutomationRun}>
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
    workspaceName?: string;
    dataDir?: string;
    eventStorage?: RunEventStorage;
    launchStorage?: RunLaunchStorage;
    coordinatorFactory?: SavedAutomationRunCoordinatorFactory;
    createRunId?: () => string;
    now?: () => number;
}>;
