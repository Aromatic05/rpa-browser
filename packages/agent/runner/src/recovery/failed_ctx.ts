import type { RunStepsDeps } from '../runtime/contracts';
import {requireRunStepsWorkspace} from '../runtime/workspace';
import type {Checkpoint} from '@rpa/script/checkpoint';
import type { StepResolve, StepResult, StepUnion } from '@rpa/script/steps';
import type { CheckpointRuntimeSnapshot } from '@rpa/executor/language';
export type { CheckpointRuntimeSnapshot } from '@rpa/executor/language';

export type FailedCtx = {
    runId: string;
    workspaceName: string;
    stepIndex: number;
    step: StepUnion;
    rawResult: StepResult;
    stopOnError: boolean;
    checkpointEnabled: boolean;
    checkpointAttempt: number;
    checkpointAttempts?: Readonly<Record<string, number>>;
    checkpointMaxAttempts: number;
    inCheckpointFlow: boolean;
    deps: RunStepsDeps;
    executeStep: (step: StepUnion, stepResolves?: Record<string, StepResolve>) => Promise<StepResult>;
    checkpoints?: Checkpoint[];
    checkpointStepResolves?: Record<string, Record<string, StepResolve>>;
    checkpointBodies?: Record<string, string>;
    checkpointRuntime?: CheckpointRuntimeSnapshot;
    currentUrl?: string;
};

export const getFailedCtx = async (input: {
    runId: string;
    workspaceName: string;
    stepIndex: number;
    step: StepUnion;
    rawResult: StepResult;
    stopOnError: boolean;
    checkpointEnabled: boolean;
    checkpointAttempt: number;
    checkpointAttempts?: Readonly<Record<string, number>>;
    checkpointMaxAttempts: number;
    inCheckpointFlow: boolean;
    deps: RunStepsDeps;
    executeStep: (step: StepUnion, stepResolves?: Record<string, StepResolve>) => Promise<StepResult>;
    checkpoints?: Checkpoint[];
    checkpointStepResolves?: Record<string, Record<string, StepResolve>>;
    checkpointBodies?: Record<string, string>;
    checkpointRuntime?: CheckpointRuntimeSnapshot;
}): Promise<FailedCtx> => {
    let currentUrl: string | undefined;
    try {
        const workspace = requireRunStepsWorkspace(input.deps, input.workspaceName);
        const tabName = workspace.tabs.getActiveTab()?.runtimeTabId;
        if (!tabName) {
            throw new Error(`active tab not found: ${input.workspaceName}`);
        }
        const binding = await input.deps.runtime.awaitExecutableTab({
            workspace,
            pageRegistry: workspace.browserSession.pageRegistry,
            tabName,
            timeoutMs: input.deps.config.waitPolicy.pageReadyTimeoutMs,
        });
        const info = await binding.traceTools['trace.page.getInfo']();
        if (info.ok) {
            currentUrl = info.data?.url;
        }
    } catch {
        // best effort only
    }

    return {
        runId: input.runId,
        workspaceName: input.workspaceName,
        stepIndex: input.stepIndex,
        step: input.step,
        rawResult: input.rawResult,
        stopOnError: input.stopOnError,
        checkpointEnabled: input.checkpointEnabled,
        checkpointAttempt: input.checkpointAttempt,
        checkpointAttempts: input.checkpointAttempts,
        checkpointMaxAttempts: input.checkpointMaxAttempts,
        inCheckpointFlow: input.inCheckpointFlow,
        deps: input.deps,
        executeStep: input.executeStep,
        checkpoints: input.checkpoints,
        checkpointStepResolves: input.checkpointStepResolves,
        checkpointBodies: input.checkpointBodies,
        checkpointRuntime: input.checkpointRuntime,
        currentUrl,
    };
};
