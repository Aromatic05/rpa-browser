import type {Action} from '@rpa/shared/action';
import type {WorkspaceFactory} from '@rpa/control/workspace';
import {
    createWorkspace,
    type CreateWorkspaceDeps,
    type Workspace,
} from '@rpa/workspace/runtime';
import {
    createWorkspaceBrowserSession,
    type CreateWorkspaceBrowserSessionOptions,
} from '@rpa/workspace/browser';

export type WorkspaceFactoryHostDeps = Omit<CreateWorkspaceDeps, 'name' | 'workflow' | 'browserSession'> & {
    tabNameKey: string;
    extensionPaths: string[];
    userDataRoot: string;
    dispatchAction: (action: Action) => Promise<Action>;
    onPageBound?: CreateWorkspaceBrowserSessionOptions['onPageBound'];
    onBindingClosed?: CreateWorkspaceBrowserSessionOptions['onBindingClosed'];
    onWsError?: CreateWorkspaceBrowserSessionOptions['onError'];
    onWsListening?: (workspaceName: string, url: string) => void;
    wsTap?: CreateWorkspaceBrowserSessionOptions['wsTap'];
    projectReply?: CreateWorkspaceBrowserSessionOptions['projectReply'];
    projectBroadcast?: CreateWorkspaceBrowserSessionOptions['projectBroadcast'];
};

export const createWorkspaceFactory = (deps: WorkspaceFactoryHostDeps): WorkspaceFactory =>
    (workspaceName, workflow) => {
        let workspace: Workspace | null = null;
        const browserSession = createWorkspaceBrowserSession({
            workspaceName,
            tabNameKey: deps.tabNameKey,
            extensionPaths: deps.extensionPaths,
            userDataRoot: deps.userDataRoot,
            portAllocator: deps.portAllocator,
            dispatchAction: deps.dispatchAction,
            hasRuntimeTab: (tabName) => workspace?.tabs.hasTab(tabName) ?? false,
            resetRuntimeTabs: () => workspace?.tabs.reset(),
            onPageBound: deps.onPageBound,
            onBindingClosed: deps.onBindingClosed,
            onError: deps.onWsError,
            onListening: (url) => deps.onWsListening?.(workspaceName, url),
            wsTap: deps.wsTap,
            projectReply: deps.projectReply,
            projectBroadcast: deps.projectBroadcast,
        });
        workspace = createWorkspace({
            name: workspaceName,
            workflow,
            browserSession,
            runtime: deps.runtime,
            recordingState: deps.recordingState,
            replayOptions: deps.replayOptions,
            navDedupeWindowMs: deps.navDedupeWindowMs,
            emit: deps.emit,
            runStepsHostDeps: deps.runStepsHostDeps,
            runnerConfig: deps.runnerConfig,
            portAllocator: deps.portAllocator,
            agentFactory: deps.agentFactory,
        });
        return workspace;
    };
