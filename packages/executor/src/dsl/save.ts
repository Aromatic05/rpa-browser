import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import {DslValidationError} from '@rpa/script/syntax';
import type {StepResolve} from '@rpa/script/steps';
import {validateStepResolveFileForSerialization} from '@rpa/script/steps';
import type {Workflow} from '@rpa/workflow/storage';
import type {WorkflowDsl} from '@rpa/workflow/artifact';
import type {CheckpointProvider} from '@rpa/script/checkpoint';
import {createDslResolveResolver, type DslEntityRulesResolver, type DslResolveResolver} from './link';
import {validateDslSource} from './runtime';
import {validateDslCheckpointGraph} from './validate';

export type SaveWorkflowDslInput = Readonly<{
    workflow: Workflow;
    checkpointProvider: CheckpointProvider;
    entityRulesResolver?: DslEntityRulesResolver;
    dslName: string;
    content: string;
    stepResolves?: Record<string, StepResolve>;
    expectedRevision?: string | null;
}>;

export const saveWorkflowDsl = (input: SaveWorkflowDslInput): WorkflowDsl => {
    const stepResolves = input.stepResolves === undefined
        ? existingDslResolves(input.workflow, input.dslName)
        : validateStepResolves(input.stepResolves);
    const resolveResolver = createDslResolveResolver(
        input.workflow,
        new Map([[input.dslName, stepResolves]]),
    );
    validateSourceForSave(
        input.content,
        input.checkpointProvider,
        input.entityRulesResolver,
        resolveResolver,
    );
    const saved = input.workflow.save(
        {kind: 'dsl', name: input.dslName, content: input.content, stepResolves},
        {expectedRevision: input.expectedRevision},
    );
    if (saved.kind !== 'dsl') {
        throw new ActionError(ERROR_CODES.ERR_INTERNAL, 'unexpected DSL artifact kind after save');
    }
    return saved;
};

const validateSourceForSave = (
    source: string,
    checkpointProvider: CheckpointProvider,
    entityRulesResolver: DslEntityRulesResolver | undefined,
    resolveResolver: DslResolveResolver,
): void => {
    const validation = validateDslSource(source, entityRulesResolver, resolveResolver);
    if (validation.diagnostics.length > 0) {throw new DslValidationError(validation.diagnostics);}
    const checkpointDiagnostics = validateDslCheckpointGraph(source, checkpointProvider, {
        validateBody: ({checkpoint, source: bodySource, stepResolves}) => validateDslSource(
            bodySource,
            entityRulesResolver,
            withCheckpointResolveBundle(resolveResolver, checkpoint.id, stepResolves),
        ).diagnostics,
    });
    if (checkpointDiagnostics.length > 0) {throw new DslValidationError(checkpointDiagnostics);}
};

const withCheckpointResolveBundle = (
    base: DslResolveResolver,
    checkpointId: string,
    stepResolves: Record<string, StepResolve>,
): DslResolveResolver => ({
    resolveBundle: (name) => name === checkpointId
        ? {resolves: stepResolves, diagnostics: []}
        : base.resolveBundle(name),
});

const existingDslResolves = (workflow: Workflow, dslName: string): Record<string, StepResolve> => {
    const existing = workflow.get(dslName, {kind: 'dsl'});
    return existing?.kind === 'dsl' ? structuredClone(existing.stepResolves) : {};
};

const validateStepResolves = (value: unknown): Record<string, StepResolve> => {
    try {
        const resolves = structuredClone(value) as Record<string, StepResolve>;
        validateStepResolveFileForSerialization({version: 1, resolves});
        return resolves;
    } catch (error) {
        throw new ActionError(
            ERROR_CODES.ERR_WORKFLOW_BAD_ARGS,
            `invalid DSL resolve sidecar: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
};
