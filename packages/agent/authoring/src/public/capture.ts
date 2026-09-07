export {setRecorderRuntimeEnabled} from '../recording/capture/recorder';
export type {LocatorCandidate, LocatorCandidateKind, ScopeHint} from '../recording/capture/contracts';
export type {RecorderEvent} from '../recording/capture/recorder';
export {enrichRecordedStepWithSnapshot} from '../recording/enhancement/build';
export {normalizeSelectOption} from '../recording/normalizer/select_option';
export type {NormalizeContext} from '../recording/normalizer/types';
export {
    createRecordingSnapshotPort,
    resolveRecordSnapshotForEvent,
} from '../recording/pipeline/snapshot';
export type {RecordingSnapshotPort} from '../recording/pipeline/snapshot';
export {
    readControlOptionByNodeId,
    readSelectedValuesFromControl,
    resolveRecordNodeBinding,
    resolveRecordTargetBinding,
} from '../recording/pipeline/target_binding';
export {
    createRecorderEventSinkHandler,
    installRecorderEventSink,
} from '../recording/sink';
export type {RecordedStepEnhancement} from '../recording/types';
