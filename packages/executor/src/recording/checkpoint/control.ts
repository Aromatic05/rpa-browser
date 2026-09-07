import {ActionError, ERROR_CODES, replyAction} from '@rpa/shared/action';
import type {ExecutorActionInput, ExecutorActionResult, ExecutorPageRegistryPort} from '../../runtime/context';
import type {ExecutionBindings} from '../../runtime/execution/bindings';
import {acquireWorkspaceExecution, requireWorkspaceState} from '../../runtime/execution/workspace';
import {
    clearCheckpointRecording,
    finishCheckpointRecording,
    getCheckpointRecordingSession,
    getRecordingBundle,
    normalizeRecordingStepOrder,
    startCheckpointRecording,
    type RecordingState,
} from '../recording';
import {
    listExecutableRecordingTabs,
    startRecordingCapture,
    stopRecordingCapture,
    type RecordingCaptureServices,
} from '../capture/lifecycle';
import {
    buildRecordedCheckpoint,
    checkpointEntityRuleOptions,
    checkpointStepSummary,
    requireCheckpointEntityRuleOption,
} from '../checkpoint_recording';
import {isRecord, requireWorkspaceName} from '../control_input';

export type CheckpointRecordControlServices = RecordingCaptureServices & Readonly<{
    runtime: ExecutionBindings;
    pageRegistry: ExecutorPageRegistryPort;
}>;

export type CheckpointRecordControl = Readonly<{
    handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult | null>;
}>;

export const createCheckpointRecordControl = (
    services: CheckpointRecordControlServices,
): CheckpointRecordControl => Object.freeze({
    handle: async (input) => {
        const {action, workspace} = input;

        if (action.type === 'checkpoint.record.start') {
            requireWorkspaceState(workspace, 'idle', action.type);
            const workspaceName = requireWorkspaceName(action, action.type);
            if (getCheckpointRecordingSession(services.recordingState, workspaceName)) {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, '已有检查点录制等待保存或取消');
            }
            const activeTab = workspace.tabs.getActiveTab();
            if (!activeTab) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'active tab not found');}
            const checkpointPayload = isRecord(action.payload) ? action.payload : {};
            const requestedKind = checkpointPayload.kind === 'recovery' ? 'recovery' : 'procedure';
            let binding!: Awaited<ReturnType<ExecutionBindings['awaitExecutableTab']>>;
            let entityOption!: ReturnType<typeof requireCheckpointEntityRuleOption>;
            const releaseStartupExecution = acquireWorkspaceExecution(workspace, action.type);
            try {
                binding = await services.runtime.awaitExecutableTab({
                    workspace,
                    pageRegistry: services.pageRegistry,
                    tabName: activeTab.name,
                    timeoutMs: 1500,
                });
                entityOption = requireCheckpointEntityRuleOption(
                    workspace,
                    binding.page.url(),
                    checkpointPayload,
                );
                if (!listExecutableRecordingTabs(workspace).length) {
                    throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, '当前没有可录制的页面');
                }
            } finally {
                releaseStartupExecution();
            }
            startCheckpointRecording(services.recordingState, workspaceName, {
                entryTabRef: activeTab.name,
                activeTabRef: activeTab.name,
                entryUrl: binding.page.url(),
                initialTabs: workspace.tabs.listTabs().map((tab) => ({
                    tabName: tab.name,
                    tabRef: tab.name,
                    url: tab.url,
                    title: tab.title,
                    active: tab.name === activeTab.name,
                })),
                kind: requestedKind,
                profileName: entityOption.profileName,
                businessTag: entityOption.businessTag,
                entityKind: entityOption.entityKind,
            });
            try {
                const started = await startRecordingCapture(services, workspace, action.type);
                return {
                    reply: replyAction(action, {
                        status: 'recording',
                        stepCount: 0,
                        pageUrl: started.pageUrl,
                        kind: requestedKind,
                        entityRule: entityOption,
                    }),
                    events: [],
                };
            } catch (error) {
                clearCheckpointRecording(services.recordingState, workspaceName);
                throw error;
            }
        }

        if (action.type === 'checkpoint.record.stop') {
            requireWorkspaceState(workspace, 'recording', action.type);
            const workspaceName = requireWorkspaceName(action, action.type);
            const session = getCheckpointRecordingSession(services.recordingState, workspaceName);
            if (session?.status !== 'recording') {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, '没有正在录制的检查点');
            }
            await stopRecordingCapture(services, workspace, action.type);
            const recordedBundle = getRecordingBundle(services.recordingState, session.token);
            const ordered = normalizeRecordingStepOrder(recordedBundle.steps, services.navDedupeWindowMs);
            services.recordingState.recordings.set(session.token, ordered);
            finishCheckpointRecording(services.recordingState, workspaceName);
            return {
                reply: replyAction(action, {
                    status: 'review',
                    stepCount: ordered.length,
                    steps: checkpointStepSummary(ordered, recordedBundle.enrichments),
                    entityRules: checkpointEntityRuleOptions(
                        workspace,
                        recordedBundle.manifest?.entryUrl || workspace.tabs.getActiveTab()?.page?.url() || '',
                    ),
                    kind: session.kind,
                    entityRule: session.profileName ? {
                        profileName: session.profileName,
                        businessTag: session.businessTag,
                        entityKind: session.entityKind,
                    } : null,
                }),
                events: [],
            };
        }

        if (action.type === 'checkpoint.record.get') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const session = getCheckpointRecordingSession(services.recordingState, workspaceName);
            if (!session) {
                const pageUrl = workspace.tabs.getActiveTab()?.page?.url() || '';
                return {
                    reply: replyAction(action, {
                        status: 'idle',
                        stepCount: 0,
                        steps: [],
                        entityRules: checkpointEntityRuleOptions(workspace, pageUrl),
                    }),
                    events: [],
                };
            }
            const bundle = getRecordingBundle(services.recordingState, session.token);
            return {
                reply: replyAction(action, {
                    status: session.status,
                    stepCount: bundle.steps.length,
                    steps: checkpointStepSummary(bundle.steps, bundle.enrichments),
                    entityRules: checkpointEntityRuleOptions(workspace, bundle.manifest?.entryUrl || ''),
                    kind: session.kind,
                    entityRule: session.profileName ? {
                        profileName: session.profileName,
                        businessTag: session.businessTag,
                        entityKind: session.entityKind,
                    } : null,
                }),
                events: [],
            };
        }

        if (action.type === 'checkpoint.record.cancel') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const session = getCheckpointRecordingSession(services.recordingState, workspaceName);
            if (!session) {
                return {reply: replyAction(action, {canceled: true}), events: []};
            }
            if (session.status === 'recording') {
                requireWorkspaceState(workspace, 'recording', action.type);
                await stopRecordingCapture(services, workspace, action.type);
                finishCheckpointRecording(services.recordingState, workspaceName);
            }
            clearCheckpointRecording(services.recordingState, workspaceName);
            return {reply: replyAction(action, {canceled: true}), events: []};
        }

        if (action.type === 'checkpoint.record.save') {
            requireWorkspaceState(workspace, 'idle', action.type);
            const workspaceName = requireWorkspaceName(action, action.type);
            const session = getCheckpointRecordingSession(services.recordingState, workspaceName);
            if (session?.status !== 'review') {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, '请先完成检查点录制');
            }
            const bundle = getRecordingBundle(services.recordingState, session.token);
            const artifact = buildRecordedCheckpoint(
                workspace,
                bundle.steps,
                bundle.enrichments,
                {
                    ...(action.payload || {}),
                    kind: session.kind,
                    profileName: session.profileName,
                    businessTag: session.businessTag,
                    entityKind: session.entityKind,
                },
            );
            const saved = workspace.workflow.save(artifact);
            if (saved.kind !== 'checkpoint') {
                throw new ActionError(ERROR_CODES.ERR_INTERNAL, '保存检查点失败');
            }
            clearCheckpointRecording(services.recordingState, workspaceName);
            return {
                reply: replyAction(action, {
                    saved: true,
                    checkpointId: saved.name,
                    name: saved.checkpoint.name,
                    stepCount: bundle.steps.length,
                }),
                events: [],
            };
        }

        return null;
    },
});
