import crypto from 'node:crypto';
import {
    ACTION_TYPES,
    ActionError,
    ERROR_CODES,
    replyAction,
    type Action,
} from '@rpa/shared/action';
import type {Logger} from '@rpa/shared/logging';
import type {StepResolve} from '@rpa/script/steps';
import type {RecordedTabRef} from '@rpa/workflow/artifact';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import type {ExecutorActionInput, ExecutorActionResult, ExecutorPageRegistryPort} from '@rpa/executor/context';
import type {ExecutionBindings} from '@rpa/executor/execution';
import {
    acquireWorkspaceExecution,
    enterWorkspaceState,
    getWorkspaceState,
    leaveWorkspaceState,
    requireWorkspaceState,
} from '@rpa/executor/execution';
import {RECORDING_DUMMY} from '../artifacts';
import {isRecord} from '../control_input';
import {
    beginReplay,
    cancelReplay,
    endReplay,
    getWorkspaceUnsavedRecordingBundle,
    type RecordingState,
} from '../recording';
import {replayRecording, type ReplayEvent, type ReplayOptions, type ReplayTopology} from './runtime';

export type ReplayControlServices = Readonly<{
    recordingState: RecordingState;
    runStepsDeps: RunStepsDeps;
    replayOptions: ReplayOptions;
    runtime: ExecutionBindings;
    pageRegistry: ExecutorPageRegistryPort;
    emit?: (action: Action) => void;
    log: Logger | ((...args: unknown[]) => void);
}>;

export type ReplayControl = Readonly<{
    handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult | null>;
}>;

const logWarning = (log: ReplayControlServices['log'], ...args: unknown[]): void => {
    if ('warning' in log && typeof log.warning === 'function') {
        log.warning(...args);
        return;
    }
    log(...args);
};

const logError = (log: ReplayControlServices['log'], ...args: unknown[]): void => {
    if ('error' in log && typeof log.error === 'function') {
        log.error(...args);
        return;
    }
    log(...args);
};

export const createReplayControl = (services: ReplayControlServices): ReplayControl => {
    let activeReplay: {tabName: string; completion: Promise<void>; owner: symbol} | null = null;

    return Object.freeze({
        handle: async (input) => {
            const {action, workspace} = input;

            if (action.type === 'play.stop') {
                requireWorkspaceState(workspace, 'playing', action.type);
                const replay = activeReplay;
                if (!replay) {
                    throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'playback session is not active');
                }
                cancelReplay(services.recordingState, replay.tabName);
                await replay.completion;
                if (getWorkspaceState(workspace) === 'playing') {
                    leaveWorkspaceState(workspace, 'playing', action.type);
                }
                return {reply: replyAction(action, {stopped: true}), events: []};
            }

            if (action.type !== 'play.start') {return null;}

            requireWorkspaceState(workspace, 'idle', action.type);
            const payload = (action.payload || {}) as {stopOnError?: boolean; recordingName?: string};
            const currentTab = workspace.tabs.getActiveTab();
            if (!currentTab) {
                throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'active tab not found');
            }
            const currentWorkspaceName = workspace.name;
            const sourceRecordingName = (payload.recordingName || '').trim();
            const stopOnError = payload.stopOnError ?? true;

            const bundle: {
                recordingToken: string;
                steps: ReturnType<typeof getWorkspaceUnsavedRecordingBundle>['steps'];
                enrichments: ReturnType<typeof getWorkspaceUnsavedRecordingBundle>['enrichments'];
                stepResolves?: Record<string, StepResolve>;
                topology: ReplayTopology;
                entryUrl?: string;
            } = (() => {
                if (!sourceRecordingName) {
                    const unsaved = getWorkspaceUnsavedRecordingBundle(services.recordingState, currentWorkspaceName);
                    if (!unsaved.manifest?.entryTabRef) {
                        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'unsaved recording missing entryTabRef');
                    }
                    const stepTabRefs: Record<string, RecordedTabRef> = {};
                    for (const step of unsaved.steps) {
                        if (!step.meta?.tabName) {
                            throw new ActionError(ERROR_CODES.ERR_BAD_STATE, `unsaved recording step missing tab identity: ${step.id}`);
                        }
                        stepTabRefs[step.id] = step.meta.tabName as RecordedTabRef;
                    }
                    return {
                        recordingToken: unsaved.recordingToken,
                        steps: unsaved.steps,
                        enrichments: unsaved.enrichments,
                        stepResolves: {},
                        entryUrl: unsaved.manifest.entryUrl,
                        topology: {
                            entryTabRef: unsaved.manifest.entryTabRef,
                            initialTabs: unsaved.manifest.initialTabs.map((tab) => ({
                                tabRef: tab.tabRef,
                                url: tab.url,
                                title: tab.title,
                                active: tab.active,
                            })),
                            tabs: unsaved.manifest.tabs.map((tab) => ({
                                tabRef: tab.tabRef,
                                ...(tab.lastSeenUrl || tab.firstSeenUrl
                                    ? {url: tab.lastSeenUrl || tab.firstSeenUrl}
                                    : {}),
                            })),
                            stepTabRefs,
                        },
                    };
                }
                const loaded = workspace.workflow.get(sourceRecordingName, RECORDING_DUMMY);
                if (loaded?.kind !== 'recording') {
                    throw new ActionError(
                        ERROR_CODES.ERR_RECORDING_NOT_FOUND,
                        `recording not found: ${sourceRecordingName}`,
                    );
                }
                return {
                    recordingToken: `saved:${sourceRecordingName}`,
                    steps: loaded.steps,
                    topology: {
                        entryTabRef: loaded.recording.entryTabRef,
                        initialTabs: loaded.recording.initialTabs,
                        tabs: loaded.recording.tabs,
                        stepTabRefs: loaded.recording.stepTabRefs,
                    },
                    entryUrl: loaded.recording.entryUrl,
                    enrichments: {},
                    stepResolves: loaded.stepResolves,
                };
            })();

            if (!bundle.steps.length) {
                throw new ActionError(ERROR_CODES.ERR_RECORDING_EMPTY, 'recording is empty');
            }

            const replayWorkspaceName = currentWorkspaceName;
            const initialTabName = currentTab.runtimeTabId;
            const releaseStartupExecution = acquireWorkspaceExecution(workspace, action.type);
            try {
                const initialBinding = await services.runtime.awaitExecutableTab({
                    workspace,
                    pageRegistry: services.pageRegistry,
                    tabName: initialTabName,
                    timeoutMs: 1500,
                });
                if (bundle.entryUrl && initialBinding.page.url() !== bundle.entryUrl) {
                    try {
                        await initialBinding.page.goto(bundle.entryUrl, {waitUntil: 'domcontentloaded'});
                    } catch {
                        // Replay continues from the current page when entry navigation fails.
                    }
                }
            } finally {
                releaseStartupExecution();
            }

            enterWorkspaceState(workspace, 'playing', action.type);
            beginReplay(services.recordingState, initialTabName);
            const emitPlayEvent = (type: string, payloadData: Record<string, unknown>) => {
                services.emit?.({
                    v: 1,
                    id: crypto.randomUUID(),
                    type,
                    workspaceName: replayWorkspaceName,
                    payload: payloadData,
                    at: Date.now(),
                    traceId: action.traceId,
                });
            };

            const publishReplayEvent = (event: ReplayEvent) => {
                if (event.type === 'step.started') {
                    emitPlayEvent(ACTION_TYPES.PLAY_STEP_STARTED, {
                        workspaceName: replayWorkspaceName,
                        tabName: initialTabName,
                        ...event,
                    });
                    return;
                }
                if (event.type === 'step.finished') {
                    emitPlayEvent(ACTION_TYPES.PLAY_STEP_FINISHED, {
                        workspaceName: replayWorkspaceName,
                        tabName: initialTabName,
                        ...event,
                    });
                    return;
                }
                emitPlayEvent(ACTION_TYPES.PLAY_PROGRESS, {
                    workspaceName: replayWorkspaceName,
                    tabName: initialTabName,
                    completed: event.completed,
                    total: event.total,
                });
            };

            const replayOwner = Symbol(`play:${replayWorkspaceName}:${initialTabName}`);
            const replayTask = (async () => {
                try {
                    const replayed = await replayRecording({
                        workspaceName: replayWorkspaceName,
                        initialTabName,
                        steps: bundle.steps,
                        enrichments: bundle.enrichments,
                        stepResolves: bundle.stepResolves,
                        recordingTopology: bundle.topology,
                        stopOnError,
                        replayOptions: services.replayOptions,
                        workspace,
                        runtime: services.runtime,
                        pageRegistry: services.pageRegistry,
                        deps: services.runStepsDeps,
                        isCanceled: () => services.recordingState.replayCancel.has(initialTabName),
                        onEvent: publishReplayEvent,
                    });
                    if (replayed.error?.code === 'ERR_CANCELED') {
                        logWarning(services.log, '[RPA:play]', 'replay canceled', {
                            workspaceName: replayWorkspaceName,
                            tabName: initialTabName,
                            reason: replayed.error.message || 'canceled',
                        });
                        emitPlayEvent(ACTION_TYPES.PLAY_CANCELED, {
                            workspaceName: replayWorkspaceName,
                            tabName: initialTabName,
                            source: sourceRecordingName || 'unsaved',
                            results: replayed.results,
                        });
                        return;
                    }
                    if (!replayed.ok && stopOnError) {
                        const firstFailed = replayed.results.find((item) => !item.ok);
                        const failedStep = bundle.steps.find((step) => step.id === firstFailed?.stepId);
                        const failureDetails = isRecord(firstFailed?.error?.details)
                            ? firstFailed.error.details
                            : {};
                        logError(services.log, '[RPA:play]', 'replay failed', {
                            workspaceName: replayWorkspaceName,
                            tabName: initialTabName,
                            stepId: firstFailed?.stepId,
                            stepName: failedStep?.name,
                            confidence: failureDetails.confidence,
                            chosenPath: failureDetails.chosenPath,
                            failedPath: failureDetails.failedPath,
                            failedReason: failureDetails.failedReason,
                            finalSelector: failureDetails.finalSelector,
                            snapshotRequired: failureDetails.snapshotRequired,
                            snapshotRefreshed: failureDetails.snapshotRefreshed,
                            snapshotRefreshReason: failureDetails.snapshotRefreshReason,
                            snapshotId: failureDetails.snapshotId,
                            snapshotUrl: failureDetails.snapshotUrl,
                            attempts: failureDetails.attempts,
                            warnings: failureDetails.warnings,
                            message: firstFailed?.error?.message || replayed.error?.message || 'replay failed',
                            error: firstFailed?.error || replayed.error,
                        });
                        emitPlayEvent(ACTION_TYPES.PLAY_FAILED, {
                            workspaceName: replayWorkspaceName,
                            tabName: initialTabName,
                            source: sourceRecordingName || 'unsaved',
                            code: ERROR_CODES.ERR_ASSERTION_FAILED,
                            message: firstFailed?.error?.message || replayed.error?.message || 'replay failed',
                            details: {results: replayed.results, failed: firstFailed?.error || replayed.error},
                        });
                        return;
                    }
                    emitPlayEvent(ACTION_TYPES.PLAY_COMPLETED, {
                        workspaceName: replayWorkspaceName,
                        tabName: initialTabName,
                        source: sourceRecordingName || 'unsaved',
                        results: replayed.results,
                    });
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    logError(services.log, '[RPA:play]', 'replay crashed', {
                        workspaceName: replayWorkspaceName,
                        tabName: initialTabName,
                        message,
                    });
                    emitPlayEvent(ACTION_TYPES.PLAY_FAILED, {
                        workspaceName: replayWorkspaceName,
                        tabName: initialTabName,
                        source: sourceRecordingName || 'unsaved',
                        code: ERROR_CODES.ERR_BAD_ARGS,
                        message,
                    });
                } finally {
                    endReplay(services.recordingState, initialTabName);
                    if (activeReplay?.owner === replayOwner) {
                        activeReplay = null;
                    }
                    if (getWorkspaceState(workspace) === 'playing') {
                        leaveWorkspaceState(workspace, 'playing', action.type);
                    }
                }
            })();
            activeReplay = {tabName: initialTabName, completion: replayTask, owner: replayOwner};
            void replayTask;

            const startedPayload = {
                started: true,
                workspaceName: replayWorkspaceName,
                tabName: initialTabName,
                stepCount: bundle.steps.length,
                stopOnError,
                source: sourceRecordingName || 'unsaved',
            };
            return {
                reply: replyAction(action, startedPayload),
                events: [{
                    v: 1,
                    id: crypto.randomUUID(),
                    type: ACTION_TYPES.PLAY_STARTED,
                    workspaceName: replayWorkspaceName,
                    payload: startedPayload,
                    at: Date.now(),
                    traceId: action.traceId,
                }],
            };
        },
    });
};
