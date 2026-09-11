import {ActionError, ERROR_CODES, replyAction} from '@rpa/shared/action';
import type {WorkspaceActivityCoordinator} from '@rpa/shared/activity';
import type {ExecutorActionInput, ExecutorActionResult, ExecutorPageRegistryPort} from '@rpa/executor/context';
import type {ExecutionBindings} from '@rpa/executor/execution';
import {acquireWorkspaceExecution} from '@rpa/executor/execution';
import {
    clearCheckpointRecording,
    createRecordedTabRef,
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
    suggestProcedureMappings,
} from '../checkpoint_recording';
import {isRecord, requireWorkspaceName} from '../control_input';
import {
    beginRecordingActivity,
    finishRecordingActivity,
    recordingActivityStatus,
    requireRecordingActivity,
    updateRecordingActivity,
} from '../activity';

export type CheckpointRecordControlServices = RecordingCaptureServices & Readonly<{
    activity: WorkspaceActivityCoordinator;
    runtime: ExecutionBindings;
    pageRegistry: ExecutorPageRegistryPort;
}>;

export type CheckpointRecordControl = Readonly<{
    handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult | null>;
}>;

const procedureMappingSuggestions = (
    workspace: ExecutorActionInput['workspace'],
    pageUrl: string,
    session: NonNullable<ReturnType<typeof getCheckpointRecordingSession>>,
    steps: Parameters<typeof suggestProcedureMappings>[0],
    enrichments: Parameters<typeof suggestProcedureMappings>[1],
) => {
    if (session.kind !== 'procedure' || !session.profileName || !session.businessTag) {return [];}
    const option = checkpointEntityRuleOptions(workspace, pageUrl).find((candidate) =>
        candidate.profileName === session.profileName
        && candidate.businessTag === session.businessTag
        && (!session.entityKind || candidate.entityKind === session.entityKind));
    return option ? suggestProcedureMappings(steps, enrichments, option) : [];
};

export const createCheckpointRecordControl = (
    services: CheckpointRecordControlServices,
): CheckpointRecordControl => Object.freeze({
    handle: async (input) => {
        const {action, workspace} = input;

        if (action.type === 'checkpoint.record.start') {
            const workspaceName = requireWorkspaceName(action, action.type);
            if (getCheckpointRecordingSession(services.recordingState, workspaceName)) {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, '已有检查点录制等待保存或取消');
            }
            const activeTab = workspace.tabs.getActiveTab();
            if (!activeTab) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'active tab not found');}
            const checkpointPayload = isRecord(action.payload) ? action.payload : {};
            const requestedKind = checkpointPayload.kind === 'recovery' ? 'recovery' : 'procedure';
            const activityLease = beginRecordingActivity(services.activity, requestedKind, action.type);
            let captureStarted = false;
            try {
                let binding!: Awaited<ReturnType<ExecutionBindings['awaitExecutableTab']>>;
                let entityOption!: ReturnType<typeof requireCheckpointEntityRuleOption>;
                const releaseStartupExecution = acquireWorkspaceExecution(workspace, action.type);
                try {
                    binding = await services.runtime.awaitExecutableTab({
                        workspace,
                        pageRegistry: services.pageRegistry,
                        tabName: activeTab.runtimeTabId,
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
                const initialTabs = workspace.tabs.listTabs().map((tab) => ({
                    tabName: tab.runtimeTabId,
                    tabRef: createRecordedTabRef(),
                    url: tab.url,
                    title: tab.title,
                    active: tab.runtimeTabId === activeTab.runtimeTabId,
                }));
                const entryTabRef = initialTabs.find((tab) => tab.tabName === activeTab.runtimeTabId)?.tabRef;
                if (!entryTabRef) {
                    throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'checkpoint recording could not bind the entry tab');
                }
                startCheckpointRecording(services.recordingState, workspaceName, {
                    entryTabRef,
                    entryUrl: binding.page.url(),
                    initialTabs,
                    kind: requestedKind,
                    profileName: entityOption.profileName,
                    businessTag: entityOption.businessTag,
                    entityKind: entityOption.entityKind,
                });
                const started = await startRecordingCapture(services, workspace, action.type);
                captureStarted = true;
                updateRecordingActivity(services.activity, activityLease.activity.activityId, 'recording', action.type);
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
                if (captureStarted) {
                    await stopRecordingCapture(services, workspace, `${action.type}.rollback`).catch(() => undefined);
                }
                clearCheckpointRecording(services.recordingState, workspaceName);
                if (activityLease.acquired) {services.activity.release(activityLease.activity.activityId);}
                throw error;
            }
        }

        if (action.type === 'checkpoint.record.stop') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const session = getCheckpointRecordingSession(services.recordingState, workspaceName);
            if (session?.status !== 'recording') {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, '没有正在录制的检查点');
            }
            const activity = requireRecordingActivity(services.activity, session.kind, action.type);
            if (activity.phase !== 'recording') {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'checkpoint.record.stop requires a recording Activity');
            }
            await stopRecordingCapture(services, workspace, action.type);
            const recordedBundle = getRecordingBundle(services.recordingState, session.token);
            const ordered = normalizeRecordingStepOrder(recordedBundle.steps, services.navDedupeWindowMs);
            const reviewPageUrl = recordedBundle.manifest?.entryUrl || workspace.tabs.getActiveTab()?.page?.url() || '';
            services.recordingState.recordings.set(session.token, ordered);
            finishCheckpointRecording(services.recordingState, workspaceName);
            finishRecordingActivity(services.activity, activity, 'review');
            return {
                reply: replyAction(action, {
                    status: 'review',
                    stepCount: ordered.length,
                    steps: checkpointStepSummary(ordered, recordedBundle.enrichments),
                    entityRules: checkpointEntityRuleOptions(workspace, reviewPageUrl),
                    suggestedMappings: procedureMappingSuggestions(
                        workspace,
                        reviewPageUrl,
                        session,
                        ordered,
                        recordedBundle.enrichments,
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
            const reviewPageUrl = bundle.manifest?.entryUrl || '';
            return {
                reply: replyAction(action, {
                    status: recordingActivityStatus(services.activity, session.kind),
                    stepCount: bundle.steps.length,
                    steps: checkpointStepSummary(bundle.steps, bundle.enrichments),
                    entityRules: checkpointEntityRuleOptions(workspace, reviewPageUrl),
                    suggestedMappings: procedureMappingSuggestions(
                        workspace,
                        reviewPageUrl,
                        session,
                        bundle.steps,
                        bundle.enrichments,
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

        if (action.type === 'checkpoint.record.cancel') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const session = getCheckpointRecordingSession(services.recordingState, workspaceName);
            if (!session) {
                return {reply: replyAction(action, {canceled: true}), events: []};
            }
            if (session.status === 'recording') {
                const activity = requireRecordingActivity(services.activity, session.kind, action.type);
                await stopRecordingCapture(services, workspace, action.type);
                finishCheckpointRecording(services.recordingState, workspaceName);
                finishRecordingActivity(services.activity, activity, 'review');
            }
            clearCheckpointRecording(services.recordingState, workspaceName);
            const remainingActivity = services.activity.read().activity;
            if (remainingActivity) {
                const activity = requireRecordingActivity(services.activity, session.kind, action.type);
                finishRecordingActivity(services.activity, activity, 'terminal');
            }
            return {reply: replyAction(action, {canceled: true}), events: []};
        }

        if (action.type === 'checkpoint.record.save') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const session = getCheckpointRecordingSession(services.recordingState, workspaceName);
            if (session?.status !== 'review') {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, '请先完成检查点录制');
            }
            const activity = requireRecordingActivity(services.activity, session.kind, action.type);
            if (activity.phase !== 'review') {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'checkpoint.record.save requires a review Activity');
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
            finishRecordingActivity(services.activity, activity, 'terminal');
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
