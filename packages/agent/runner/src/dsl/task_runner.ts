import crypto from 'node:crypto';
import {
    closeStepsQueue,
    createResultPipe,
    createSignalChannel,
    createStepsQueue,
    enqueueSteps,
    readResultPipe,
    sendSignal,
    waitForResultPipe,
} from '../runtime/channels';
import {runSteps} from '../task/run_steps';
import type {
    Checkpoint,
    RunStepsDeps,
    StepResult,
} from '../runtime/contracts';
import type {StepResolve, StepResult as ExecutorStepResult, StepUnion} from '@rpa/script/steps';
import type {StepExecutionPort} from '@rpa/executor/language';

const DEFAULT_POLL_LIMIT = 100;

export type DslTaskRunner = {
    start(context?: {entityRuleProfiles?: readonly string[]}): Promise<{runId: string}>;
    runStep(step: StepUnion): Promise<StepResult>;
    suspend(): Promise<void>;
    cancel(): Promise<void>;
    close(): Promise<void>;
};

export type CreateDslTaskRunnerOptions = {
    workspaceName: string;
    deps: RunStepsDeps;
    stopOnError?: boolean;
    stepResolves?: Record<string, StepResolve>;
};

export const createDslTaskRunner = (options: CreateDslTaskRunnerOptions): DslTaskRunner => {
    const runId = `dsl:${crypto.randomUUID()}`;
    const queue = createStepsQueue();
    const pipe = createResultPipe();
    const signals = createSignalChannel();

    let readCursor = 0;
    let started = false;
    let closing: Promise<void> | null = null;
    let latestCheckpoint: Checkpoint = {
        runId,
        workspaceName: options.workspaceName,
        status: 'running',
        cursor: 0,
        updatedAt: Date.now(),
    };

    let runPromise: Promise<Checkpoint> | null = null;

    const start = async (context: {entityRuleProfiles?: readonly string[]} = {}): Promise<{runId: string}> => {
        if (started) {return {runId};}
        started = true;
        runPromise = runSteps(
            {
                runId,
                workspaceName: options.workspaceName,
                stepsQueue: queue,
                resultPipe: pipe,
                signalChannel: signals,
                stepResolves: options.stepResolves,
                entityRuleProfiles: context.entityRuleProfiles,
                stopOnError: options.stopOnError ?? true,
                onCheckpoint: async (checkpoint) => {latestCheckpoint = checkpoint;},
            },
            options.deps,
        );
        return {runId};
    };

    const runStep = async (step: StepUnion): Promise<StepResult> => {
        if (!started) {
            await start();
        }

        enqueueSteps(queue, [step]);
        return await waitForStepResult(step.id);
    };

    const close = async (): Promise<void> => {
        if (!closing) {
            closing = (async () => {
                sendSignal(signals, 'continue');
                closeStepsQueue(queue);
                await runPromise!;
            })();
        }
        await closing;
    };

    const suspend = async (): Promise<void> => { sendSignal(signals, 'suspend'); };

    const cancel = async (): Promise<void> => {
        if (!closing) {
            closing = (async () => {
                sendSignal(signals, 'halt');
                closeStepsQueue(queue);
                await runPromise!;
            })();
        }
        await closing;
    };

    const waitForStepResult = async (stepId: string): Promise<StepResult> => {
        while (true) {
            const { items, nextCursor } = readResultPipe(pipe, readCursor, DEFAULT_POLL_LIMIT);
            readCursor = nextCursor;

            const found = items.find((item) => item.stepId === stepId);
            if (found) {
                return found;
            }

            if (isTerminal(latestCheckpoint.status)) {
                return {
                    runId,
                    cursor: latestCheckpoint.cursor,
                    stepId,
                    ok: false,
                    error: {
                        code: latestCheckpoint.status === 'failed' ? 'ERR_DSL_TASK_FAILED' : 'ERR_DSL_STEP_MISSING_RESULT',
                        message:
                            latestCheckpoint.status === 'failed'
                                ? `task run failed before step result was observed: ${stepId}`
                                : `runner returned no result for step: ${stepId}`,
                    },
                    ts: Date.now(),
                };
            }

            if (pipe.closed) {
                latestCheckpoint = await runPromise!;
                continue;
            }

            await waitForResultPipe(pipe);
        }
    };

    return {
        start,
        runStep,
        suspend,
        cancel,
        close,
    };
};

export const createRunnerDslStepExecutionPort = (
    options: CreateDslTaskRunnerOptions,
): StepExecutionPort => {
    const runner = createDslTaskRunner(options);
    return {
        start: async ({entityRuleProfiles}) => {await runner.start({entityRuleProfiles});},
        execute: async (step): Promise<ExecutorStepResult> => {
            const result = await runner.runStep(step);
            return {stepId: result.stepId, ok: result.ok, data: result.data, error: result.error};
        },
        close: async () => {await runner.close();},
    };
};

const isTerminal = (status: Checkpoint['status']): boolean =>
    status === 'completed' || status === 'failed' || status === 'halted';
