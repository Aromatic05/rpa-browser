import type {ExecutorActionInput, ExecutorActionResult} from '@rpa/executor/context';

export type EntityAnnotatorPort = Readonly<{
    handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult>;
}>;

export type EntityAuthoringControl = Readonly<{
    handle: (input: ExecutorActionInput) => Promise<ExecutorActionResult>;
}>;
