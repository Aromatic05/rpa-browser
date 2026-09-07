import {createRecordingState, type RecordingState} from '@rpa/recording/runtime';
import type {RecordingSnapshotPort} from '@rpa/recording/capture';

export const unavailableRecordingSnapshotPort = (): RecordingSnapshotPort => ({
    markDirty: () => undefined,
    ensureFresh: async () => {
        throw new Error('recording snapshot access is not configured for this test');
    },
});

export const createTestRecordingState = (): RecordingState => createRecordingState({
    snapshotPort: unavailableRecordingSnapshotPort(),
});
