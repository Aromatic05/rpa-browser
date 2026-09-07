import type {StepResolve} from '@rpa/script/steps';

export type WorkflowDsl = {
    kind: 'dsl';
    name: string;
    content: string;
    stepResolves: Record<string, StepResolve>;
    updatedAt?: number;
};
