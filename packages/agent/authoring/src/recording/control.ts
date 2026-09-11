import type {RunStepsDeps} from '@rpa/runner/runtime';
import { replyAction, type Action } from '@rpa/shared/action';
import { ActionError } from '@rpa/shared/action';
import { ERROR_CODES } from '@rpa/shared/action';
import type {WorkspaceActivityCoordinator} from '@rpa/shared/activity';
import type {ExecutorActionInput, ExecutorActionResult, ExecutorPageRegistryPort} from '@rpa/executor/context';
import {acquireWorkspaceExecution} from '@rpa/executor/execution';
import {
    awaitRecordingEnhancements,
    clearWorkspaceUnsavedRecording,
    createRecordedTabRef,
    flushWorkspacePendingRecordEvents,
    getRecordingBundle,
    getWorkspaceUnsavedRecordingBundle,
    normalizeRecordingStepOrder,
    resetWorkspaceUnsavedRecording,
    type RecordingState,
} from './recording';
import type {ReplayOptions} from './replay/runtime';
import type {StepResolve} from '@rpa/script/steps';
import type {RecordedTabRef, WorkflowRecording} from '@rpa/workflow/artifact';
import { persistRecordedStep } from './checkpoint/common';
import type { ExecutionBindings } from '@rpa/executor/execution';
import type { Logger } from '@rpa/shared/logging';
import { getLogger } from '@rpa/shared/logging';
import {
    listExecutableRecordingTabs,
    startRecordingCapture,
    stopRecordingCapture,
} from './capture/lifecycle';
import {createRecordingCaptureControl} from './capture/control';
import {createCheckpointRecordControl} from './checkpoint/control';
import {requireWorkspaceName} from './control_input';
import {listSavedRecordingSummaries} from './artifacts';
import {createReplayControl} from './replay/control';
import {
    beginRecordingActivity,
    finishRecordingActivity,
    recordingActivityStatus,
    requireRecordingActivity,
    updateRecordingActivity,
} from './activity';

export type RecordControlServices = {
    recordingState: RecordingState;
    activity: WorkspaceActivityCoordinator;
    runStepsDeps: RunStepsDeps;
    replayOptions: ReplayOptions;
    navDedupeWindowMs: number;
    runtime: ExecutionBindings;
    pageRegistry: ExecutorPageRegistryPort;
    emit?: (action: Action) => void;
    log: Logger | ((...args: unknown[]) => void);
};

export type RecordControl = {
    handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult>;
};

export const createRecordControl = (services: RecordControlServices): RecordControl => {
    const checkpointControl = createCheckpointRecordControl({
        recordingState: services.recordingState,
        activity: services.activity,
        navDedupeWindowMs: services.navDedupeWindowMs,
        runtime: services.runtime,
        pageRegistry: services.pageRegistry,
        log: services.log,
    });
    const replayControl = createReplayControl({
        recordingState: services.recordingState,
        runStepsDeps: services.runStepsDeps,
        replayOptions: services.replayOptions,
        runtime: services.runtime,
        pageRegistry: services.pageRegistry,
        ...(services.emit ? {emit: services.emit} : {}),
        log: services.log,
    });
    const captureControl = createRecordingCaptureControl({
        recordingState: services.recordingState,
        navDedupeWindowMs: services.navDedupeWindowMs,
        runtime: services.runtime,
        pageRegistry: services.pageRegistry,
    });
    return {
    handle: async (input) => {
        const { action, workspace } = input;
        const checkpointResult = await checkpointControl.handle(input);
        if (checkpointResult) {return checkpointResult;}
        const replayResult = await replayControl.handle(input);
        if (replayResult) {return replayResult;}
        const captureResult = await captureControl.handle(input);
        if (captureResult) {return captureResult;}

        if (action.type === 'record.start') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const activeTab = workspace.tabs.getActiveTab();
            if (!activeTab) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'active tab not found');}
            const activityLease = beginRecordingActivity(services.activity, 'demonstration', action.type);
            let captureStarted = false;
            try {
                let binding!: Awaited<ReturnType<ExecutionBindings['awaitExecutableTab']>>;
                const releaseStartupExecution = acquireWorkspaceExecution(workspace, action.type);
                try {
                    binding = await services.runtime.awaitExecutableTab({
                        workspace,
                        pageRegistry: services.pageRegistry,
                        tabName: activeTab.runtimeTabId,
                        timeoutMs: 1500,
                    });
                    if (!listExecutableRecordingTabs(workspace).length) {
                        throw new ActionError(
                            ERROR_CODES.ERR_BAD_ARGS,
                            `record.start requires at least one bound page in workspace: ${workspaceName}`,
                        );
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
                    throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'record.start could not bind the entry tab');
                }
                resetWorkspaceUnsavedRecording(services.recordingState, workspaceName, {
                    entryTabRef,
                    entryUrl: binding.page.url(),
                    initialTabs,
                });
                const started = await startRecordingCapture(services, workspace, action.type);
                captureStarted = true;
                updateRecordingActivity(services.activity, activityLease.activity.activityId, 'recording', action.type);
                return {reply: replyAction(action, {pageUrl: started.pageUrl, status: 'recording'}), events: []};
            } catch (error) {
                if (captureStarted) {
                    await stopRecordingCapture(services, workspace, `${action.type}.rollback`).catch(() => undefined);
                }
                clearWorkspaceUnsavedRecording(services.recordingState, workspaceName);
                if (activityLease.acquired) {services.activity.release(activityLease.activity.activityId);}
                throw error;
            }
        }

        if (action.type === 'record.stop') {
            requireWorkspaceName(action, action.type);
            const activity = requireRecordingActivity(services.activity, 'demonstration', action.type);
            if (activity.phase !== 'recording') {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'record.stop requires a recording Activity');
            }
            const stopped = await stopRecordingCapture(services, workspace, action.type);
            finishRecordingActivity(services.activity, activity, 'review');
            return {reply: replyAction(action, {pageUrl: stopped.pageUrl, status: 'review'}), events: []};
        }

        if (action.type === 'record.get') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const bundle = getWorkspaceUnsavedRecordingBundle(services.recordingState, workspaceName);
            return {
                reply: replyAction(action, {
                    status: recordingActivityStatus(services.activity, 'demonstration'),
                    steps: bundle.steps,
                    manifest: bundle.manifest,
                    enrichments: bundle.enrichments,
                    unsaved: { stepCount: bundle.steps.length },
                }),
                events: [],
            };
        }

        if (action.type === 'record.save') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const activity = requireRecordingActivity(services.activity, 'demonstration', action.type);
            if (activity.phase !== 'review') {
                throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'record.save requires a review Activity');
            }
            const payload = (action.payload || {}) as { recordingName?: string; includeStepResolve?: boolean };
            const workflow = workspace.workflow;
            const recordLog = getLogger('record');
            const token = services.recordingState.workspaceUnsavedRecording.get(workspaceName) || `unsaved:${workspaceName}`;
            const activeTabName = workspace.tabs.getActiveTab()?.runtimeTabId || '';
            flushWorkspacePendingRecordEvents(services.recordingState, workspaceName, activeTabName);
            const pendingCount = services.recordingState.pendingEnhancements.get(token)?.size || 0;
            recordLog('save_wait_enrichment', { workspaceName, pendingCount });
            await awaitRecordingEnhancements(services.recordingState, workspaceName);
            const bundle = getWorkspaceUnsavedRecordingBundle(services.recordingState, workspaceName);
            if (!bundle.steps.length) {
                throw new ActionError(ERROR_CODES.ERR_RECORDING_EMPTY, 'unsaved recording is empty');
            }
            const recordingName = (payload.recordingName || '').trim() || `recording-${Date.now()}`;
            const orderedSteps = normalizeRecordingStepOrder(bundle.steps, services.navDedupeWindowMs);
            services.recordingState.recordings.set(token, orderedSteps);
            const stepTabRefs: Record<string, RecordedTabRef> = {};
            for (const step of orderedSteps) {
                const tabRef = step.meta?.tabName;
                if (!tabRef) {
                    throw new ActionError(
                        ERROR_CODES.ERR_BAD_STATE,
                        `recorded step missing logical tab identity: ${step.id}`,
                    );
                }
                stepTabRefs[step.id] = tabRef as RecordedTabRef;
            }
            const stepResolves: Record<string, StepResolve> = {};
            const persistedSteps = payload.includeStepResolve === true
                ? orderedSteps.map((step, index) => persistRecordedStep(step, index, bundle.enrichments, stepResolves))
                : orderedSteps.map((step, index) => persistRecordedStep(step, index, {}, stepResolves));
            if (!bundle.manifest?.entryTabRef) {
                throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'recording manifest missing entryTabRef');
            }
            const artifact: WorkflowRecording = {
                kind: 'recording',
                name: recordingName,
                recording: {
                    version: 2,
                    recordingName,
                    workspaceName,
                    entryTabRef: bundle.manifest.entryTabRef,
                    initialTabs: bundle.manifest.initialTabs.map((tab) => ({
                        tabRef: tab.tabRef,
                        url: tab.url,
                        title: tab.title,
                        active: tab.active,
                    })),
                    entryUrl: bundle.manifest.entryUrl,
                    tabs: bundle.manifest.tabs.map((item) => ({
                        tabRef: item.tabRef,
                        url: item.lastSeenUrl || item.firstSeenUrl,
                    })),
                    stepTabRefs,
                    createdAt: Date.now(),
                    stepCount: orderedSteps.length,
                },
                steps: persistedSteps,
                stepResolves,
            };
            workflow.save(artifact);
            finishRecordingActivity(services.activity, activity, 'terminal');
            return {
                reply: replyAction(action, { saved: true, recordingName, workspaceName, stepCount: orderedSteps.length }),
                events: [],
            };
        }

        if (action.type === 'record.load') {
            throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, 'record.load is unsupported');
        }

        if (action.type === 'record.clear') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const current = services.activity.read().activity;
            if (current) {
                const activity = requireRecordingActivity(services.activity, 'demonstration', action.type);
                if (activity.phase === 'recording') {
                    throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'record.clear requires recording to be stopped first');
                }
                finishRecordingActivity(services.activity, activity, 'terminal');
            }
            clearWorkspaceUnsavedRecording(services.recordingState, workspaceName);
            return { reply: replyAction(action, { cleared: true }), events: [] };
        }

        if (action.type === 'record.list') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const unsaved = getWorkspaceUnsavedRecordingBundle(services.recordingState, workspaceName);
            const recordings = listSavedRecordingSummaries(workspace);
            return { reply: replyAction(action, { recordings, unsaved: { stepCount: unsaved.steps.length } }), events: [] };
        }

        throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, `unsupported action: ${action.type}`);
    },
    };
};
