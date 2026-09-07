import type {RunStepsDeps} from '../runner/run_steps_types';
import { replyAction, type Action } from '@rpa/shared/action';
import { ActionError } from '@rpa/shared/action';
import { ERROR_CODES } from '@rpa/shared/action';
import type {ExecutorActionInput, ExecutorActionResult, ExecutorPageRegistryPort} from '../runtime/context';
import {acquireWorkspaceExecution, requireWorkspaceState} from '../runtime/execution/workspace';
import {
    awaitRecordingEnhancements,
    clearWorkspaceUnsavedRecording,
    flushWorkspacePendingRecordEvents,
    getRecordingBundle,
    getWorkspaceUnsavedRecordingBundle,
    isWorkspaceRecordingEnabled,
    normalizeRecordingStepOrder,
    resetWorkspaceUnsavedRecording,
    trackWorkspaceRecordingEvent,
    type RecordingState,
} from './recording';
import type {RecorderEvent} from './capture/recorder';
import { ingestRecordPayload } from './pipeline/input';
import type {ReplayOptions} from './replay/runtime';
import type { StepResolve, StepUnion } from '@rpa/script/steps';
import type {WorkflowRecording} from '../workflow';
import { persistRecordedStep } from './checkpoint/common';
import type { ExecutionBindings } from '../runtime/execution/bindings';
import type { Logger } from '@rpa/shared/logging';
import { getLogger } from '@rpa/shared/logging';
import {
    listExecutableRecordingTabs,
    startRecordingCapture,
    stopRecordingCapture,
} from './capture/lifecycle';
import {createCheckpointRecordControl} from './checkpoint/control';
import {requireWorkspaceName} from './control_input';
import {listSavedRecordingSummaries} from './artifacts';
import {createReplayControl} from './replay/control';

export type RecordControlServices = {
    recordingState: RecordingState;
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
    return {
    handle: async (input) => {
        const { action, workspace } = input;
        const checkpointResult = await checkpointControl.handle(input);
        if (checkpointResult) {return checkpointResult;}
        const replayResult = await replayControl.handle(input);
        if (replayResult) {return replayResult;}

        if (action.type === 'record.start') {
            requireWorkspaceState(workspace, 'idle', action.type);
            const workspaceName = requireWorkspaceName(action, action.type);
            const activeTab = workspace.tabs.getActiveTab();
            if (!activeTab) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'active tab not found');}
            let binding!: Awaited<ReturnType<ExecutionBindings['awaitExecutableTab']>>;
            const releaseStartupExecution = acquireWorkspaceExecution(workspace, action.type);
            try {
                binding = await services.runtime.awaitExecutableTab({
                    workspace,
                    pageRegistry: services.pageRegistry,
                    tabName: activeTab.name,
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
            resetWorkspaceUnsavedRecording(services.recordingState, workspaceName, {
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
            });
            const started = await startRecordingCapture(services, workspace, action.type);
            return {reply: replyAction(action, {pageUrl: started.pageUrl}), events: []};
        }

        if (action.type === 'record.stop') {
            requireWorkspaceState(workspace, 'recording', action.type);
            requireWorkspaceName(action, action.type);
            const stopped = await stopRecordingCapture(services, workspace, action.type);
            return {reply: replyAction(action, {pageUrl: stopped.pageUrl}), events: []};
        }

        if (action.type === 'record.get') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const bundle = getWorkspaceUnsavedRecordingBundle(services.recordingState, workspaceName);
            return {
                reply: replyAction(action, {
                    steps: bundle.steps,
                    manifest: bundle.manifest,
                    enrichments: bundle.enrichments,
                    unsaved: { stepCount: bundle.steps.length },
                }),
                events: [],
            };
        }

        if (action.type === 'record.save') {
            requireWorkspaceState(workspace, 'idle', action.type);
            const workspaceName = requireWorkspaceName(action, action.type);
            const payload = (action.payload || {}) as { recordingName?: string; includeStepResolve?: boolean };
            const workflow = workspace.workflow;
            const recordLog = getLogger('record');
            const token = services.recordingState.workspaceUnsavedRecording.get(workspaceName) || `unsaved:${workspaceName}`;
            const activeTabName = workspace.tabs.getActiveTab()?.name || '';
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
            const stepResolves: Record<string, StepResolve> = {};
            const persistedSteps = payload.includeStepResolve === true
                ? orderedSteps.map((step, index) => persistRecordedStep(step, index, bundle.enrichments, stepResolves))
                : orderedSteps.map((step, index) => persistRecordedStep(step, index, {}, stepResolves));
            if (!bundle.manifest?.activeTabRef) {
                throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'recording manifest missing activeTabRef');
            }
            const artifact: WorkflowRecording = {
                kind: 'recording',
                name: recordingName,
                recording: {
                    version: 1,
                    recordingName,
                    workspaceName,
                    activeTabRef: bundle.manifest.activeTabRef,
                    initialTabs: bundle.manifest.initialTabs,
                    entryUrl: bundle.manifest.entryUrl,
                    tabs: bundle.manifest.tabs.map((item) => ({
                        tabName: item.tabName,
                        url: item.lastSeenUrl || item.firstSeenUrl,
                    })),
                    createdAt: Date.now(),
                    stepCount: orderedSteps.length,
                },
                steps: persistedSteps,
                stepResolves,
            };
            workflow.save(artifact);
            return {
                reply: replyAction(action, { saved: true, recordingName, workspaceName, stepCount: orderedSteps.length }),
                events: [],
            };
        }

        if (action.type === 'record.load') {
            throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, 'record.load is unsupported');
        }

        if (action.type === 'record.clear') {
            requireWorkspaceState(workspace, 'idle', action.type);
            const workspaceName = requireWorkspaceName(action, action.type);
            clearWorkspaceUnsavedRecording(services.recordingState, workspaceName);
            return { reply: replyAction(action, { cleared: true }), events: [] };
        }

        if (action.type === 'record.list') {
            const workspaceName = requireWorkspaceName(action, action.type);
            const unsaved = getWorkspaceUnsavedRecordingBundle(services.recordingState, workspaceName);
            const recordings = listSavedRecordingSummaries(workspace);
            return { reply: replyAction(action, { recordings, unsaved: { stepCount: unsaved.steps.length } }), events: [] };
        }

        if (action.type === 'record.event') {
            return await trackWorkspaceRecordingEvent(services.recordingState, workspace.name, async () => {
            const recordLog = getLogger('record');
            const activeTab = workspace.tabs.getActiveTab();
            const fallbackTabName = activeTab?.name || '';
            if (!fallbackTabName) {
                throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'active tab not found');
            }
            const payload = action.payload as StepUnion | RecorderEvent | undefined;
            if (!payload) {
                throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'missing record.event payload');
            }
            const sourceTabName = typeof (payload as RecorderEvent).tabName === 'string'
                ? ((payload as RecorderEvent).tabName || '').trim()
                : '';
            const sourceTab = sourceTabName ? workspace.tabs.getTab(sourceTabName) : null;
            const targetTab = sourceTab || activeTab;
            const tabName = targetTab?.name || fallbackTabName;
            let page = targetTab?.page || null;
            if (isWorkspaceRecordingEnabled(services.recordingState, workspace.name) && !page) {
                try {
                    const binding = await services.runtime.awaitExecutableTab({
                        workspace,
                        pageRegistry: services.pageRegistry,
                        tabName,
                        timeoutMs: 1500,
                    });
                    page = binding.page;
                } catch (error) {
                    recordLog('record_event_ensure_page_failed', {
                        workspaceName: workspace.name,
                        tabName,
                        sourceTabName,
                        message: error instanceof Error ? error.message : String(error),
                        details: error && typeof error === 'object' && 'details' in error ? (error as { details?: unknown }).details : undefined,
                    });
                }
            }
            recordLog('record_event_context', {
                workspaceName: workspace.name,
                fallbackTabName,
                sourceTabName,
                resolvedTabName: tabName,
                hasPage: Boolean(page),
                activeHasPage: Boolean(activeTab?.page),
                sourceHasPage: Boolean(sourceTab?.page),
            });
            const result = await ingestRecordPayload({
                state: services.recordingState,
                payload,
                page,
                tabName,
                currentUrl: activeTab?.url,
                workspaceName: workspace.name,
                navDedupeWindowMs: services.navDedupeWindowMs,
            });
            return { reply: replyAction(action, { accepted: result.accepted, mode: result.mode }), events: [] };
            });
        }

        throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, `unsupported action: ${action.type}`);
    },
    };
};
