import {buildSnapshotProjection, diffSnapshotProjection, type SnapshotProjectionDiffResult} from '@rpa/executor/projection';
import type {WorldView, WorldViewDescriptor} from './contracts';
import {describeWorldView} from './descriptor';

export type WorldViewDiffResult =
    | Readonly<{
        ok: true;
        worldBefore: WorldViewDescriptor;
        worldAfter: WorldViewDescriptor;
        diff: SnapshotProjectionDiffResult;
    }>
    | Readonly<{
        ok: false;
        error: Readonly<{
            code: 'ERR_WORLD_DIFF';
            message: string;
            details?: unknown;
        }>;
    }>;

type SnapshotProjection = SnapshotProjectionDiffResult['projection'];

const normalizeComponentGeometryCaptureRevision = <
    T extends {geometry: readonly {nodeId: string; records: readonly {captureRevision: number}[]}[]},
>(
    components: readonly T[],
): T[] => components.map((component) => ({
    ...component,
    geometry: component.geometry.map((fragment) => ({
        ...fragment,
        records: fragment.records.map((record) => ({
            ...record,
            captureRevision: 0,
        })),
    })),
}));

/** Normalize capture-only revision stamps inside component geometry records so
 * semantic diffing does not treat a read-only recapture as component drift. */
const normalizeProjectionForSemanticDiff = (projection: SnapshotProjection): SnapshotProjection => ({
    ...projection,
    components: {
        forms: normalizeComponentGeometryCaptureRevision(projection.components.forms),
        tables: normalizeComponentGeometryCaptureRevision(projection.components.tables),
    },
});

const restoreChangedComponents = (
    diff: SnapshotProjectionDiffResult,
    current: SnapshotProjection,
): SnapshotProjectionDiffResult => {
    if (diff.mode !== 'diff' || diff.projection.meta.changedComponentIds.length === 0) {
        return diff;
    }
    const changed = new Set(diff.projection.meta.changedComponentIds);
    return {
        mode: 'diff',
        projection: {
            ...diff.projection,
            components: {
                forms: current.components.forms
                    .filter((form) => changed.has(form.id))
                    .map((form) => structuredClone(form)),
                tables: current.components.tables
                    .filter((table) => changed.has(table.id))
                    .map((table) => structuredClone(table)),
            },
        },
    };
};

export const isEmptyWorldViewDiff = (result: WorldViewDiffResult): boolean =>
    result.ok
    && result.worldBefore.workspaceName === result.worldAfter.workspaceName
    && result.worldBefore.tabName === result.worldAfter.tabName
    && result.worldBefore.pageUrl === result.worldAfter.pageUrl
    && result.worldBefore.revision.pageEpoch === result.worldAfter.revision.pageEpoch
    && result.diff.mode === 'diff'
    && result.diff.projection.meta.changedNodeCount === 0
    && result.diff.projection.meta.changedComponentIds.length === 0
    && result.diff.projection.meta.removedNodeKeys.length === 0;

export const diffWorldViews = (before: WorldView, after: WorldView): WorldViewDiffResult => {
    const baseline = buildSnapshotProjection(before.entry);
    if (!baseline.ok) {
        return {
            ok: false,
            error: {
                code: 'ERR_WORLD_DIFF',
                message: baseline.error.message,
                ...(baseline.error.details === undefined ? {} : {details: baseline.error.details}),
            },
        };
    }
    const current = buildSnapshotProjection(after.entry);
    if (!current.ok) {
        return {
            ok: false,
            error: {
                code: 'ERR_WORLD_DIFF',
                message: current.error.message,
                ...(current.error.details === undefined ? {} : {details: current.error.details}),
            },
        };
    }
    const rawDiff = diffSnapshotProjection(
        normalizeProjectionForSemanticDiff(current.projection),
        normalizeProjectionForSemanticDiff(baseline.projection),
    );
    return Object.freeze({
        ok: true as const,
        worldBefore: describeWorldView(before),
        worldAfter: describeWorldView(after),
        diff: restoreChangedComponents(rawDiff, current.projection),
    });
};
