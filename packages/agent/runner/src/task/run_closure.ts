import {validateCheckpointFileForSerialization} from '@rpa/script/checkpoint';
import {
    isAutomaticRecoveryCheckpoint,
    type Checkpoint as RunnerCheckpoint,
    type CheckpointProvider,
} from '@rpa/script/checkpoint';
import type {StepResolve} from '@rpa/script/steps';
import {
    materializeReferencedCheckpointRuntimeSnapshot,
    type CheckpointRuntimeSnapshot,
} from '@rpa/executor/language';
import type {Workflow} from '@rpa/workflow/storage';
import {requireRunStepsWorkspace} from '../runtime/workspace';
import type {RunStepsDeps, RunStepsRequest} from '../runtime/contracts';

export type RunExecutionClosure = CheckpointRuntimeSnapshot & Readonly<{
    checkpoints: RunnerCheckpoint[];
}>;

const isWorkflow = (value: unknown): value is Workflow =>
    Boolean(value && typeof value === 'object' && 'list' in value && 'get' in value);

export const resolveRunExecutionClosure = (
    request: RunStepsRequest,
    deps: RunStepsDeps,
): RunExecutionClosure => {
    if (request.checkpoints !== undefined) {
        validateCheckpointFileForSerialization({version: 1, checkpoints: request.checkpoints});
    }
    const workspace = requireRunStepsWorkspace(deps, request.workspaceName);
    const checkpointProviderHost = workspace as unknown as {
        checkpoint?: {getProvider: (workflow: Workflow) => CheckpointProvider};
        workflow?: Workflow;
    };
    const sourceProvider = request.checkpoints === undefined
        && checkpointProviderHost.checkpoint
        && checkpointProviderHost.workflow
        ? checkpointProviderHost.checkpoint.getProvider(checkpointProviderHost.workflow)
        : undefined;
    const allCheckpoints = request.checkpoints ?? sourceProvider?.listCheckpoints?.() ?? [];
    const checkpointStepResolves = request.checkpoints === undefined
        ? Object.fromEntries(allCheckpoints.map((checkpoint) => [
            checkpoint.id,
            sourceProvider?.getCheckpointResolves?.(checkpoint.id) ?? {},
        ]))
        : request.checkpointStepResolves ?? {};
    const checkpointBodies = request.checkpoints === undefined
        ? Object.fromEntries(allCheckpoints.flatMap((checkpoint) => {
            const body = sourceProvider?.getCheckpointBody?.(checkpoint.id);
            return body ? [[checkpoint.id, body.source] as const] : [];
        }))
        : request.checkpointBodies ?? {};
    const recoverySources = allCheckpoints
        .filter(isAutomaticRecoveryCheckpoint)
        .flatMap((checkpoint) => checkpointBodies[checkpoint.id] === undefined
            ? []
            : [checkpointBodies[checkpoint.id]]);
    const queuedProcedureSources = request.stepsQueue.items
        .slice(request.stepsQueue.cursor)
        .flatMap((step) => {
            if (step.name !== 'browser.checkpoint') {return [];}
            const checkpointId = (step.args as {checkpointId?: unknown}).checkpointId;
            return typeof checkpointId === 'string' && checkpointBodies[checkpointId] !== undefined
                ? [checkpointBodies[checkpointId]]
                : [];
        });
    const queuedEntityRuleProfiles = request.stepsQueue.items
        .slice(request.stepsQueue.cursor)
        .flatMap((step) => step.entityRules?.selection === 'explicit'
            ? step.entityRules.profiles ?? []
            : []);
    const snapshot = materializeReferencedCheckpointRuntimeSnapshot({
        sources: [...recoverySources, ...queuedProcedureSources],
        checkpointProvider: sourceProvider ?? {
            getCheckpoint: (id) => allCheckpoints.find((checkpoint) => checkpoint.id === id) ?? null,
            getCheckpointResolves: (id) => checkpointStepResolves[id] ?? null,
            getCheckpointBody: (id) => checkpointBodies[id] === undefined
                ? null
                : {
                    source: checkpointBodies[id],
                    stepResolves: checkpointStepResolves[id] ?? {},
                },
        },
        checkpoints: allCheckpoints,
        checkpointStepResolves,
        checkpointBodies,
        workflow: isWorkflow(workspace.workflow) ? workspace.workflow : undefined,
        entityRulesProvider: deps.entityRulesProvider?.(),
        entityRuleProfiles: [...(request.entityRuleProfiles ?? []), ...queuedEntityRuleProfiles],
    });
    return Object.freeze({
        ...snapshot,
        checkpoints: snapshot.provider.listCheckpoints!().filter(isAutomaticRecoveryCheckpoint),
    });
};
