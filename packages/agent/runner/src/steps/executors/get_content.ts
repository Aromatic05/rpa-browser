import type {Step, StepResult} from '@rpa/script/steps';
import type {RunStepsDeps, RunStepsExecutionContext} from '../../runtime/contracts';
import {ensureFreshPageSession} from '../../session/capture';
import {resolveSnapshotContentRef} from '@rpa/executor/projection';

export const executeBrowserGetContent = async (
    step: Step<'browser.get_content'>,
    deps: RunStepsDeps,
    workspaceName: string,
    context?: RunStepsExecutionContext,
): Promise<StepResult> => {
    const {entry} = await ensureFreshPageSession(deps, workspaceName, {
        tabName: context?.runtimeTabId,
        entityRulesProvider: context?.entityRulesProvider,
    });
    const resolved = resolveSnapshotContentRef(entry, step.args.ref);
    if (!resolved.ok) {
        return {
            stepId: step.id,
            ok: false,
            error: {code: resolved.code, message: resolved.message, details: {ref: step.args.ref}},
        };
    }
    return {
        stepId: step.id,
        ok: true,
        data: {ref: step.args.ref, nodeId: resolved.nodeId, content: resolved.content},
    };
};
