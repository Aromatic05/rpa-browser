import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {ExecutorActionInput} from '@rpa/executor/context';
import type {StepEntityRulesControl} from '@rpa/script/entity';
import {isValidStepResolve, normalizeStepResolve} from '@rpa/script/steps';
import type {EntityKind, StepName, StepResolve, StepUnion} from '@rpa/script/steps';
import type {WorkflowDummy} from '@rpa/workflow/storage';
import {uniqueCheckpointArtifactId} from '@rpa/workflow/artifact';
import type {RecordingEnhancementMap} from '../types';
import type {CheckpointEntityRuleOption, CheckpointRecordKind, CheckpointRecordSavePayload} from './types';

const CHECKPOINT_DUMMY: WorkflowDummy = {kind: 'checkpoint'};
const CHECKPOINT_RESOLVE_STEPS: ReadonlySet<StepName> = new Set([
    'browser.take_screenshot',
    'browser.click',
    'browser.fill',
    'browser.type',
    'browser.set_checked',
    'browser.select_option',
    'browser.hover',
    'browser.scroll',
    'browser.press_key',
]);

export const uniqueCheckpointId = (
    workspace: ExecutorActionInput['workspace'],
    name: string,
    kind: CheckpointRecordKind,
): string => {
    return uniqueCheckpointArtifactId(
        name,
        kind,
        workspace.workflow.list(CHECKPOINT_DUMMY).map((item) => item.name),
    );
};

export const validateCheckpointName = (
    workspace: ExecutorActionInput['workspace'],
    payload: CheckpointRecordSavePayload,
): string => {
    const name = (payload.name || '').trim();
    if (!name) {throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, '检查点名称不能为空');}
    if (name.length > 80) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, '检查点名称不能超过 80 个字符');
    }
    const duplicate = workspace.workflow.list(CHECKPOINT_DUMMY).some((item) => {
        const loaded = workspace.workflow.get(item.name, CHECKPOINT_DUMMY);
        return loaded?.kind === 'checkpoint' && (loaded.checkpoint.name || '').trim() === name;
    });
    if (duplicate) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, '已有同名检查点，请换一个名称');
    }
    return name;
};

export const persistRecordedStep = (
    step: StepUnion,
    index: number,
    enrichments: RecordingEnhancementMap,
    stepResolves: Record<string, StepResolve>,
): StepUnion => {
    const args: Record<string, unknown> = structuredClone(step.args);
    const enhancement = Object.hasOwn(enrichments, step.id) ? enrichments[step.id] : undefined;
    const candidate = normalizeStepResolve(enhancement ? {
        hint: enhancement.resolveHint,
        policy: enhancement.resolvePolicy,
    } : step.resolve?.hint?.raw?.framePath !== undefined ? step.resolve : undefined);
    if (candidate && isValidStepResolve(candidate) && CHECKPOINT_RESOLVE_STEPS.has(step.name)) {
        const resolveId = `recorded-${index + 1}`;
        args.resolveId = resolveId;
        stepResolves[resolveId] = candidate;
    }
    return {id: step.id, name: step.name, args, entityRules: step.entityRules} as StepUnion;
};

export const entityRuleControl = (option: CheckpointEntityRuleOption): StepEntityRulesControl => ({
    selection: 'explicit' as const,
    profiles: [option.profileName],
    strict: true,
});

export const entityCondition = (option: CheckpointEntityRuleOption): {
    query: string;
    kind: EntityKind;
    businessTag: string;
} => ({
    query: '',
    kind: option.entityKind,
    businessTag: option.businessTag,
});

export const semanticBelongsToOption = (
    semantic: {profileName?: string; businessTag?: string} | undefined,
    option: CheckpointEntityRuleOption,
): boolean => semantic?.profileName === option.profileName && semantic.businessTag === option.businessTag;
