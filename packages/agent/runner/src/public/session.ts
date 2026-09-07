export {shouldMarkPageSessionDirtyByStep} from '../session/dirty';
export {buildPageSessionEntityView} from '../session/entity/view';
export {queryPageSessionBusinessEntity} from '../session/entity/query';
export {resolvePageSessionBusinessTarget} from '../session/entity/target';
export {resolvePageSessionBusinessEntityRoot} from '../session/entity/lookup';
export type {PageSessionEntityRecord, RuntimeEntityKind} from '../session/entity/contracts';
export {
    SnapshotProjectionBaselineStore,
    ensureFreshPageSession,
    ensurePageSessionForPage,
} from '../session';
export {revealPageSessionBusinessEntity} from '../session/reveal';
export type {PageSessionEntityRevealInput, PageSessionEntityRevealResult} from '../session/reveal';
export {executePageSessionQueryIR} from '../session/query_ir';
export type {QueryIRExecutionError} from '../session/query_ir';
export {queryPageSessionEntry} from '../session/query';
