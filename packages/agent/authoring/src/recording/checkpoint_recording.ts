import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {ExecutorActionInput} from '@rpa/executor/context';
import type {StepUnion} from '@rpa/script/steps';
import type {WorkflowCheckpoint} from '@rpa/workflow/artifact';
import type {RecordingEnhancementMap} from './types';
import {buildRecordedProcedureCheckpoint} from './checkpoint/procedure';
import {buildRecordedRecoveryCheckpoint} from './checkpoint/recovery';
import type {CheckpointRecordSavePayload} from './checkpoint/types';

export type * from './checkpoint/types';
export {checkpointEntityRuleOptions, requireCheckpointEntityRuleOption} from './checkpoint/options';
export {checkpointStepSummary} from './checkpoint/summary';
export {suggestProcedureMappings} from './checkpoint/procedure';

export const buildRecordedCheckpoint = (
    workspace: ExecutorActionInput['workspace'],
    steps: readonly StepUnion[],
    enrichments: RecordingEnhancementMap,
    payload: CheckpointRecordSavePayload,
): WorkflowCheckpoint => {
    if (!steps.length) {
        throw new ActionError(ERROR_CODES.ERR_RECORDING_EMPTY, '没有录制到检查点操作');
    }
    return payload.kind === 'procedure'
        ? buildRecordedProcedureCheckpoint(workspace, steps, enrichments, payload)
        : buildRecordedRecoveryCheckpoint(workspace, steps, enrichments, payload);
};
