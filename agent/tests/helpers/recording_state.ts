import {createRecordingState, type RecordingState} from '@rpa/executor/recording';
import type {RecordingSnapshotPort} from '@rpa/executor/recording';

export const unavailableRecordingSnapshotPort = (): RecordingSnapshotPort => ({
    markDirty: () => undefined,
    ensureFresh: async () => {
        throw new Error('recording snapshot access is not configured for this test');
    },
});

export const createTestRecordingState = (): RecordingState => createRecordingState({
    snapshotPort: unavailableRecordingSnapshotPort(),
});
