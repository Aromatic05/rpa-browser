import {WorkflowError} from './error';

const ARTIFACT_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}._-]*$/u;

export const requireArtifactName = (value: unknown, label = 'artifact name'): string => {
    if (typeof value !== 'string' || !ARTIFACT_NAME_PATTERN.test(value) || value === '.' || value === '..') {
        throw new WorkflowError(`invalid ${label}: ${String(value)}`, 'ERR_WORKFLOW_BAD_ARGS');
    }
    return value;
};
