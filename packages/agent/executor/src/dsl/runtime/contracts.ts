import type {Logger} from '@rpa/shared/logging';
import type {CheckpointProvider} from '@rpa/script/checkpoint';
import type {StepResolve, StepResult, StepUnion} from '@rpa/script/steps';
import type {DslSourceMap} from '@rpa/script/syntax';
import type {DslDebugPort, DslExecutionFrameSnapshot, DslScopeSnapshot, DslStatementLocation} from '../debug/contracts';
import type {DslEntityRulesResolver, DslResolveResolver} from '../link';
import type {DslScope} from './scope';
import type {DslCheckpointSourceExecutor} from './source_executor';

export type ExpectedWorldRevision = Readonly<{
    pageEpoch: string;
    captureRevision: number;
}>;

export type ExpectedWorldPrecondition = Readonly<{
    kind: 'expected-world';
    revision: ExpectedWorldRevision;
}>;

export type StepExecutionPort = {
    start?: (context: {entityRuleProfiles: readonly string[]}) => Promise<void>;
    execute(step: StepUnion, precondition?: ExpectedWorldPrecondition): Promise<StepResult>;
    close?: () => Promise<void>;
};

export type RunDslContext = {
    input?: Record<string, unknown>;
    failure?: Record<string, unknown>;
    checkpointProvider?: CheckpointProvider;
    logger?: Logger;
    entityRulesResolver?: DslEntityRulesResolver;
    resolveResolver?: DslResolveResolver;
    stepResolves?: Record<string, StepResolve>;
    stepExecutionPort: StepExecutionPort;
    checkpointCallStack?: string[];
    checkpointSourceExecutor?: DslCheckpointSourceExecutor;
    debugPort?: DslDebugPort;
    debugProgramId?: string;
    debugSourceMap?: DslSourceMap;
    debugFrames?: readonly DslExecutionFrameSnapshot[];
    resume?: Readonly<{
        scope: DslScopeSnapshot;
        startIndex?: number;
        location?: DslStatementLocation;
        frames?: readonly DslExecutionFrameSnapshot[];
    }>;
};

export type RunDslResult = {
    scope: DslScope;
};
