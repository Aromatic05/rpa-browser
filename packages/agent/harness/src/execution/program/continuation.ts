import {mergeAgentTraceSnapshots} from '../../agent/trace/merge';
import type {AgentRunContinuation, AgentRunRequest, AgentRunResult} from '../runtime/types';
import type {ProgramExecutionToolController} from './tool';

const retainedProgramContinuation = (
    execution: ProgramExecutionToolController,
    request: AgentRunRequest,
): AgentRunContinuation => ({
    // Export lazily at Session settle time so the image always describes the
    // current pause. Session owns the durable-storage failure boundary;
    // swallowing exporter errors here would create a healthy live pause with no
    // restart image and no diagnostic.
    exportImage: () => execution.exportContinuationImage(),
    resume: async () => {
        const outcome = await execution.continuePaused();
        const base: AgentRunResult = {
            provider: request.provider,
            model: request.model,
            text: '',
            trace: mergeAgentTraceSnapshots([]),
            executionMode: 'program',
            programs: execution.readAttempts(),
        };
        if (outcome.status === 'completed') {
            return {...base, text: JSON.stringify(outcome.output)};
        }
        if (outcome.status === 'failed') {
            return {...base, text: outcome.failure.message};
        }
        if (outcome.status === 'aborted') {
            return {...base, text: 'program execution was aborted'};
        }
        if (outcome.status === 'conflict') {
            throw Object.assign(
                new Error('retained program continuation conflicted with the pinned world'),
                {code: 'ERR_AGENT_PROGRAM_CONFLICT'},
            );
        }
        return withProgramContinuation(base, execution, request);
    },
});

export const withProgramContinuation = <T extends AgentRunResult>(
    base: T,
    execution: ProgramExecutionToolController,
    request: AgentRunRequest,
): T => {
    const pause = execution.readPause();
    if (!pause || pause.reason === 'failure') {return base;}
    return {...base, continuation: retainedProgramContinuation(execution, request)};
};
