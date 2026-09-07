import {runSteps} from './run_steps';
import {haltedCheckpoint, type TaskRunState} from './run_state';
import type {Checkpoint, RunStepsDeps} from '../runtime/contracts';

export type LaunchTaskRunOptions = Readonly<{
    state: TaskRunState;
    deps: RunStepsDeps;
    stopping: () => boolean;
    observeCheckpoint: (checkpoint: Checkpoint) => Promise<void>;
    persistFailedCheckpoint: (checkpoint: Checkpoint) => Promise<void>;
}>;

const failedCheckpoint = (state: TaskRunState): Checkpoint => ({
    runId: state.runId,
    workspaceName: state.workspaceName,
    status: 'failed',
    cursor: state.queue.cursor,
    updatedAt: Date.now(),
});

export const launchTaskRun = (options: LaunchTaskRunOptions): void => {
    const {state} = options;
    void runSteps({
        runId: state.runId,
        workspaceName: state.workspaceName,
        stepsQueue: state.queue,
        resultPipe: state.pipe,
        signalChannel: state.signals,
        stepResolves: state.stepResolves,
        checkpoints: state.checkpoints,
        checkpointStepResolves: state.checkpointStepResolves,
        checkpointBodies: state.checkpointBodies,
        stopOnError: true,
        onCheckpoint: options.observeCheckpoint,
    }, options.deps)
        .then((checkpoint) => {
            if (options.stopping()) {return;}
            state.checkpoint = checkpoint;
            state.status = checkpoint.status;
        })
        .catch(async () => {
            if (options.stopping()) {
                const halted = haltedCheckpoint(state);
                state.status = 'halted';
                state.checkpoint = halted;
                return;
            }
            const failed = failedCheckpoint(state);
            state.status = 'failed';
            state.checkpoint = failed;
            await options.persistFailedCheckpoint(failed);
        })
        .finally(() => {state.settleExecution();});
};
