export {setRecorderRuntimeEnabled} from '../capture/recorder';
export type {LocatorCandidate, LocatorCandidateKind, ScopeHint} from '../capture/contracts';
export type {RecorderEvent} from '../capture/recorder';
export {enrichRecordedStepWithSnapshot} from '../enhancement/build';
export {normalizeSelectOption} from '../normalizer/select_option';
export type {NormalizeContext} from '../normalizer/types';
export {
    createRecordingSnapshotPort,
    resolveRecordSnapshotForEvent,
} from '../pipeline/snapshot';
export type {RecordingSnapshotPort} from '../pipeline/snapshot';
export {
    readControlOptionByNodeId,
    readSelectedValuesFromControl,
    resolveRecordNodeBinding,
    resolveRecordTargetBinding,
} from '../pipeline/target_binding';
export {
    createRecorderEventSinkHandler,
    installRecorderEventSink,
} from '../sink';
export type {RecordedStepEnhancement} from '../types';
