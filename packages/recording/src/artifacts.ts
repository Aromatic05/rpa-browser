import type {ExecutorActionInput} from '@rpa/executor/context';
import type {WorkflowDummy} from '@rpa/workflow/storage';

export const RECORDING_DUMMY: WorkflowDummy = {kind: 'recording'};

export const listSavedRecordingSummaries = (workspace: ExecutorActionInput['workspace']) =>
    workspace.workflow
        .list(RECORDING_DUMMY)
        .map((item) => {
            const loaded = workspace.workflow.get(item.name, RECORDING_DUMMY);
            const steps = loaded?.kind === 'recording' ? loaded.steps : [];
            return {recordingName: item.name, stepCount: steps.length};
        });
