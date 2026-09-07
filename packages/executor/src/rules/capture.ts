import type { Page } from 'playwright';
import type {BrowserObservationCaptureOptions} from '@rpa/snapshot/capture';
import type {ObservationNodeId} from '@rpa/snapshot/model';
import {captureControlSnapshot} from '@rpa/snapshot/control';
import type {ControlSnapshot} from '@rpa/snapshot/control';
import {buildFormSnapshot} from '@rpa/snapshot/form';
import {buildTableSnapshot} from '@rpa/snapshot/table';
import {executeEntityRules} from './matcher';
import type {
    EntityRuleComponentSnapshots,
    EntityRulesExecutionResult,
    ExecuteEntityRulesInput,
} from './contracts';
import { resolveStepEntityRulesExecution } from './step_control';

export const buildEntityRuleComponentSnapshots = (
    controlSnapshot: ControlSnapshot,
    selectionScopeNodeId?: ObservationNodeId,
): Required<EntityRuleComponentSnapshots> => ({
    control: controlSnapshot,
    form: buildFormSnapshot({
        observation: controlSnapshot.observation,
        relations: controlSnapshot.relations,
        locators: controlSnapshot.locators,
        controls: controlSnapshot.controls,
        selectionScopeNodeId,
    }),
    table: buildTableSnapshot({
        observation: controlSnapshot.observation,
        relations: controlSnapshot.relations,
        locators: controlSnapshot.locators,
        controls: controlSnapshot.controls,
        selectionScopeNodeId,
    }),
});

export const captureEntityRuleComponentSnapshots = async (
    page: Page,
    options: BrowserObservationCaptureOptions & { selectionScopeNodeId?: string } = {},
): Promise<Required<EntityRuleComponentSnapshots>> => {
    const controlSnapshot = await captureControlSnapshot(page, options);
    return buildEntityRuleComponentSnapshots(controlSnapshot, options.selectionScopeNodeId);
};


export type ExecuteEntityRulesOnPageInput = Omit<ExecuteEntityRulesInput, 'snapshots'> & {
    captureOptions?: BrowserObservationCaptureOptions & { selectionScopeNodeId?: ObservationNodeId };
};

export const executeEntityRulesOnPage = async (
    page: Page,
    input: ExecuteEntityRulesOnPageInput,
): Promise<EntityRulesExecutionResult> => {
    const resolution = resolveStepEntityRulesExecution(input.control, input.config, input.provider);
    if (resolution.status !== 'ready' || resolution.profiles.length === 0) {
        return executeEntityRules({
            control: input.control,
            config: input.config,
            provider: input.provider,
            pageUrl: safePageUrl(page),
            snapshots: {},
        });
    }
    return executeEntityRules({
        control: input.control,
        config: input.config,
        provider: input.provider,
        pageUrl: safePageUrl(page),
        snapshots: await captureEntityRuleComponentSnapshots(page, input.captureOptions),
    });
};

const safePageUrl = (page: Page): string => {
    try {return page.url();}
    catch {return '';}
};
