export {
    setRecorderRuntimeEnabled,
} from '../recording/capture/recorder';
export type {
    RecorderEvent,
} from '../recording/capture/recorder';
export {
    buildRecordedCheckpoint,
    checkpointEntityRuleOptions,
} from '../recording/checkpoint_recording';
export {
    createRecordControl,
} from '../recording/control';
export type {RecordControl, RecordControlServices} from '../recording/control';
export {
    enrichRecordedStepWithSnapshot,
} from '../recording/enhancement/build';
export {
    normalizeSelectOption,
} from '../recording/normalizer/select_option';
export type {
    NormalizeContext,
} from '../recording/normalizer/types';
export {
    createRecordingSnapshotPort,
    resolveRecordSnapshotForEvent,
} from '../recording/pipeline/snapshot';
export type {
    RecordingSnapshotPort,
} from '../recording/pipeline/snapshot';
export {
    readControlOptionByNodeId,
    readSelectedValuesFromControl,
    resolveRecordNodeBinding,
    resolveRecordTargetBinding,
} from '../recording/pipeline/target_binding';
export {
    attachTabToRecordingManifest,
    cleanupRecording,
    clearCheckpointRecording,
    createRecordingState,
    ensureRecorder,
    finishCheckpointRecording,
    getCheckpointRecordingSession,
    getRecordingBundle,
    getWorkspaceUnsavedRecordingBundle,
    isWorkspaceRecordingEnabled,
    resetWorkspaceUnsavedRecording,
    setRecordedStepEnricherForTest,
    startCheckpointRecording,
} from '../recording/recording';
export type {
    RecordingManifest,
    RecordingState,
    RecordingTabManifest,
} from '../recording/recording';
export {
    replayRecording,
} from '../recording/replay/runtime';
export type {ReplayOptions} from '../recording/replay/runtime';
export {
    createRecorderEventSinkHandler,
    installRecorderEventSink,
} from '../recording/sink';
export type {
    RecordedStepEnhancement,
} from '../recording/types';
export {recordTabActivated, recordTabClosed, recordTabCreated} from '../recording/tab_lifecycle_recorder';
