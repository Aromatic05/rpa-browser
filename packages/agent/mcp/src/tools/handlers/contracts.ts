import type {Page} from 'playwright';
import type {WorkspaceTabsPort as WorkspaceTabs} from '@rpa/executor/context';
import type {RunnerConfig} from '@rpa/shared/config';
import type {RunStepsDeps} from '@rpa/runner/runtime';

export type WorkspaceMcpToolDeps = {
    workspace: { name: string; tabs: WorkspaceTabs };
    runStepsDeps: RunStepsDeps;
    config?: RunnerConfig;
    log?: (...args: unknown[]) => void;
    awaitTabPage?: (tabName: string, timeoutMs: number) => Promise<Page>;
    runWorkspaceExecution?: <T>(actionType: string, run: () => Promise<T>) => Promise<T>;
};
