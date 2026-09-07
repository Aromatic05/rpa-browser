import type {AnnotatorProjection, AnnotatorTarget} from '@rpa/shared/annotator';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {LegacyCanvasDraft, LegacyVisualTargetRef} from './contracts';
import {paginationVisualId} from './contracts';
import {findProjectionTarget, geometry, matchTargetNodes, unionRects} from './target';

export const visualRefs = (
    entry: PageSnapshotSessionEntry,
    projection: AnnotatorProjection,
    canvas: LegacyCanvasDraft,
): LegacyVisualTargetRef[] => {
    const refs: LegacyVisualTargetRef[] = [];
    for (const entity of canvas.entities) {
        const entityTarget = findProjectionTarget(entry, projection, entity.target, 'structural-root', entity.kind);
        if (entityTarget) {
            refs.push(toVisualRef(entity.id, entityTarget, 'entity', {kind: entity.kind}));
        }
        for (const annotation of entity.annotations) {
            const target = findProjectionTarget(
                entry,
                projection,
                annotation.target,
                annotation.type === 'action' ? 'action' : 'field',
            );
            if (!target) {continue;}
            refs.push(toVisualRef(entity.id, target, annotation.type === 'action' ? 'action' : 'field', {
                canvasAnnotationId: annotation.id,
                ...(annotation.type === 'field' ? {fieldKey: annotation.businessKey} : {actionIntent: annotation.businessKey}),
            }));
        }
        for (const column of entity.columns) {
            const target = projection.targets.find((candidate) => candidate.id === column.v2TargetId)
                ?? projection.targets.find((candidate) => candidate.kind === 'column'
                    && candidate.label === column.name);
            if (target) {
                refs.push(toVisualRef(entity.id, target, 'column', {
                    canvasAnnotationId: column.id,
                    fieldKey: column.fieldKey,
                }));
            }
            for (const action of column.actions) {
                const actionTarget = findProjectionTarget(entry, projection, action.target, 'action');
                if (actionTarget) {
                    refs.push(toVisualRef(entity.id, actionTarget, 'action', {
                        canvasAnnotationId: action.id,
                        actionIntent: action.actionIntent,
                    }));
                }
            }
        }
        if (entity.pagination) {
            const nodes = matchTargetNodes(entry.capture.control.observation, entity.pagination.pageTarget);
            const boxes = nodes.flatMap((nodeId) => geometry(entry, nodeId));
            if (nodes[0] && boxes[0]) {
                refs.push({
                    entityId: entity.id,
                    nodeId: nodes[0],
                    kind: entity.kind,
                    role: 'pagination',
                    actionIntent: entity.pagination.actionIntent,
                    canvasAnnotationId: paginationVisualId(entity.id),
                    bbox: unionRects(boxes),
                    matchedNodeBoxes: boxes,
                });
            }
        }
    }
    return refs;
};

const toVisualRef = (
    entityId: string,
    target: AnnotatorTarget,
    role: LegacyVisualTargetRef['role'],
    extra: Partial<LegacyVisualTargetRef>,
): LegacyVisualTargetRef => ({
    entityId,
    nodeId: target.nodeIds[0],
    role,
    bbox: unionRects(target.geometry),
    matchedNodeBoxes: target.geometry.map((rect) => ({...rect})),
    ...extra,
});
