import {createDslDebugController} from '@rpa/executor/debug';
import type {
    DslEffectDescriptor,
    DslFailureDescriptor,
    PausedDslExecution,
} from '@rpa/executor/debug';
import type {
    RecoveryFailureContext,
    RecoveryWorldProbe,
    RunCheckpointRecoveryOutcome,
} from '@rpa/executor/checkpoint';
import {
    entityExistsInPageSessionEntities,
    textVisibleInPageSession,
} from '@rpa/runner/recovery';
import {UNKNOWN_EFFECT_SEMANTICS} from '@rpa/script/effects';
import {normalizeStepEntityRulesControl} from '@rpa/script/entity';
import type {StepUnion} from '@rpa/script/steps';
import type {WorldView} from '../../worldview/contracts';
import type {DebugEffectRecord} from '../effects/contracts';
import {aggregateEffectRisk, classifyFailure, executedEffectsSince} from './semantics';

export const describeRecoveryEffect = (step: StepUnion): DslEffectDescriptor => Object.freeze({
    stepId: step.id,
    stepName: step.name,
    args: structuredClone(step.args),
    semantics: UNKNOWN_EFFECT_SEMANTICS,
});

export const recoveryFailureCode = (failure: DslFailureDescriptor): string =>
    failure.kind === 'invariant' ? 'invariant' : failure.code;

export const buildRecoveryFailureContext = (input: Readonly<{
    pause: Extract<PausedDslExecution, {reason: 'failure'}>;
    workspaceName: string;
    currentUrl: string;
}>): RecoveryFailureContext => {
    const failure = input.pause.failure;
    const stepFailure = failure.kind === 'step' ? failure : undefined;
    return {
        runId: input.pause.continuationId,
        workspaceName: input.workspaceName,
        stepId: stepFailure?.stepId ?? input.pause.location.path,
        stepName: stepFailure?.stepName ?? 'invariant',
        args: stepFailure?.args,
        error: {
            code: failure.code,
            message: failure.message,
            ...(failure.details === undefined ? {} : {details: structuredClone(failure.details)}),
        },
        currentUrl: input.currentUrl,
    };
};

export const createRecoveryWorldProbe = (view: WorldView): RecoveryWorldProbe => ({
    currentUrl: async () => view.pageUrl,
    textVisible: async (needle: string) => await textVisibleInPageSession(view.entry, needle),
    entityExists: async (args, entityRules) => {
        try {
            const control = normalizeStepEntityRulesControl(entityRules);
            if (control.selection === 'explicit' && control.profiles) {
                const available = new Set(Object.keys(view.entry.semanticBindingsByProfile));
                if (!control.profiles.every((profile) => available.has(profile))) {
                    return false;
                }
                const selectedBindings = Object.fromEntries(
                    control.profiles.map((profile) => [
                        profile,
                        view.entry.semanticBindingsByProfile[profile],
                    ]),
                );
                return await entityExistsInPageSessionEntities(
                    Object.freeze({
                        ...view.entry,
                        semanticBindingsByProfile: Object.freeze(selectedBindings),
                    }),
                    args,
                );
            }
            return await entityExistsInPageSessionEntities(view.entry, args);
        } catch {
            return false;
        }
    },
});

export const canRetryOriginalSafely = (
    failure: DslFailureDescriptor,
    journal: readonly DebugEffectRecord[],
    anchorEffectSequence: number | undefined,
): boolean => {
    if (classifyFailure(failure) !== 'read') {return false;}
    const risk = aggregateEffectRisk(anchorEffectSequence !== undefined
        ? executedEffectsSince(journal, anchorEffectSequence)
        : []);
    return risk === 'none' || risk === 'reversible';
};

export const driveCheckpointRecovery = async (
    recoveryCompletion: Promise<RunCheckpointRecoveryOutcome>,
    recoveryController: ReturnType<typeof createDslDebugController>,
): Promise<
    | {kind: 'done'; outcome: RunCheckpointRecoveryOutcome}
    | {kind: 'barrier'; pause: Extract<PausedDslExecution, {reason: 'barrier'}>}
> => await Promise.race([
    recoveryCompletion.then((outcome) => ({kind: 'done' as const, outcome})),
    recoveryController.waitForPause().then((pause) => ({
        kind: 'barrier' as const,
        pause: pause as Extract<PausedDslExecution, {reason: 'barrier'}>,
    })),
]);
