import type {RunnerConfig} from '@rpa/shared/config';
import type {WorkspaceActivityCoordinator} from '@rpa/shared/activity';
import type {ExecutorActionInput, ExecutorActionResult} from '@rpa/executor/context';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import type {PortAllocator, WorkspaceService} from '@rpa/executor/runtime';
import type {WorkspaceTabs} from './tabs';
import type {WorkspaceEntityReveal} from './entity';

export type WorkspaceAgentBinding = {
    service: WorkspaceService;
    control: {
        handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult>;
    };
};

export type WorkspaceAgentFactoryDeps = {
    workspaceName: string;
    tabs: WorkspaceTabs;
    runStepsDeps: RunStepsDeps;
    runnerConfig: RunnerConfig;
    portAllocator: PortAllocator;
    runWorkspaceExecution: <T>(actionType: string, run: () => Promise<T>) => Promise<T>;
    activity: WorkspaceActivityCoordinator;
    revealEntity: WorkspaceEntityReveal;
};

export type WorkspaceAgentFactory = (deps: WorkspaceAgentFactoryDeps) => WorkspaceAgentBinding;
