/**
 * WorkspaceRouter is a prefix-only forwarder for one Workspace.
 *
 * DISCIPLINE:
 * - It MUST NOT parse domain payloads.
 * - It MUST NOT construct domain business replies.
 * - It MUST NOT know WorkspaceRegistry or other Workspace instances.
 * - It MUST enforce the Workspace Activity owner before forwarding a domain action.
 * - It maps the Workspace aggregate to ExecutorActionInput only at the executor boundary.
 */
import {ActionError, ERROR_CODES, type Action} from '@rpa/shared/action';
import {createPrefixRouteSnapshot, dispatchPrefixRoute} from '@rpa/shared/route';
import type {ExecutorActionInput, ExecutorActionResult} from '@rpa/executor/context';
import type {RecordControl} from '@rpa/authoring/recording';
import type {EntityAuthoringControl} from '@rpa/authoring/entity';
import type {DslControl} from '@rpa/executor/language';
import type {CheckpointControl} from '@rpa/executor/checkpoint';
import type {RunnerControl} from '@rpa/runner/runtime';
import type {McpControl} from '@rpa/mcp/runtime';
import type {TabsControl} from './tab_control';
import type {Workspace, WorkspaceRouterPort} from './contracts';
import {toExecutorWorkspaceContext} from './context';
import {assertWorkspaceActivityAllowsAction} from './activity_guard';

export type WorkspaceRouterDeps = {
    tabs: TabsControl;
    recording: RecordControl;
    dsl: DslControl;
    checkpoint: CheckpointControl;
    entity: EntityAuthoringControl;
    runner: RunnerControl;
    mcp: McpControl;
    agent: {handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult>};
};

export type WorkspaceRouter = WorkspaceRouterPort;

type WorkspaceRouteInput = Readonly<{action: Action; workspace: Workspace}>;

export const createWorkspaceRouter = (deps: WorkspaceRouterDeps): WorkspaceRouter => {
    const executor = (
        control: {handle(input: ExecutorActionInput): Promise<ExecutorActionResult>},
    ) => async ({action, workspace}: WorkspaceRouteInput): Promise<ExecutorActionResult> =>
        await control.handle({action, workspace: toExecutorWorkspaceContext(workspace)});

    const snapshot = createPrefixRouteSnapshot<WorkspaceRouteInput, ExecutorActionResult>([
        {prefix: 'checkpoint.record', handle: executor(deps.recording)},
        {prefix: 'tab', handle: async ({action, workspace}) => await deps.tabs.handle(action, workspace)},
        {prefix: 'record', handle: executor(deps.recording)},
        {prefix: 'play', handle: executor(deps.recording)},
        {prefix: 'dsl', handle: executor(deps.dsl)},
        {prefix: 'checkpoint', handle: executor(deps.checkpoint)},
        {prefix: 'entity_rules', handle: executor(deps.entity)},
        {prefix: 'task.run', handle: executor(deps.runner)},
        {prefix: 'mcp', handle: executor(deps.mcp)},
        {prefix: 'agent', handle: executor(deps.agent)},
    ]);

    return {
        handle: async (action, workspace) => {
            assertWorkspaceActivityAllowsAction(workspace, action.type);
            const result = await dispatchPrefixRoute(snapshot, action.type, {action, workspace});
            if (result) {return result;}
            throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, `unsupported action: ${action.type}`);
        },
    };
};
