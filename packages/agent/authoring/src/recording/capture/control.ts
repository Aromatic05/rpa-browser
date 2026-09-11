import {ActionError, ERROR_CODES, replyAction} from '@rpa/shared/action';
import {getLogger} from '@rpa/shared/logging';
import type {StepUnion} from '@rpa/script/steps';
import type {ExecutorActionInput, ExecutorActionResult, ExecutorPageRegistryPort} from '@rpa/executor/context';
import type {ExecutionBindings} from '@rpa/executor/execution';
import {
    isWorkspaceRecordingEnabled,
    trackWorkspaceRecordingEvent,
    type RecordingState,
} from '../recording';
import {ingestRecordPayload} from '../pipeline/input';
import type {RecorderEvent} from './recorder';

export type RecordingCaptureControlServices = Readonly<{
    recordingState: RecordingState;
    navDedupeWindowMs: number;
    runtime: ExecutionBindings;
    pageRegistry: ExecutorPageRegistryPort;
}>;

export type RecordingCaptureControl = Readonly<{
    handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult | null>;
}>;

export const createRecordingCaptureControl = (
    services: RecordingCaptureControlServices,
): RecordingCaptureControl => Object.freeze({
    handle: async (input) => {
        const {action, workspace} = input;
        if (action.type !== 'record.event') {return null;}

        return await trackWorkspaceRecordingEvent(services.recordingState, workspace.name, async () => {
            const recordLog = getLogger('record');
            const activeTab = workspace.tabs.getActiveTab();
            const fallbackTabName = activeTab?.runtimeTabId || '';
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
            const tabName = targetTab?.runtimeTabId || fallbackTabName;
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
                        details: error && typeof error === 'object' && 'details' in error
                            ? (error as {details?: unknown}).details
                            : undefined,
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
            return {reply: replyAction(action, {accepted: result.accepted, mode: result.mode}), events: []};
        });
    },
});
