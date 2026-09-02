import type {AgentProgramExecutionStart, AgentProgramExecutor, AgentProgram} from '../../../execution/program/contracts';
import type {DslDebugPort} from '../../../../automation/dsl/debug/contracts';
import type {AgentProgramLibrary} from '../../../execution/program/library';
import type {AutomationRun, DslRunProjectionOptions, RunEvent, RunExecutionPort} from '../contracts';
import type {
    AutomationRunCoordinator,
    RunControlResult,
} from '../service';

export type SavedAutomationLoaderPort = Pick<AgentProgramLibrary, 'load'>;

export type SavedAutomationExecutorPort = AgentProgramExecutor & Readonly<{
    executeObserved?: (program: AgentProgram, observer: DslDebugPort) => Promise<AgentProgramExecutionStart>;
}>;

export type SavedAutomationRunCoordinatorFactory = (
    execution: RunExecutionPort,
) => AutomationRunCoordinator;

export type StartSavedAutomationRunInput = Readonly<{
    automationName: string;
    expectedRevision?: string;
    input: Readonly<Record<string, unknown>>;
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

export type SavedAutomationRunService = Readonly<{
    start: (input: StartSavedAutomationRunInput) => Promise<StartSavedAutomationRunResult>;
    get: (runId: string) => AutomationRun | null;
    events: (runId: string) => readonly RunEvent[];
    pause: (runId: string) => Promise<RunControlResult>;
    resume: (runId: string) => Promise<RunControlResult>;
    stop: (runId: string, reason?: string) => Promise<RunControlResult>;
}>;

export type CreateSavedAutomationRunServiceOptions = Readonly<{
    loader: SavedAutomationLoaderPort;
    executor: SavedAutomationExecutorPort;
    semanticAction?: DslRunProjectionOptions['semanticAction'];
    coordinatorFactory?: SavedAutomationRunCoordinatorFactory;
    createRunId?: () => string;
    now?: () => number;
}>;
