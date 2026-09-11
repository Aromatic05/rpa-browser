import type {StepEntityRulesControl} from '@rpa/script/entity';
import type {Workflow, WorkflowBatchMutation, WorkflowInventoryItem} from '@rpa/workflow/storage';
import type {WorkflowArtifact, WorkflowArtifactKind} from '@rpa/workflow/artifact';
import {workflowArtifactRevision} from '@rpa/workflow/artifact';
import {rewriteDslAssetReference} from '@rpa/script/syntax';
import type {ResourceKind} from './contracts';

const WORKFLOW_KINDS: readonly WorkflowArtifactKind[] = Object.freeze([
    'recording',
    'checkpoint',
    'dsl',
    'entity_rules',
]);

type ResourceRename = Readonly<{
    kind: ResourceKind;
    from: string;
    to: string;
    displayTitle?: string;
}>;

export type ResourceRefactorResult = Readonly<{
    artifact: WorkflowArtifact;
    referencesChanged: number;
    artifactsChanged: number;
}>;

const workflowKind = (kind: ResourceKind): 'checkpoint' | 'entity_rules' =>
    kind === 'page_knowledge' ? 'entity_rules' : 'checkpoint';

const checkpointKind = (artifact: Extract<WorkflowArtifact, {kind: 'checkpoint'}>): 'procedure' | 'recovery' =>
    artifact.checkpoint.kind === 'recovery' ? 'recovery' : 'procedure';

const collectWorkflow = (workflow: Workflow): Readonly<{
    artifacts: WorkflowArtifact[];
    inventory: WorkflowInventoryItem[];
}> => {
    const artifacts: WorkflowArtifact[] = [];
    const inventory: WorkflowInventoryItem[] = [];
    for (const kind of WORKFLOW_KINDS) {
        for (const item of workflow.list({kind})) {
            const artifact = workflow.get(item.name, {kind});
            if (!artifact) {continue;}
            artifacts.push(artifact);
            inventory.push({kind, name: artifact.name, revision: workflowArtifactRevision(artifact)});
        }
    }
    return {artifacts, inventory};
};

const rewriteEntityRulesControl = (
    control: StepEntityRulesControl | undefined,
    from: string,
    to: string,
): Readonly<{control: StepEntityRulesControl | undefined; replacements: number}> => {
    if (!control?.profiles?.includes(from)) {return {control, replacements: 0};}
    let replacements = 0;
    const profiles = [...new Set(control.profiles.map((profile) => {
        if (profile !== from) {return profile;}
        replacements += 1;
        return to;
    }))];
    return {control: {...control, profiles}, replacements};
};

type StepLike = Readonly<{
    name: string;
    args: unknown;
    entityRules?: StepEntityRulesControl;
    [key: string]: unknown;
}>;

const rewriteStep = (
    step: StepLike,
    rename: ResourceRename,
): Readonly<{step: StepLike; replacements: number}> => {
    let replacements = 0;
    let args = step.args;
    if (rename.kind !== 'page_knowledge' && step.name === 'browser.checkpoint'
        && typeof args === 'object' && args !== null && !Array.isArray(args)) {
        const record = args as Record<string, unknown>;
        if (record.checkpointId === rename.from) {
            args = {...record, checkpointId: rename.to};
            replacements += 1;
        }
    }
    let entityRules = step.entityRules;
    if (rename.kind === 'page_knowledge') {
        const rewritten = rewriteEntityRulesControl(entityRules, rename.from, rename.to);
        entityRules = rewritten.control;
        replacements += rewritten.replacements;
    }
    if (replacements === 0) {return {step, replacements: 0};}
    return {
        step: {
            ...step,
            args,
            ...(entityRules === undefined ? {} : {entityRules}),
        },
        replacements,
    };
};

const rewriteCheckpointAction = (
    action: Record<string, unknown>,
    rename: ResourceRename,
): Readonly<{action: Record<string, unknown>; replacements: number}> => {
    if (action.type === 'act' && typeof action.step === 'object' && action.step !== null && !Array.isArray(action.step)) {
        const rewritten = rewriteStep(action.step as StepLike, rename);
        return rewritten.replacements === 0
            ? {action, replacements: 0}
            : {action: {...action, step: rewritten.step}, replacements: rewritten.replacements};
    }
    if (rename.kind !== 'page_knowledge') {return {action, replacements: 0};}
    const control = action.entityRules as StepEntityRulesControl | undefined;
    const rewritten = rewriteEntityRulesControl(control, rename.from, rename.to);
    return rewritten.replacements === 0
        ? {action, replacements: 0}
        : {action: {...action, entityRules: rewritten.control}, replacements: rewritten.replacements};
};

const rewriteCheckpoint = (
    artifact: Extract<WorkflowArtifact, {kind: 'checkpoint'}>,
    rename: ResourceRename,
): Readonly<{artifact: Extract<WorkflowArtifact, {kind: 'checkpoint'}>; replacements: number}> => {
    let replacements = 0;
    let checkpoint = structuredClone(artifact.checkpoint);
    let bodyDsl = artifact.bodyDsl;
    if (bodyDsl !== undefined) {
        const rewritten = rewriteDslAssetReference(bodyDsl, {
            kind: rename.kind === 'page_knowledge' ? 'entity_rules' : 'checkpoint',
            from: rename.from,
            to: rename.to,
        });
        bodyDsl = rewritten.source;
        replacements += rewritten.replacements;
    }
    if (rename.kind === 'page_knowledge') {
        if (checkpoint.trigger?.entityRules) {
            const rewritten = rewriteEntityRulesControl(checkpoint.trigger.entityRules, rename.from, rename.to);
            checkpoint = {
                ...checkpoint,
                trigger: {...checkpoint.trigger, ...(rewritten.control ? {entityRules: rewritten.control} : {})},
            };
            replacements += rewritten.replacements;
        }
        if (checkpoint.prepare) {
            checkpoint.prepare = checkpoint.prepare.map((action) => {
                const rewritten = rewriteCheckpointAction(action, rename);
                replacements += rewritten.replacements;
                return rewritten.action as typeof action;
            });
        }
    }
    if (checkpoint.content) {
        checkpoint.content = checkpoint.content.map((entry) => {
            const record = entry as unknown as Record<string, unknown>;
            const rewritten = Object.prototype.hasOwnProperty.call(record, 'type')
                ? rewriteCheckpointAction(record, rename)
                : rewriteStep(record as StepLike, rename);
            replacements += rewritten.replacements;
            return ('action' in rewritten ? rewritten.action : rewritten.step) as typeof entry;
        });
    }
    return {
        artifact: {
            ...artifact,
            checkpoint,
            ...(bodyDsl === undefined ? {} : {bodyDsl}),
        },
        replacements,
    };
};

const rewriteArtifactReferences = (
    artifact: WorkflowArtifact,
    rename: ResourceRename,
): Readonly<{artifact: WorkflowArtifact; replacements: number}> => {
    if (artifact.kind === 'dsl') {
        const rewritten = rewriteDslAssetReference(artifact.content, {
            kind: rename.kind === 'page_knowledge' ? 'entity_rules' : 'checkpoint',
            from: rename.from,
            to: rename.to,
        });
        return {
            artifact: rewritten.replacements === 0 ? artifact : {...artifact, content: rewritten.source},
            replacements: rewritten.replacements,
        };
    }
    if (artifact.kind === 'checkpoint') {return rewriteCheckpoint(artifact, rename);}
    if (artifact.kind === 'recording') {
        let replacements = 0;
        const steps = artifact.steps.map((step) => {
            const rewritten = rewriteStep(step, rename);
            replacements += rewritten.replacements;
            return rewritten.step as typeof step;
        });
        return {
            artifact: replacements === 0 ? artifact : {...artifact, steps},
            replacements,
        };
    }
    return {artifact, replacements: 0};
};

/** Rename one Workbench resource and every persisted reference as one CAS
 * transaction. The caller supplies the revision observed by the open document;
 * whole-workflow inventory guards against references added after the scan. */
export const refactorResourceName = (
    workflow: Workflow,
    input: Readonly<{kind: ResourceKind; from: string; to: string; expectedRevision: string; displayTitle?: string}>,
): ResourceRefactorResult => {
    if (!workflow.mutateBatch) {throw new Error('workflow atomic batch mutation is unavailable');}
    const rename: ResourceRename = {
        kind: input.kind,
        from: input.from,
        to: input.to,
        ...(input.displayTitle === undefined ? {} : {displayTitle: input.displayTitle}),
    };
    const targetKind = workflowKind(input.kind);
    const snapshot = collectWorkflow(workflow);
    const source = snapshot.artifacts.find((artifact) => artifact.kind === targetKind && artifact.name === input.from);
    if (!source) {throw new Error(`${input.kind} resource not found: ${input.from}`);}
    if (source.kind === 'checkpoint' && checkpointKind(source) !== input.kind) {
        throw new Error(`resource kind mismatch for ${input.from}`);
    }

    const mutations: WorkflowBatchMutation[] = [];
    const identityChanged = input.from !== input.to;
    let referencesChanged = 0;
    let artifactsChanged = 1;
    let renamed: WorkflowArtifact;

    if (source.kind === 'checkpoint') {
        const rewritten = identityChanged ? rewriteCheckpoint(source, rename) : {artifact: source, replacements: 0};
        referencesChanged += rewritten.replacements;
        renamed = {
            ...rewritten.artifact,
            name: input.to,
            checkpoint: {
                ...rewritten.artifact.checkpoint,
                id: input.to,
                ...(input.displayTitle === undefined ? {} : {name: input.displayTitle}),
            },
        };
    } else if (source.kind === 'entity_rules') {
        renamed = {...source, name: input.to};
    } else {
        throw new Error(`resource kind mismatch for ${input.from}`);
    }
    mutations.push({
        op: 'save',
        value: renamed,
        options: {expectedRevision: identityChanged ? null : input.expectedRevision},
        ...(identityChanged ? {catalogFrom: {kind: targetKind, name: input.from}} : {}),
    });

    for (const artifact of identityChanged ? snapshot.artifacts : []) {
        if (artifact.kind === source.kind && artifact.name === source.name) {continue;}
        const rewritten = rewriteArtifactReferences(artifact, rename);
        if (rewritten.replacements === 0) {continue;}
        referencesChanged += rewritten.replacements;
        artifactsChanged += 1;
        mutations.push({
            op: 'save',
            value: rewritten.artifact,
            options: {expectedRevision: workflowArtifactRevision(artifact)},
        });
    }
    if (identityChanged) {
        mutations.push({
            op: 'delete',
            name: input.from,
            dummy: {kind: targetKind},
            options: {expectedRevision: input.expectedRevision},
        });
    }
    workflow.mutateBatch(mutations, {expectedInventory: snapshot.inventory});
    return {artifact: renamed, referencesChanged, artifactsChanged};
};
