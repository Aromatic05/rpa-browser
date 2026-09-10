export {createRecordControl} from '../recording/control';
export type {RecordControl, RecordControlServices} from '../recording/control';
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
} from '../recording/recording';
export type {
    RecordingManifest,
    RecordingState,
    RecordingTabManifest,
} from '../recording/recording';
export {replayRecording} from '../recording/replay/runtime';
export type {ReplayOptions, ReplayTopology} from '../recording/replay/runtime';
export {recordTabActivated, recordTabClosed, recordTabCreated} from '../recording/tab_lifecycle_recorder';
