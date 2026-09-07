import {replyAction, ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {ExecutorActionInput, ExecutorActionResult} from '@rpa/executor/context';
import {buildAnnotatorProjection, resolveAnnotatorPoint} from '@rpa/executor/annotator';
import {entityRulesArtifactRevision} from '@rpa/workflow/artifact';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import {ensureFreshPageSession} from '@rpa/runner/session';
import {evaluateAnnotatorDraft, projectAnnotatorEvaluation} from '../draft';
import type {LegacyCanvasDraft, LegacyPickFingerprint} from './contracts';
import {compileLegacyCanvas, inferPageKind, legacyCanvasFromProfile, legacyCheckResults} from './compile';
import {
    findMatchingProfiles,
    findProfileByName,
    profileDisplayName,
    profileToDraft,
    suggestProfileName,
} from './profile';
import {pickCandidates, recognizeCanvas} from './recognize';
import {visualRefs} from './visualize';

export const handleLegacyAnnotatorAction = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: Readonly<Record<string, unknown>>,
): Promise<ExecutorActionResult> => {
    switch (input.action.type) {
        case 'entity_rules.annotator.open':
            return await legacyOpen(deps, input, payload);
        case 'entity_rules.annotator.pick':
            return await legacyPick(deps, input, payload);
        case 'entity_rules.annotator.recognize':
            return await legacyRecognize(deps, input, payload);
        case 'entity_rules.annotator.visualize':
            return await legacyVisualize(deps, input, payload);
        case 'entity_rules.annotator.check':
            return await legacyCheck(deps, input, payload);
        case 'entity_rules.annotator.save':
            return await legacySave(deps, input, payload);
        default:
            throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, `unsupported legacy annotator action: ${input.action.type}`);
    }
};

const legacyOpen = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: Readonly<Record<string, unknown>>,
): Promise<ExecutorActionResult> => {
    const tabName = optionalString(payload.tabName);
    const current = await ensureFreshPageSession(deps, input.workspace.name, {tabName});
    const requestedProfileName = optionalString(payload.profileName);
    const requestedBusinessTag = optionalString(payload.businessTag);
    const availableProfiles = findMatchingProfiles(input.workspace.workflow, current.entry.pageUrl);
    const profile = requestedProfileName
        ? findProfileByName(input.workspace.workflow, requestedProfileName)
        : undefined;
    const evaluation = profile
        ? evaluateAnnotatorDraft(current.entry, profileToDraft(profile), 'check')
        : undefined;
    const projectionEntry = evaluation ? projectAnnotatorEvaluation(current.entry, evaluation) : current.entry;
    const projection = buildAnnotatorProjection(
        projectionEntry,
        deps.pageSession.readSelection(current.binding.page),
    );
    const fullCanvasDraft = profile ? legacyCanvasFromProfile(profile, projection, current.entry) : null;
    const canvasDraft = fullCanvasDraft && requestedBusinessTag
        ? selectLegacyCanvasEntity(fullCanvasDraft, requestedBusinessTag)
        : fullCanvasDraft;
    return {
        reply: replyAction(input.action, {
            workspaceName: input.workspace.name,
            tabName: current.binding.tabName,
            url: current.entry.pageUrl,
            pageKind: canvasDraft?.page.kind ?? inferPageKind(projection),
            profileName: profile?.name ?? null,
            canvasDraft,
            artifactRevision: profile ? entityRulesArtifactRevision(profile) : null,
            visualTargetRefs: canvasDraft ? visualRefs(current.entry, projection, canvasDraft) : [],
            availableProfiles: availableProfiles.map((candidate) => ({
                profileName: candidate.name,
                label: profileDisplayName(candidate),
            })),
            suggestedProfileName: suggestProfileName(input.workspace.workflow, current.entry.pageUrl),
        }),
        events: [],
    };
};

const selectLegacyCanvasEntity = (
    draft: LegacyCanvasDraft,
    businessTag: string,
): LegacyCanvasDraft => {
    const entity = draft.entities.find((candidate) => candidate.businessTag === businessTag);
    if (!entity) {
        throw new ActionError(
            ERROR_CODES.ERR_NOT_FOUND,
            `annotator business entity not found: ${businessTag}`,
            {businessTag, profileName: draft.profileName},
        );
    }
    return {...draft, entities: [entity]};
};

const legacyPick = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: Readonly<Record<string, unknown>>,
): Promise<ExecutorActionResult> => {
    const fingerprint = requireFingerprint(payload.fingerprint);
    const current = await ensureFreshPageSession(deps, input.workspace.name, {
        tabName: optionalString(payload.tabName),
    });
    const resolution = resolveAnnotatorPoint(current.entry, fingerprint.point);
    if (resolution.status !== 'resolved') {
        return {
            reply: replyAction(input.action, {
                candidateChain: [],
                matchedNodeIds: resolution.status === 'ambiguous' ? resolution.candidateNodeIds : [],
                resolution: {
                    nodeId: null,
                    reason: 'none',
                    matchedNodeIds: resolution.status === 'ambiguous' ? resolution.candidateNodeIds : [],
                },
            }),
            events: [],
        };
    }
    const confirmation = deps.pageSession.confirmSelection(current.binding.page, resolution.nodeId);
    if (!confirmation.ok) {
        return {
            reply: replyAction(input.action, {
                candidateChain: [],
                matchedNodeIds: [],
                resolution: {nodeId: null, reason: 'none', matchedNodeIds: []},
            }),
            events: [],
        };
    }
    const refreshed = await ensureFreshPageSession(deps, input.workspace.name, {
        explicit: true,
        tabName: optionalString(payload.tabName),
    });
    const projection = buildAnnotatorProjection(
        refreshed.entry,
        deps.pageSession.readSelection(refreshed.binding.page),
    );
    const candidateChain = pickCandidates(
        refreshed.entry,
        projection,
        resolution.nodeId,
        payload.purpose === 'entity' ? 'entity' : 'annotation',
        fingerprint,
    );
    return {
        reply: replyAction(input.action, {
            candidateChain,
            matchedNodeIds: [resolution.nodeId],
            resolution: {nodeId: resolution.nodeId, reason: 'bbox', matchedNodeIds: [resolution.nodeId]},
        }),
        events: [],
    };
};

const legacyRecognize = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: Readonly<Record<string, unknown>>,
): Promise<ExecutorActionResult> => {
    const source = requireCanvas(payload.canvasDraft);
    const current = await ensureFreshPageSession(deps, input.workspace.name, {
        explicit: true,
        tabName: optionalString(payload.tabName),
    });
    const selection = deps.pageSession.readSelection(current.binding.page);
    const projection = buildAnnotatorProjection(current.entry, selection);
    const canvasDraft = recognizeCanvas(current.entry, projection, source, selection);
    return {
        reply: replyAction(input.action, {
            canvasDraft,
            recognized: canvasDraft.entities.map((entity) => ({
                entityId: entity.id,
                kind: entity.kind,
                name: entity.name,
                fieldCount: entity.annotations.filter((item) => item.type === 'field').length,
                columnCount: entity.columns.length,
                actionCount: entity.annotations.filter((item) => item.type === 'action').length
                    + entity.columns.reduce((sum, column) => sum + column.actions.length, 0),
                origin: 'inferred',
            })),
            visualTargetRefs: visualRefs(current.entry, projection, canvasDraft),
        }),
        events: [],
    };
};

const legacyVisualize = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: Readonly<Record<string, unknown>>,
): Promise<ExecutorActionResult> => {
    const canvasDraft = requireCanvas(payload.canvasDraft);
    const current = await ensureFreshPageSession(deps, input.workspace.name, {
        explicit: true,
        tabName: optionalString(payload.tabName),
    });
    const projection = buildAnnotatorProjection(
        current.entry,
        deps.pageSession.readSelection(current.binding.page),
    );
    return {
        reply: replyAction(input.action, {visualTargetRefs: visualRefs(current.entry, projection, canvasDraft)}),
        events: [],
    };
};

const legacyCheck = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: Readonly<Record<string, unknown>>,
): Promise<ExecutorActionResult> => {
    const canvasDraft = requireCanvas(payload.canvasDraft);
    const current = await ensureFreshPageSession(deps, input.workspace.name, {
        tabName: optionalString(payload.tabName),
    });
    const selection = deps.pageSession.readSelection(current.binding.page);
    const projection = buildAnnotatorProjection(current.entry, selection);
    const compiled = compileLegacyCanvas(canvasDraft, current.entry, projection);
    const evaluation = evaluateAnnotatorDraft(current.entry, compiled.draft, 'check');
    return {
        reply: replyAction(input.action, {
            results: legacyCheckResults(canvasDraft, compiled, evaluation.validation.diagnostics),
            stale: selection.status === 'stale',
        }),
        events: [],
    };
};

const legacySave = async (
    deps: RunStepsDeps,
    input: Pick<ExecutorActionInput, 'action' | 'workspace'>,
    payload: Readonly<Record<string, unknown>>,
): Promise<ExecutorActionResult> => {
    const canvasDraft = requireCanvas(payload.canvasDraft);
    const requestedProfileName = optionalString(payload.profileName);
    if (requestedProfileName) {canvasDraft.profileName = requestedProfileName;}
    const expectedRevision = requireExpectedRevision(payload.expectedRevision);
    const existing = findProfileByName(input.workspace.workflow, canvasDraft.profileName);
    const actualRevision = existing ? entityRulesArtifactRevision(existing) : null;
    if (expectedRevision !== actualRevision) {
        throw new ActionError(ERROR_CODES.ERR_CONFLICT, 'annotator artifact revision conflict', {
            profileName: canvasDraft.profileName,
            expectedRevision,
            actualRevision,
        });
    }
    const current = await ensureFreshPageSession(deps, input.workspace.name, {
        tabName: optionalString(payload.tabName),
    });
    const selection = deps.pageSession.readSelection(current.binding.page);
    const projection = buildAnnotatorProjection(current.entry, selection);
    const compiled = compileLegacyCanvas(canvasDraft, current.entry, projection);
    const evaluation = evaluateAnnotatorDraft(current.entry, compiled.draft, 'save');
    if (!evaluation.validation.ok || !evaluation.profile) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator draft validation failed', {
            validation: evaluation.validation,
        });
    }
    const saved = input.workspace.workflow.save(evaluation.profile, {expectedRevision});
    if (saved.kind !== 'entity_rules') {
        throw new ActionError(ERROR_CODES.ERR_INTERNAL, 'workflow returned a non-entity_rules artifact');
    }
    await ensureFreshPageSession(deps, input.workspace.name, {
        explicit: true,
        tabName: optionalString(payload.tabName),
    });
    return {
        reply: replyAction(input.action, {
            profileName: saved.name,
            artifactRevision: entityRulesArtifactRevision(saved),
            saved: true,
        }),
        events: [],
    };
};

const requireCanvas = (value: unknown): LegacyCanvasDraft => {
    if (!isRecord(value) || !Array.isArray(value.entities) || !isRecord(value.page)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'legacy annotator requires canvasDraft');
    }
    return structuredClone(value) as LegacyCanvasDraft;
};

const requireFingerprint = (value: unknown): LegacyPickFingerprint => {
    if (!isRecord(value) || !isRecord(value.point)
        || typeof value.point.x !== 'number' || typeof value.point.y !== 'number') {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'legacy annotator pick requires fingerprint.point');
    }
    return structuredClone(value) as LegacyPickFingerprint;
};

const requireExpectedRevision = (value: unknown): string | null => {
    if (value === null) {return null;}
    const revision = optionalString(value);
    if (!revision) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'expectedRevision must be a string or null');
    }
    return revision;
};

const optionalString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);
