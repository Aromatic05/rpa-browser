import type {
    EntityKind,
    SerializedStepUnion,
    StepArgsMap,
    StepName,
    StepResolve,
} from '../steps';
import type {StepEntityRulesControl} from '../entity';

export type MatchRule =
    | {errorCode: string}
    | {stepName: StepName}
    | {urlIncludes: string}
    | {textVisible: string}
    | {entityExists: {query: string; kind?: EntityKind | EntityKind[]; businessTag?: string | string[]}};

export type Checkpoint = {
    id: string;
    kind?: 'procedure' | 'recovery';
    name?: string;
    input?: Record<string, unknown>;
    trigger?: {
        matchRules: MatchRule[];
        entityRules?: StepEntityRulesControl;
    };
    prepare?: CheckpointAction[];
    content?: Array<SerializedStepUnion | CheckpointAction>;
    output?: Record<string, CheckpointValue>;
    policy?: {
        maxAttempts?: number;
        retryOriginal?: boolean;
    };
    enabled?: boolean;
    priority?: number;
    body?: {language: 'dsl'; source: 'body.dsl'};
};

export type CheckpointValue = unknown;
export type CheckpointActionBase = {saveAs?: string};
export type CheckpointAction =
    | (CheckpointActionBase & {
          type: 'snapshot';
          args?: StepArgsMap['browser.snapshot'];
          entityRules?: StepEntityRulesControl;
      })
    | (CheckpointActionBase & {
          type: 'query';
          args: StepArgsMap['browser.query'];
          entityRules?: StepEntityRulesControl;
      })
    | (CheckpointActionBase & {
          type: 'compute';
          args: StepArgsMap['browser.compute'];
          entityRules?: StepEntityRulesControl;
      })
    | (CheckpointActionBase & {
          type: 'act';
          step: Omit<SerializedStepUnion, 'id'> & {name: Exclude<StepName, 'browser.checkpoint'>};
      })
    | (CheckpointActionBase & {type: 'wait'; args: {ms: number}});

export type CheckpointProvider = {
    getCheckpoint(id: string): Checkpoint | null;
    getCheckpointResolves?: (id: string) => Record<string, StepResolve> | null;
    listCheckpoints?: () => Checkpoint[];
    getCheckpointBody?: (id: string) => {source: string; stepResolves: Record<string, StepResolve>} | null;
};

export const getCheckpointMatchRules = (checkpoint: Pick<Checkpoint, 'trigger'>): MatchRule[] =>
    checkpoint.trigger?.matchRules || [];

export const isAutomaticRecoveryCheckpoint = (checkpoint: Pick<Checkpoint, 'kind' | 'trigger'>): boolean =>
    (checkpoint.kind === undefined || checkpoint.kind === 'recovery')
    && getCheckpointMatchRules(checkpoint).length > 0;
