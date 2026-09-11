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

export type WorkflowCheckpointKind = 'procedure' | 'recovery';

export const checkpointArtifactIdBase = (
    displayTitle: string,
    kind: WorkflowCheckpointKind,
    now: () => number = Date.now,
): string => {
    const ascii = displayTitle
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase();
    const prefix = kind === 'procedure' ? 'procedure' : 'recovery';
    return ascii ? `${prefix}-${ascii}` : `${prefix}-${String(now())}`;
};

export const uniqueCheckpointArtifactId = (
    displayTitle: string,
    kind: WorkflowCheckpointKind,
    existingNames: Iterable<string>,
    now: () => number = Date.now,
): string => {
    const base = checkpointArtifactIdBase(displayTitle, kind, now);
    const existing = new Set(existingNames);
    if (!existing.has(base)) {return base;}
    let suffix = 2;
    while (existing.has(`${base}-${String(suffix)}`)) {suffix += 1;}
    return `${base}-${String(suffix)}`;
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
