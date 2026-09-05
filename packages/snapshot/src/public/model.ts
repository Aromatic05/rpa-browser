export {
    ObservationIdentityTracker,
    RUNTIME_STATE_ATTRIBUTE,
    buildPageObservation,
    cleanupTaggedRuntimeState,
    collectTaggedRuntimeState,
    collectTaggedRuntimeStateCapture,
    createObservationAnchor,
    resolveLocatorScopePath,
    resolveObservationAnchor,
    resolveSemanticRole,
} from '../observation/model/index';
export {deepFreeze} from '../observation/model/freeze';
export type {
    ActivityFacts,
    AnalysisDiagnostic,
    AnchorResolution,
    Evidence,
    GeometryRecord,
    ObservationAnchor,
    ObservationCompleteness,
    ObservationIdentity,
    ObservationNodeId,
    PageObservation,
    RawCapturedNode,
    RawPageCapture,
    Rect,
    RuntimeStateRecord,
    TreeScopeKind,
    TreeScopeStatus,
} from '../observation/model/index';
export type {SemanticSuggestion} from '../components/shared/contracts';
