import path from 'node:path';
import {createTaskCheckpointStore, type TaskCheckpointStore, type TaskRunCheckpoint} from './checkpoint_store';
import type {Checkpoint} from '../runtime/contracts';

export type RunCheckpointPersistence = Readonly<{
    ensureLoaded: () => Promise<void>;
    has: (runId: string) => boolean;
    get: (runId: string) => TaskRunCheckpoint | null;
    persist: (checkpoint: Checkpoint) => Promise<void>;
    stop: () => void;
}>;

export type CreateRunCheckpointPersistenceOptions = Readonly<{
    enabled: boolean;
    filePath: string;
    flushIntervalMs: number;
    store?: TaskCheckpointStore;
}>;

const toTaskRunCheckpoint = (checkpoint: Checkpoint): TaskRunCheckpoint => ({
    runId: checkpoint.runId,
    workspaceName: checkpoint.workspaceName,
    status: checkpoint.status,
    cursor: checkpoint.cursor,
    nextSeq: checkpoint.cursor,
    lastAckSeq: Math.max(-1, checkpoint.cursor - 1),
    updatedAt: Date.now(),
});

export const createRunCheckpointPersistence = (
    options: CreateRunCheckpointPersistenceOptions,
): RunCheckpointPersistence => {
    const store = options.store ?? createTaskCheckpointStore(
        path.resolve(process.cwd(), options.filePath),
        {flushIntervalMs: options.flushIntervalMs},
    );
    let loaded = false;

    const ensureLoaded = async (): Promise<void> => {
        if (loaded || !options.enabled) {return;}
        await store.load();
        loaded = true;
    };

    const persist = async (checkpoint: Checkpoint): Promise<void> => {
        if (!options.enabled) {return;}
        const stored = toTaskRunCheckpoint(checkpoint);
        const previous = store.checkpoints.get(stored.runId);
        store.checkpoints.set(stored.runId, stored);
        try {
            await store.flush();
        } catch (error) {
            if (previous) {
                store.checkpoints.set(stored.runId, previous);
            } else {
                store.checkpoints.delete(stored.runId);
            }
            throw error;
        }
    };

    return Object.freeze({
        ensureLoaded,
        has: (runId) => store.checkpoints.has(runId),
        get: (runId) => store.checkpoints.get(runId) ?? null,
        persist,
        stop: () => {store.stop();},
    });
};
