export {createRecordControl} from '../control';
export type {RecordControl, RecordControlServices} from '../control';
export {
    attachTabToRecordingManifest,
    cleanupRecording,
    createRecordingState,
    ensureRecorder,
    getRecordingBundle,
    getWorkspaceUnsavedRecordingBundle,
    isWorkspaceRecordingEnabled,
    resetWorkspaceUnsavedRecording,
    setRecordedStepEnricherForTest,
} from '../recording';
export type {
    RecordingManifest,
    RecordingState,
    RecordingTabManifest,
} from '../recording';
export {replayRecording} from '../replay/runtime';
export type {ReplayOptions} from '../replay/runtime';
export {recordTabActivated, recordTabClosed, recordTabCreated} from '../tab_lifecycle_recorder';
