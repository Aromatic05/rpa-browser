import type {DslProgram} from '@rpa/script/syntax';
import {
    executeDslCheckpointSource,
    runDsl,
    runDslSource,
    type RunDslContext,
    type RunDslResult,
    type RunDslSourceResult,
} from '@rpa/executor/language';
import type {RunStepsDeps} from '../runtime/contracts';
import {createRunnerDslStepExecutionPort} from './task_runner';

export type RunnerDslContext = Omit<RunDslContext, 'stepExecutionPort'> & {
    workspaceName: string;
    deps: RunStepsDeps;
};

const bindRunnerPort = (ctx: RunnerDslContext): RunDslContext => {
    const {workspaceName, deps, ...dsl} = ctx;
    return {
        ...dsl,
        checkpointSourceExecutor: dsl.checkpointSourceExecutor ?? executeDslCheckpointSource,
        stepExecutionPort: createRunnerDslStepExecutionPort({workspaceName, deps}),
    };
};

export const runDslWithRunner = async (
    program: DslProgram,
    ctx: RunnerDslContext,
): Promise<RunDslResult> => await runDsl(program, bindRunnerPort(ctx));

export const runDslSourceWithRunner = async (
    source: string,
    ctx: RunnerDslContext,
): Promise<RunDslSourceResult> => await runDslSource(source, bindRunnerPort(ctx));
