import type {ExecutorActionInput} from '../../runtime/context';
import {enterWorkspaceState, leaveWorkspaceState} from '../../runtime/execution/workspace';
import type {Logger} from '@rpa/shared/logging';
import {
    awaitRecordingEnhancements,
    awaitWorkspaceRecordingEvents,
    enableWorkspaceRecording,
    ensureRecorder,
    flushWorkspacePendingRecordEvents,
    stopAcceptingWorkspaceRecordingEvents,
    type RecordingState,
} from '../recording';
import {disableWorkspaceRecording} from '../pipeline/state';
import {setRecorderRuntimeEnabled} from './recorder';

export type RecordingCaptureServices = Readonly<{
    recordingState: RecordingState;
    navDedupeWindowMs: number;
    log: Logger | ((...args: unknown[]) => void);
}>;

export const listExecutableRecordingTabs = (workspace: ExecutorActionInput['workspace']) =>
    workspace.tabs.listTabs().filter((tab) => Boolean(tab.page) && !tab.page?.isClosed());

const logWarning = (log: RecordingCaptureServices['log'], ...args: unknown[]): void => {
    if ('warning' in log && typeof log.warning === 'function') {
        log.warning(...args);
        return;
    }
    log(...args);
};

const setRuntimeForTabs = async (
    tabs: ReturnType<typeof listExecutableRecordingTabs>,
    enabled: boolean,
): Promise<void> => {
    await Promise.allSettled(tabs.map(async (tab) => {
        if (!tab.page || tab.page.isClosed()) {return;}
        await setRecorderRuntimeEnabled(tab.page, enabled);
    }));
};

const quiesceRecordingCapture = async (
    services: RecordingCaptureServices,
    workspace: ExecutorActionInput['workspace'],
    actionType: string,
): Promise<{pageUrl: string}> => {
    const activeTab = workspace.tabs.getActiveTab();
    const tabs = listExecutableRecordingTabs(workspace);
    stopAcceptingWorkspaceRecordingEvents(services.recordingState, workspace.name);
    await setRuntimeForTabs(tabs, false);
    await awaitWorkspaceRecordingEvents(services.recordingState, workspace.name);
    try {
        flushWorkspacePendingRecordEvents(
            services.recordingState,
            workspace.name,
            activeTab?.name || '',
            activeTab?.page || undefined,
        );
    } catch (error) {
        logWarning(services.log, 'record.stop.flush_failed', {
            workspaceName: workspace.name,
            message: error instanceof Error ? error.message : String(error),
        });
    }
    disableWorkspaceRecording(services.recordingState, workspace.name);
    await awaitRecordingEnhancements(services.recordingState, workspace.name);
    leaveWorkspaceState(workspace, 'recording', actionType);
    return {pageUrl: activeTab?.page?.url() || ''};
};

export const startRecordingCapture = async (
    services: RecordingCaptureServices,
    workspace: ExecutorActionInput['workspace'],
    actionType: string,
): Promise<{pageUrl: string}> => {
    const tabs = listExecutableRecordingTabs(workspace);
    enterWorkspaceState(workspace, 'recording', actionType);
    enableWorkspaceRecording(services.recordingState, workspace.name);
    try {
        for (const tab of tabs) {
            if (!tab.page) {continue;}
            await ensureRecorder(
                services.recordingState,
                workspace.name,
                tab.page,
                tab.name,
                services.navDedupeWindowMs,
            );
            await setRecorderRuntimeEnabled(tab.page, true);
        }
    } catch (error) {
        await quiesceRecordingCapture(services, workspace, actionType);
        throw error;
    }
    return {pageUrl: workspace.tabs.getActiveTab()?.page?.url() || ''};
};

export const stopRecordingCapture = async (
    services: RecordingCaptureServices,
    workspace: ExecutorActionInput['workspace'],
    actionType: string,
): Promise<{pageUrl: string}> => await quiesceRecordingCapture(services, workspace, actionType);
