import type {
    DslEffectDescriptor,
    DslExecutionFrameSnapshot,
    DslFailureDescriptor,
    DslScopeSnapshot,
    DslStatementLocation,
    DslValueProvenanceEvent,
} from '@rpa/executor/debug';
import type {DslStmt} from '@rpa/script/syntax';
import type {WorldViewDescriptor} from '../../worldview/contracts';
import type {DebugSavepoint} from '../transaction/contracts';

export type PausedDslDebugExecutionBase = Readonly<{
    continuationId: string;
    location: DslStatementLocation;
    scope: DslScopeSnapshot;
    world: WorldViewDescriptor;
    rollbackAnchor?: DebugSavepoint;
}>;

export type PausedDslDebugExecution =
    | (PausedDslDebugExecutionBase & Readonly<{reason: 'statement'; statement: DslStmt}>)
    | (PausedDslDebugExecutionBase & Readonly<{reason: 'effect'; effect: DslEffectDescriptor}>)
    | (PausedDslDebugExecutionBase & Readonly<{reason: 'barrier'; effect: DslEffectDescriptor}>)
    | (PausedDslDebugExecutionBase & Readonly<{reason: 'failure'; failure: DslFailureDescriptor}>);

export type DebugExecutionSavepoint = Readonly<{
    savepoint: DebugSavepoint;
    reason: PausedDslDebugExecution['reason'];
    location: DslStatementLocation;
    scope: DslScopeSnapshot;
    frames: readonly DslExecutionFrameSnapshot[];
    historySequence: number;
    world: WorldViewDescriptor;
}>;

export type DebugExecutionSavepointRecord = Readonly<{
    state: DebugExecutionSavepoint;
    provenance: readonly DslValueProvenanceEvent[];
    origin: 'automatic' | 'explicit';
}>;
