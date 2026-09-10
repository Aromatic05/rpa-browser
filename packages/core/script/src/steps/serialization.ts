/* eslint-disable @typescript-eslint/no-unnecessary-condition -- Runtime YAML validators intentionally defend against untyped input. */
import {assertStepEntityRulesControl, type StepEntityRulesControl} from '../entity';
import {isValidStepResolve, normalizeStepResolve} from './resolve';
import type {StepArgsMap, StepName, StepResolve} from './types';

export type SerializedStep<TName extends StepName = StepName> = {
    id: string;
    name: TName;
    args: StepArgsMap[TName];
    entityRules?: StepEntityRulesControl;
};

export type SerializedStepUnion = {
    [Name in StepName]: SerializedStep<Name>;
}[StepName];

export type StepFile = {
    version: 1;
    steps: SerializedStepUnion[];
};

export type StepResolveFile = {
    version: 1;
    resolves: Record<string, StepResolve>;
};

const CORE_FORBIDDEN_FIELDS = new Set(['resolve', 'hint', 'rawContext', 'locatorCandidates', 'replayHints']);
const ACTION_STEP_NAMES = new Set([
    'browser.take_screenshot',
    'browser.click',
    'browser.fill',
    'browser.type',
    'browser.set_checked',
    'browser.select_option',
    'browser.hover',
    'browser.scroll',
    'browser.press_key',
    'browser.drag_and_drop',
]);

export const validateSerializedStepForSerialization = (
    step: SerializedStepUnion,
    currentPath: string,
): void => {
    if (!step || typeof step !== 'object') {throw new Error('step entry must be an object');}
    if (!step.id || !step.name || !('args' in step)) {
        throw new Error('step entry must include id, name, and args');
    }
    if ('resolveId' in step) {
        throw new Error(`core yaml must not include ${currentPath}.resolveId; use ${currentPath}.args.resolveId instead`);
    }
    if ('meta' in step) {throw new Error(`core yaml must not include ${currentPath}.meta`);}
    normalizeSerializedStepEntityRules(step, currentPath);
    assertNoRuntimeStepFields(step, currentPath);
    assertNoLegacyActionTargetFields(step, currentPath);
};

export const validateStepFileForSerialization = (file: StepFile): void => {
    if (file.version !== 1) {throw new Error(`invalid step file version: ${String(file.version)}`);}
    if (!Array.isArray(file.steps)) {throw new Error('step file must contain a steps array');}
    file.steps.forEach((step, index) => validateSerializedStepForSerialization(step, `steps[${index}]`));
};

export const validateStepResolveFileForSerialization = (file: StepResolveFile): void => {
    if (file.version !== 1) {throw new Error(`invalid step resolve file version: ${String(file.version)}`);}
    if (!file.resolves || typeof file.resolves !== 'object' || Array.isArray(file.resolves)) {
        throw new Error('step resolve file must contain a resolves object');
    }
    for (const [resolveId, value] of Object.entries(file.resolves)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new Error(`step resolve ${resolveId} must be an object`);
        }
        if (hasDuplicateCssCandidateAgainstRawSelector(value)) {
            throw new Error(`step resolve ${resolveId} is invalid: raw.selector must not be duplicated in raw.locatorCandidates css`);
        }
        if (!isValidStepResolve(value)) {
            throw new Error(`step resolve ${resolveId} is invalid: resolve must include at least one usable hint anchor`);
        }
        file.resolves[resolveId] = normalizeStepResolve(value) || value;
    }
};

const hasDuplicateCssCandidateAgainstRawSelector = (resolve: StepResolve): boolean => {
    const rawSelector = (resolve.hint?.raw?.selector || '').trim().toLowerCase();
    if (!rawSelector) {return false;}
    return (resolve.hint?.raw?.locatorCandidates || []).some((candidate) =>
        candidate.kind === 'css' && ((candidate.selector || '').trim().toLowerCase()) === rawSelector);
};

const assertNoRuntimeStepFields = (value: unknown, currentPath: string): void => {
    if (Array.isArray(value)) {
        value.forEach((item, index) => assertNoRuntimeStepFields(item, `${currentPath}[${index}]`));
        return;
    }
    if (!value || typeof value !== 'object') {return;}
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        const nextPath = `${currentPath}.${key}`;
        if (CORE_FORBIDDEN_FIELDS.has(key)) {throw new Error(`core yaml must not include ${nextPath}`);}
        assertNoRuntimeStepFields(child, nextPath);
    }
};

const assertNoLegacyActionTargetFields = (step: {name: string; args: unknown}, currentPath: string): void => {
    if (!ACTION_STEP_NAMES.has(step.name) || !step.args || typeof step.args !== 'object' || Array.isArray(step.args)) {return;}
    const args = step.args as Record<string, unknown>;
    if ('target' in args) {throw new Error(`core yaml must not include ${currentPath}.args.target`);}
    if ('id' in args) {throw new Error(`core yaml must not include ${currentPath}.args.id; use nodeId instead`);}
};

const normalizeSerializedStepEntityRules = (value: unknown, currentPath: string): void => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {return;}
    const record = value as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, 'entityRules')) {return;}
    if (record.entityRules === undefined) {delete record.entityRules; return;}
    record.entityRules = assertStepEntityRulesControl(record.entityRules, `${currentPath}.entityRules`);
};
