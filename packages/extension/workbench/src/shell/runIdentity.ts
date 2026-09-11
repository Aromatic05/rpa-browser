import type {WorkbenchAutomationRun} from './workbenchDocuments.js';

const compactRunId = (runId: string): string => {
    const uuidHead = /^([0-9a-f]{8})-[0-9a-f-]+$/iu.exec(runId)?.[1];
    if (uuidHead) {return uuidHead;}
    if (runId.length <= 9) {return runId;}
    return `${runId.slice(0, 4)}…${runId.slice(-4)}`;
};

export const runExecutionDiscriminatorFromId = (runId: string): string =>
    `#${compactRunId(runId)}`;

/** Stable product-facing discriminator for one execution instance.
 * Automation revision identifies code; this identifies the Run itself. */
export const runExecutionDiscriminator = (run: Pick<WorkbenchAutomationRun, 'runId'>): string =>
    runExecutionDiscriminatorFromId(run.runId);

export const runExecutionTitle = (
    run: Pick<WorkbenchAutomationRun, 'runId' | 'automation'>,
): string => `${run.automation.name ?? run.automation.id} · ${runExecutionDiscriminator(run)}`;
