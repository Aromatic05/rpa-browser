import type {Page} from 'playwright';
import type {RunStepsDeps, RunStepsHostDeps} from '../run_steps_types';
import {awaitPageBoundBinding} from '../steps/helpers/runtime_binding';
import {captureControlSnapshot} from '@rpa/snapshot/control';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import {buildEntityRuleComponentSnapshots, executeEntityRules} from '@rpa/executor/rules';
import type {StepEntityRulesControl} from '@rpa/script/entity';
import type {WorkspaceEntityRulesProvider} from '@rpa/executor/rules';

export type FreshPageSessionContext = {
    entry: PageSnapshotSessionEntry;
    binding: Awaited<ReturnType<RunStepsDeps['runtime']['resolveBinding']>>;
};

export const ensurePageSessionForPage = async (
    deps: Pick<RunStepsHostDeps, 'pageSession' | 'config'>,
    page: Page,
    options: {explicit?: boolean; entityRules?: StepEntityRulesControl; entityRulesProvider?: WorkspaceEntityRulesProvider} = {},
): Promise<PageSnapshotSessionEntry> => await deps.pageSession.ensureFresh({
    pageKey: page,
    pageUrl: safePageUrl(page),
    reason: options.explicit ? 'explicit' : undefined,
    capture: async () => {
        const control = await captureControlSnapshot(page);
        const selection = deps.pageSession.resolveSelectionForObservation(page, control.observation);
        const components = buildEntityRuleComponentSnapshots(
            control,
            selection.status === 'resolved' ? selection.nodeId : undefined,
        );
        return {
            control,
            form: components.form,
            table: components.table,
            entityRules: executeEntityRules({
                control: options.entityRules,
                config: deps.config.entityRules,
                provider: options.entityRulesProvider,
                pageUrl: safePageUrl(page),
                snapshots: components,
            }),
        };
    },
});

export const ensureFreshPageSession = async (
    deps: RunStepsDeps,
    workspaceName: string,
    options: {explicit?: boolean; tabName?: string; entityRules?: StepEntityRulesControl; entityRulesProvider?: WorkspaceEntityRulesProvider} = {},
): Promise<FreshPageSessionContext> => {
    const binding = await awaitPageBoundBinding(deps, workspaceName, options.tabName);
    const entry = await ensurePageSessionForPage(deps, binding.page, {
        ...options,
        entityRulesProvider: options.entityRulesProvider ?? deps.entityRulesProvider?.() ?? undefined,
    });
    return {entry, binding};
};

const safePageUrl = (page: {url: () => string}): string => {
    try {
        return page.url();
    } catch {
        return '';
    }
};
