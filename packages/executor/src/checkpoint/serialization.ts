/* eslint-disable @typescript-eslint/no-unnecessary-condition -- Runtime YAML validators intentionally defend against untyped input. */
import type {StepResolve, SerializedStepUnion} from '@rpa/script/steps';
import {
    isValidStepResolve,
    normalizeStepResolve,
    validateSerializedStepForSerialization,
} from '@rpa/script/steps';
import type {Checkpoint, CheckpointAction} from './types';
import {validateCheckpointRuntimeControls} from './validation';

export type CheckpointFile = {version: 1; checkpoints: Checkpoint[]};
export type SingleCheckpointFile = {version: 1; checkpoint: Checkpoint};
export type CheckpointResolveFile = {version: 1; resolves: Record<string, StepResolve>};
export type CheckpointHint = {
    why?: string;
    scope?: {businessTag?: string};
    fallbacks?: Array<{kind: string; text?: string; role?: string; name?: string; query?: string}>;
    notes?: string[];
};
export type CheckpointHintFile = {version: 1; hints: Record<string, CheckpointHint>};

const CORE_FORBIDDEN_FIELDS = new Set(['resolve', 'hint', 'rawContext', 'locatorCandidates', 'replayHints']);

export const validateCheckpointFileForSerialization = (file: CheckpointFile): void => {
    if (file.version !== 1) {throw new Error(`invalid checkpoint file version: ${String(file.version)}`);}
    if (!Array.isArray(file.checkpoints)) {throw new Error('checkpoint file must contain a checkpoints array');}
    for (const [index, checkpoint] of file.checkpoints.entries()) {
        if (!checkpoint || typeof checkpoint !== 'object') {throw new Error('checkpoint entry must be an object');}
        if (typeof checkpoint.id !== 'string' || !checkpoint.id.trim()) {throw new Error('checkpoint entry must include id');}
        if (checkpoint.kind !== undefined && checkpoint.kind !== 'procedure' && checkpoint.kind !== 'recovery') {
            throw new Error(`checkpoint ${checkpoint.id} kind must be procedure or recovery`);
        }
        if (checkpoint.trigger !== undefined && !Array.isArray(checkpoint.trigger.matchRules)) {
            throw new Error(`checkpoint ${checkpoint.id} must use trigger.matchRules`);
        }
        if (checkpoint.kind === 'recovery' && (!checkpoint.trigger || checkpoint.trigger.matchRules.length === 0)) {
            throw new Error(`recovery checkpoint ${checkpoint.id} must include at least one trigger.matchRules entry`);
        }
        if ('matchRules' in checkpoint) {throw new Error(`checkpoint ${checkpoint.id} must use trigger.matchRules`);}
        validateCheckpointRuntimeControls(checkpoint);
        assertNoRuntimeStepFields(checkpoint, `checkpoints[${index}]`);
        assertCheckpointBodyDoesNotMixLegacyProcedureFields(checkpoint);
        validateCheckpointActions(checkpoint.prepare, `checkpoints[${index}].prepare`);
        validateCheckpointContent(checkpoint, `checkpoints[${index}]`);
    }
};

export const validateSingleCheckpointFileForSerialization = (file: SingleCheckpointFile): void => {
    if (file.version !== 1) {throw new Error(`invalid checkpoint file version: ${String(file.version)}`);}
    if (!file.checkpoint || typeof file.checkpoint !== 'object' || Array.isArray(file.checkpoint)) {
        throw new Error('single checkpoint file must contain a checkpoint object');
    }
    validateCheckpointFileForSerialization({version: file.version, checkpoints: [file.checkpoint]});
};

export const validateCheckpointResolveFileForSerialization = (file: CheckpointResolveFile): void => {
    if (file.version !== 1) {throw new Error(`invalid checkpoint resolve file version: ${String(file.version)}`);}
    if (!file.resolves || typeof file.resolves !== 'object' || Array.isArray(file.resolves)) {
        throw new Error('checkpoint resolve file must contain a resolves object');
    }
    for (const [resolveId, value] of Object.entries(file.resolves)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new Error(`checkpoint resolve ${resolveId} must be an object`);
        }
        if (hasDuplicateCssCandidateAgainstRawSelector(value)) {
            throw new Error(`checkpoint resolve ${resolveId} is invalid: raw.selector must not be duplicated in raw.locatorCandidates css`);
        }
        if (!isValidStepResolve(value)) {
            throw new Error(`checkpoint resolve ${resolveId} is invalid: resolve must include at least one usable hint anchor`);
        }
        file.resolves[resolveId] = normalizeStepResolve(value) || value;
    }
};

const assertCheckpointBodyDoesNotMixLegacyProcedureFields = (checkpoint: Checkpoint): void => {
    if (!checkpoint.body) {return;}
    for (const field of ['prepare', 'content', 'output'] as const) {
        if (checkpoint[field] !== undefined) {
            throw new Error(`checkpoint ${checkpoint.id} body.dsl cannot be combined with legacy ${field}`);
        }
    }
};

const validateCheckpointActions = (actions: CheckpointAction[] | undefined, currentPath: string): void => {
    for (const [index, action] of (actions || []).entries()) {
        if (action.type === 'wait') {continue;}
        if (action.type === 'act') {
            validateSerializedStepForSerialization({id: `checkpoint:${index}`, ...action.step} as SerializedStepUnion, `${currentPath}[${index}].step`);
            continue;
        }
        const name = action.type === 'snapshot' ? 'browser.snapshot' : action.type === 'query' ? 'browser.query' : 'browser.compute';
        validateSerializedStepForSerialization({
            id: `checkpoint:${index}`,
            name,
            args: action.args,
            entityRules: action.entityRules,
        } as SerializedStepUnion, `${currentPath}[${index}]`);
    }
};

const validateCheckpointContent = (checkpoint: Checkpoint, currentPath: string): void => {
    for (const [index, item] of (checkpoint.content || []).entries()) {
        if (item && typeof item === 'object' && 'name' in item) {
            validateSerializedStepForSerialization(item as SerializedStepUnion, `${currentPath}.content[${index}]`);
        } else {
            validateCheckpointActions([item as CheckpointAction], `${currentPath}.content`);
        }
    }
};

const assertNoRuntimeStepFields = (value: unknown, currentPath: string): void => {
    if (Array.isArray(value)) {value.forEach((item, index) => assertNoRuntimeStepFields(item, `${currentPath}[${index}]`)); return;}
    if (!value || typeof value !== 'object') {return;}
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        const nextPath = `${currentPath}.${key}`;
        if (CORE_FORBIDDEN_FIELDS.has(key)) {throw new Error(`core yaml must not include ${nextPath}`);}
        assertNoRuntimeStepFields(child, nextPath);
    }
};

const hasDuplicateCssCandidateAgainstRawSelector = (resolve: StepResolve): boolean => {
    const rawSelector = (resolve.hint?.raw?.selector || '').trim().toLowerCase();
    if (!rawSelector) {return false;}
    return (resolve.hint?.raw?.locatorCandidates || []).some((candidate) =>
        candidate.kind === 'css' && ((candidate.selector || '').trim().toLowerCase()) === rawSelector);
};
