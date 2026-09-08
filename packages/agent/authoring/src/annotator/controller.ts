import {replyAction} from '@rpa/shared/action';
import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {ExecutorActionResult} from '@rpa/executor/context';
import type {ExecutorActionInput} from '@rpa/executor/context';
import {buildAnnotatorProjection, resolveAnnotatorPoint} from '@rpa/executor/annotator';
import type {
    AnnotatorApplyPayload,
    AnnotatorApplyReply,
    AnnotatorCheckReply,
    AnnotatorDraft,
    AnnotatorPickPayload,
    AnnotatorPickReply,
    AnnotatorProjectionReply,
    AnnotatorSaveReply,
} from '@rpa/shared/annotator';
import type {EntityAnnotatorPort} from '../entity/contracts';
import {entityRulesArtifactRevision, type WorkflowEntityRules} from '@rpa/workflow/artifact';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import {ensureFreshPageSession} from '@rpa/runner/session';
import {
    evaluateAnnotatorDraft,
    projectAnnotatorEvaluation,
    workflowProfileToAnnotatorDraft,
} from './draft';
import {materializeAnnotatorTarget} from './materialize';
import {handleLegacyAnnotatorAction} from './legacy/control';
import {
    parseAnnotatorEnvelope,
    parseProjectionApplyPayload,
    parseProjectionCheckPayload,
    parseProjectionOpenPayload,
    parseProjectionPickPayload,
    parseProjectionRecognizePayload,
    parseProjectionSavePayload,
} from './protocol';

export type CreateAnnotatorControllerInput = {
    runStepsDeps: RunStepsDeps;
    runWorkspaceExecution?: <T>(actionType: string, run: () => Promise<T>) => Promise<T>;
};

export const createAnnotatorController = (
    input: CreateAnnotatorControllerInput,
): EntityAnnotatorPort => ({
    handle: async (routerInput) => {
        const run = async (): Promise<ExecutorActionResult> => {
            const {action, workspace} = routerInput;
            const {protocol, payload} = parseAnnotatorEnvelope(action.payload);
            if (protocol === 'canvas-v1') {
                return await handleLegacyAnnotatorAction(
                    input.runStepsDeps,
                    {action, workspace},
                    payload,
                );
            }
            switch (action.type) {
                case 'entity_rules.annotator.open': {
                    const parsed = parseProjectionOpenPayload(payload);
                    return await projectReply(input.runStepsDeps, {action, workspace}, false, parsed.profileName, parsed.tabName);
                }
                case 'entity_rules.annotator.visualize': {
                    const parsed = parseProjectionOpenPayload(payload);
                    return await projectReply(input.runStepsDeps, {action, workspace}, true, parsed.profileName, parsed.tabName);
                }
                case 'entity_rules.annotator.recognize': {
                    const parsed = parseProjectionRecognizePayload(payload);
                    return await projectReply(input.runStepsDeps, {action, workspace}, true, parsed.profileName, parsed.tabName);
                }
                case 'entity_rules.annotator.pick': {
                    const parsed = parseProjectionPickPayload(payload);
                    return await pickReply(input.runStepsDeps, {action, workspace}, parsed.pick, parsed.tabName);
                }
                case 'entity_rules.annotator.apply': {
                    const parsed = parseProjectionApplyPayload(payload);
                    return await applyReply(input.runStepsDeps, {action, workspace}, parsed.apply, parsed.tabName);
                }
                case 'entity_rules.annotator.check': {
                    const parsed = parseProjectionCheckPayload(payload);
                    return await checkReply(input.runStepsDeps, {action, workspace}, parsed.draft, parsed.tabName);
                }
                case 'entity_rules.annotator.save': {
                    const parsed = parseProjectionSavePayload(payload);
                    return await saveReply(
                        input.runStepsDeps,
                        {action, workspace},
                        parsed.draft,
                        parsed.tabName,
                        parsed.expectedRevision,
                    );
                }
                default:
                    throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, `unsupported annotator action: ${action.type}`);
            }
        };
        return input.runWorkspaceExecution
            ? await input.runWorkspaceExecution(routerInput.action.type, run)
            : await run();
    },
});

const projectReply = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    explicit: boolean,
    profileName: string | undefined,
    tabName: string | undefined,
): Promise<ExecutorActionResult> => {
    const {entry, binding} = await ensureFreshPageSession(deps, input.workspace.name, {explicit, tabName});
    const profile = profileName
        ? requireProfile(input.workspace.workflow.get(profileName, {kind: 'entity_rules'}), profileName)
        : undefined;
    const evaluation = profile
        ? evaluateAnnotatorDraft(entry, workflowProfileToAnnotatorDraft(profile), 'check')
        : undefined;
    const projectionEntry = evaluation ? projectAnnotatorEvaluation(entry, evaluation) : entry;
    const projection = buildAnnotatorProjection(
        projectionEntry,
        deps.pageSession.readSelection(binding.page),
    );
    const payload: AnnotatorProjectionReply = {
        projection,
        profile,
        validation: evaluation?.validation,
        artifactRevision: profile ? entityRulesArtifactRevision(profile) : null,
    };
    return {reply: replyAction(input.action, payload), events: []};
};

const applyReply = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: AnnotatorApplyPayload,
    tabName: string | undefined,
): Promise<ExecutorActionResult> => {
    const current = await ensureFreshPageSession(deps, input.workspace.name, {tabName});
    let materialized;
    try {
        materialized = materializeAnnotatorTarget({
            entry: current.entry,
            draft: payload.draft,
            targetId: payload.targetId,
            semantic: payload.semantic,
            selection: deps.pageSession.readSelection(current.binding.page),
        });
    } catch (error) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, errorMessage(error));
    }
    if (!materialized.ok) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, materialized.message, materialized.details);
    }
    const evaluation = evaluateAnnotatorDraft(current.entry, materialized.draft, 'check');
    const projection = buildAnnotatorProjection(
        projectAnnotatorEvaluation(current.entry, evaluation),
        deps.pageSession.readSelection(current.binding.page),
    );
    const replyPayload: AnnotatorApplyReply = {
        draft: materialized.draft,
        projection,
        validation: evaluation.validation,
    };
    return {reply: replyAction(input.action, replyPayload), events: []};
};

const checkReply = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    draft: AnnotatorDraft,
    tabName: string | undefined,
): Promise<ExecutorActionResult> => {
    const {entry, binding} = await ensureFreshPageSession(deps, input.workspace.name, {tabName});
    const evaluation = evaluateAnnotatorDraft(entry, draft, 'check');
    const projection = buildAnnotatorProjection(
        projectAnnotatorEvaluation(entry, evaluation),
        deps.pageSession.readSelection(binding.page),
    );
    const payload: AnnotatorCheckReply = {projection, validation: evaluation.validation};
    return {reply: replyAction(input.action, payload), events: []};
};

const saveReply = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    draft: AnnotatorDraft,
    tabName: string | undefined,
    expectedRevision: string | null | undefined,
): Promise<ExecutorActionResult> => {
    const current = await ensureFreshPageSession(deps, input.workspace.name, {tabName});
    const checked = evaluateAnnotatorDraft(current.entry, draft, 'save');
    if (!checked.validation.ok || !checked.profile) {
        throw new ActionError(
            ERROR_CODES.ERR_BAD_ARGS,
            'annotator draft validation failed',
            {validation: checked.validation},
        );
    }
    const saved = input.workspace.workflow.save(checked.profile, {expectedRevision});
    if (saved.kind !== 'entity_rules') {
        throw new ActionError(ERROR_CODES.ERR_INTERNAL, 'workflow returned a non-entity_rules artifact');
    }

    const refreshed = await ensureFreshPageSession(deps, input.workspace.name, {explicit: true, tabName});
    const reopened = evaluateAnnotatorDraft(
        refreshed.entry,
        workflowProfileToAnnotatorDraft(saved),
        'check',
    );
    const projection = buildAnnotatorProjection(
        projectAnnotatorEvaluation(refreshed.entry, reopened),
        deps.pageSession.readSelection(refreshed.binding.page),
    );
    const payload: AnnotatorSaveReply = {
        projection,
        validation: reopened.validation,
        profile: saved,
        artifactRevision: entityRulesArtifactRevision(saved),
    };
    return {reply: replyAction(input.action, payload), events: []};
};

const pickReply = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: AnnotatorPickPayload,
    tabName: string | undefined,
): Promise<ExecutorActionResult> => {
    const current = await ensureFreshPageSession(deps, input.workspace.name, {tabName});
    const pointResolution = resolveAnnotatorPoint(current.entry, payload.point);
    if (pointResolution.status !== 'resolved') {
        const projection = buildAnnotatorProjection(
            current.entry,
            deps.pageSession.readSelection(current.binding.page),
        );
        const replyPayload: AnnotatorPickReply = {
            projection,
            picked: pointResolution.status === 'ambiguous'
                ? {status: 'ambiguous', candidateNodeIds: [...pointResolution.candidateNodeIds]}
                : {status: 'not_found'},
        };
        return {reply: replyAction(input.action, replyPayload), events: []};
    }

    const confirmation = deps.pageSession.confirmSelection(current.binding.page, pointResolution.nodeId);
    if (!confirmation.ok) {
        const projection = buildAnnotatorProjection(
            current.entry,
            deps.pageSession.readSelection(current.binding.page),
        );
        const replyPayload: AnnotatorPickReply = {
            projection,
            picked: confirmation.reason === 'non-unique-identity'
                && confirmation.resolution?.status === 'ambiguous'
                ? {status: 'ambiguous', candidateNodeIds: [...confirmation.resolution.candidateNodeIds]}
                : {status: 'not_found'},
        };
        return {reply: replyAction(input.action, replyPayload), events: []};
    }

    const refreshed = await ensureFreshPageSession(deps, input.workspace.name, {explicit: true, tabName});
    const projection = buildAnnotatorProjection(
        refreshed.entry,
        deps.pageSession.readSelection(refreshed.binding.page),
    );
    const replyPayload: AnnotatorPickReply = {
        projection,
        picked: {
            status: 'resolved',
            nodeId: pointResolution.nodeId,
            anchor: {...confirmation.selection.anchor},
        },
    };
    return {reply: replyAction(input.action, replyPayload), events: []};
};

const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);

const requireProfile = (
    profile: unknown,
    profileName: string,
): WorkflowEntityRules => {
    if (!profile || typeof profile !== 'object' || (profile as {kind?: unknown}).kind !== 'entity_rules') {
        throw new ActionError(ERROR_CODES.ERR_NOT_FOUND, `entity_rules profile not found: ${profileName}`);
    }
    return structuredClone(profile) as WorkflowEntityRules;
};
