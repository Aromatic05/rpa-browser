export {shouldMarkPageSessionDirtyByStep} from '../session/dirty';
export {
    queryPageSessionBusinessEntity,
    resolvePageSessionBusinessTarget,
    resolvePageSessionBusinessEntityRoot,
} from '../session/entity_view';
export type {PageSessionEntityRecord, RuntimeEntityKind} from '../session/entity_view';
export {
    SnapshotProjectionBaselineStore,
    buildPageSessionEntityView,
    ensureFreshPageSession,
    ensurePageSessionForPage,
} from '../session';
export {revealPageSessionBusinessEntity} from '../session/reveal';
export type {PageSessionEntityRevealInput, PageSessionEntityRevealResult} from '../session/reveal';
export {executePageSessionQueryIR} from '../session/query_ir';
export type {QueryIRExecutionError} from '../session/query_ir';
export {queryPageSessionEntry} from '../session/query';
