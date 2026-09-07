import type {CheckpointProvider} from '@rpa/script/checkpoint';
import type {Workflow} from '@rpa/workflow/storage';
import { createWorkspaceCheckpointRuntime } from './store';

export const createWorkspaceCheckpointProvider = (workflow: Workflow): CheckpointProvider => {
    const runtime = createWorkspaceCheckpointRuntime(workflow);
    return {
        getCheckpoint: (id) => runtime.get(id)?.checkpoint || null,
        getCheckpointResolves: (id) => runtime.get(id)?.stepResolves || null,
        getCheckpointBody: (id) => {
            const item = runtime.get(id);
            return item?.bodyDsl === undefined ? null : {source: item.bodyDsl, stepResolves: item.stepResolves};
        },
        listCheckpoints: () => runtime.list().map((item) => item.checkpoint),
    };
};
