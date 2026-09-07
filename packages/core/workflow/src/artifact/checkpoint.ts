import type {StepResolve} from '@rpa/script/steps';
import type {
    Checkpoint,
    CheckpointHintFile,
    CheckpointProvider,
} from '@rpa/script/checkpoint';

export type WorkflowCheckpoint = {
    kind: 'checkpoint';
    name: string;
    checkpoint: Checkpoint;
    stepResolves: Record<string, StepResolve>;
    hints: CheckpointHintFile['hints'];
    bodyDsl?: string;
};

export const createWorkflowCheckpointProvider = (
    checkpoints: Map<string, WorkflowCheckpoint>,
): CheckpointProvider => ({
    getCheckpoint: (id: string) => checkpoints.get(id)?.checkpoint ?? null,
    getCheckpointResolves: (id: string) => checkpoints.get(id)?.stepResolves ?? null,
    getCheckpointBody: (id: string) => {
        const item = checkpoints.get(id);
        return item?.bodyDsl === undefined ? null : {source: item.bodyDsl, stepResolves: item.stepResolves};
    },
    listCheckpoints: () => [...checkpoints.values()].map((item) => item.checkpoint),
});
