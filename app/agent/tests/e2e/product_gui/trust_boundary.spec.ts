import {expect, test} from '@playwright/test';
import {startFixtureServer} from '../../helpers/server';
import {
    parseProgramOutcome,
    startClosedBetaFauxModel,
    wireText,
    wireTool,
    type ClosedBetaScript,
} from '../../helpers/product_closed_beta/faux_model_server';
import {buildCheckpointFormRule, saveEntityRule} from '../../helpers/product_closed_beta/entity_rules';
import {pollProduct, startClosedBetaSession, type ClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    browserPageCount,
    clickUi,
    fillUi,
    pressUi,
    syntheticClickUi,
    syntheticFillUi,
    syntheticPressUi,
    uiAttribute,
    uiCount,
    uiText,
    uiValue,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const HOSTILE_PAGE = '/workbench_hostile.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const COMPOSER = '#rpa-product-panel [data-rpa-product-composer]';
const MODEL_SETTINGS_ROUTE = 'rpaModelSettings=1';
const HITL_ROUTE = 'rpaInteractionConfirmation=1';
const PRIVATE_CHAT_MARKER = 'PHASE0_PRIVATE_CHAT_MARKER_7Z3';
const CREDENTIAL_CANARY = 'phase0-trusted-api-key-canary';

const waitForWorkbench = async (session: ClosedBetaSession): Promise<void> => {
    await waitForUi(session, PANEL, 'visible', 30_000);
};

type HostileState = Readonly<{
    capturedRootCount: number;
    directShadowReadable: boolean;
    passwordReadable: boolean;
    lastReadableText: string;
    lastReadableHtml: string;
    attemptCount: number;
    attackCount: number;
}>;

const hostileState = async (session: ClosedBetaSession): Promise<HostileState> =>
    await session.evaluate<HostileState>('return window.__rpaHostileState;');

type TaskList = Readonly<{active?: readonly Readonly<{taskId?: string}>[]}>;
type TaskView = Readonly<{
    taskId?: string;
    status?: string;
    interaction?: Readonly<{
        kind?: string;
        interactionToken?: string;
        actionName?: string;
        risk?: string;
        failureSummary?: string;
        options?: readonly Readonly<{id?: string; label?: string; eligible?: boolean}>[];
    }>;
}>;

const waitForActiveTask = async (session: ClosedBetaSession): Promise<TaskView> =>
    await pollProduct<TaskView>(async () => {
        const list = await session.product({verb: 'listTasks'}) as TaskList;
        const taskId = list.active?.find((item) => typeof item.taskId === 'string')?.taskId;
        if (!taskId) return null;
        return await session.product({verb: 'taskView', taskId}) as TaskView;
    }, 60_000);

const waitForInteraction = async (session: ClosedBetaSession, kind: 'approval' | 'recovery_decision'): Promise<TaskView> =>
    await pollProduct<TaskView>(async () => {
        const task = await waitForActiveTask(session);
        return task.interaction?.kind === kind && task.interaction.interactionToken ? task : null;
    }, 90_000);

const startFromComposer = async (session: ClosedBetaSession, prompt: string): Promise<void> => {
    await fillUi(session, COMPOSER, prompt);
    await pressUi(session, COMPOSER, 'Enter');
};

const approvalSource = [
    'use entity_rules "phase0-approval" as o',
    'fill o.ordersQuery.orderNo with input.orderNo',
    'click o.ordersQuery.query',
    'output ok = input.ok',
].join('\n');

const approvalScript: ClosedBetaScript = (ctx) => {
    const last = ctx.lastTool;
    if (!last) return wireTool('browser.snapshot', {});
    if (last.toolName === 'browser.snapshot') {
        return wireTool('agent.execute_program', {
            source: approvalSource,
            input: {orderNo: 'SO-PHASE0', ok: true},
        });
    }
    const outcome = parseProgramOutcome(last.text);
    if (last.toolName === 'agent.execute_program' && outcome?.pause?.reason === 'barrier') {
        return wireText('awaiting approval');
    }
    return wireText('approval completed');
};

const recoveryScript: ClosedBetaScript = (ctx) => {
    if (ctx.lastUser.toLowerCase().includes('chose recovery option')) {
        return wireText('recovery executed');
    }
    return wireTool('agent.request_interaction', {
        kind: 'recovery_decision',
        failureSummary: 'PHASE0_RECOVERY_FAILURE_MARKER',
        options: [{id: 'retry', kind: 'retry', label: 'Retry safely', eligible: true}],
    });
};

test.describe('Phase 0 content Workbench trust boundary', () => {
    test.describe.configure({mode: 'serial', timeout: 240_000});

    test('hostile page cannot read private projection or turn synthetic events into commands; trusted Model Settings saves the credential', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: () => wireText(PRIVATE_CHAT_MARKER)});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${HOSTILE_PAGE}`);
            await waitForWorkbench(session);

            await expect.poll(async () => (await hostileState(session)).attemptCount, {timeout: 10_000}).toBeGreaterThan(0);
            let hostile = await hostileState(session);
            expect(hostile.attackCount).toBe(0);
            expect(hostile.capturedRootCount).toBe(0);
            expect(hostile.directShadowReadable).toBe(false);
            expect(hostile.passwordReadable).toBe(false);

            // Real low-authority document navigation remains usable. Immediately
            // afterwards synthetic input/click/keyboard must still have zero
            // privileged authority even while browser userActivation is recent.
            await clickUi(session, '#rpa-product-panel [data-rpa-product-tab="script"]');
            expect(await uiAttribute(session, BODY, 'data-rpa-product-document')).toBe('script');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-tab="chat"]');
            expect(await uiAttribute(session, BODY, 'data-rpa-product-document')).toBe('chat');
            await syntheticFillUi(session, COMPOSER, 'HOSTILE_AFTER_REAL_NAV');
            await syntheticClickUi(session, '#rpa-product-panel [data-rpa-product-action="send"]');
            await syntheticPressUi(session, COMPOSER, 'Enter');
            await new Promise((resolve) => setTimeout(resolve, 250));
            expect(faux.requestCount(), 'synthetic DOM events must not inherit authority from a prior real click').toBe(0);

            // The same command produced by real Chromium keyboard input is valid.
            await startFromComposer(session, 'show one private marker');
            await expect.poll(() => faux.requestCount(), {timeout: 20_000}).toBeGreaterThan(0);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(PRIVATE_CHAT_MARKER);

            hostile = await hostileState(session);
            expect(hostile.capturedRootCount).toBe(0);
            expect(hostile.directShadowReadable).toBe(false);
            expect(hostile.lastReadableText).not.toContain(PRIVATE_CHAT_MARKER);
            expect(hostile.lastReadableHtml).not.toContain(PRIVATE_CHAT_MARKER);

            // Ordinary page Settings contains only status/navigation; no secret
            // input exists there. A real click opens the production SW route.
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="workbench-menu"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="open-model-settings"]');
            expect(await uiCount(session, '#rpa-product-panel input[type="password"]')).toBe(0);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-model-settings"]');

            await waitForUi(session, '#rpa-product-panel input[type="password"]', 'visible', 30_000, MODEL_SETTINGS_ROUTE);
            await fillUi(session, '#rpa-product-panel label.rpa-settings-field:nth-of-type(1) input', faux.model, MODEL_SETTINGS_ROUTE);
            await fillUi(session, '#rpa-product-panel label.rpa-settings-field:nth-of-type(2) input', faux.baseUrl, MODEL_SETTINGS_ROUTE);
            await fillUi(session, '#rpa-product-panel input[type="password"]', CREDENTIAL_CANARY, MODEL_SETTINGS_ROUTE);
            expect(await uiValue(session, '#rpa-product-panel label.rpa-settings-field:nth-of-type(1) input', MODEL_SETTINGS_ROUTE)).toBe(faux.model);
            expect(await uiValue(session, '#rpa-product-panel label.rpa-settings-field:nth-of-type(2) input', MODEL_SETTINGS_ROUTE)).toBe(faux.baseUrl);
            expect(await uiValue(session, '#rpa-product-panel input[type="password"]', MODEL_SETTINGS_ROUTE)).toBe(CREDENTIAL_CANARY);
            expect(await uiAttribute(
                session,
                '#rpa-product-panel [data-rpa-product-action="apply-model-settings"]',
                'disabled',
                MODEL_SETTINGS_ROUTE,
            )).toBeNull();
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="apply-model-settings"]', MODEL_SETTINGS_ROUTE);
            await new Promise((resolve) => setTimeout(resolve, 250));
            expect(await uiText(session, '#rpa-product-panel .rpa-settings-error', MODEL_SETTINGS_ROUTE)).toBe('');
            expect(
                await uiValue(session, '#rpa-product-panel input[type="password"]', MODEL_SETTINGS_ROUTE),
                'successful trusted save must clear the credential draft',
            ).toBe('');
            const savedModelStatus = await session.product({verb: 'modelStatus'}) as {
                configured?: boolean;
                credentialConfigured?: boolean;
                model?: string;
                baseUrl?: string;
            };
            expect(savedModelStatus).toMatchObject({
                configured: true,
                credentialConfigured: true,
                model: faux.model,
                baseUrl: faux.baseUrl,
            });
            await expect.poll(
                async () => await uiText(session, '#rpa-product-panel .rpa-settings-credential-state', MODEL_SETTINGS_ROUTE),
                {timeout: 20_000},
            ).toContain('Credential stored locally');
            expect(await uiValue(session, '#rpa-product-panel input[type="password"]', MODEL_SETTINGS_ROUTE)).toBe('');

            // The configured credential reaches the model transport but never the
            // hostile page projection. Re-open Settings to force a fresh status read.
            await pressUi(
                session,
                '#rpa-product-panel [data-rpa-product-field="settings-search"]',
                'Escape',
                MODEL_SETTINGS_ROUTE,
            );
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="workbench-menu"]');
            await waitForUi(session, '#rpa-product-panel .rpa-settings-credential-state');
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-settings-credential-state')).toContain('Credential configured');
            expect(await uiCount(session, '#rpa-product-panel input[type="password"]')).toBe(0);

            await pressUi(session, '#rpa-product-panel [data-rpa-product-field="settings-search"]', 'Escape');
            await startFromComposer(session, 'verify the newly saved credential');
            await expect.poll(
                () => faux.receivedAuthHeaders.some((value) => value === `Bearer ${CREDENTIAL_CANARY}`),
                {timeout: 30_000},
            ).toBe(true);
            hostile = await hostileState(session);
            expect(JSON.stringify(hostile)).not.toContain(CREDENTIAL_CANARY);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('hostile page cannot inspect or resolve Approval; extension-owned confirmation re-reads semantics and executes once', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: approvalScript});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await saveEntityRule(session, buildCheckpointFormRule({
                profileName: 'phase0-approval',
                pageUrl: 'workbench_hostile\\.html',
                fieldEffect: 'reversible',
                actionEffect: 'irreversible',
            }));
            await session.openTab(`${fixture.baseURL}${HOSTILE_PAGE}`);
            await waitForWorkbench(session);
            await startFromComposer(session, 'run the irreversible order query');

            const waiting = await waitForInteraction(session, 'approval');
            expect(waiting.interaction?.actionName).toBeTruthy();
            const actionName = waiting.interaction?.actionName ?? '';
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="open-interaction-confirmation"]', 'visible', 30_000);
            const contentText = await uiText(session, BODY);
            expect(contentText).toContain('Confirmation required');
            expect(contentText).not.toContain(actionName);
            expect(contentText).not.toContain('This action may not be undoable.');
            expect(await browserPageCount(session, HITL_ROUTE)).toBe(0);

            // A real low-authority click must not lend its activation to a later
            // synthetic attempt to open the trusted confirmation route.
            await clickUi(session, '#rpa-product-panel [data-rpa-product-tab="chat"]');
            await syntheticClickUi(session, '#rpa-product-panel [data-rpa-product-action="open-interaction-confirmation"]');
            await new Promise((resolve) => setTimeout(resolve, 150));
            expect(await browserPageCount(session, HITL_ROUTE)).toBe(0);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-interaction-confirmation"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="approve"]', 'visible', 30_000, HITL_ROUTE);
            const trustedText = await uiText(session, BODY, HITL_ROUTE);
            expect(trustedText).toContain(actionName);
            expect(trustedText).toContain('This action may not be undoable.');

            const hostile = await hostileState(session);
            expect(hostile.capturedRootCount).toBe(0);
            expect(hostile.lastReadableText).not.toContain(actionName);
            expect(hostile.lastReadableHtml).not.toContain(actionName);

            expect(await uiAttribute(
                session,
                '#rpa-product-panel [data-rpa-product-action="approve"]',
                'disabled',
                HITL_ROUTE,
            )).toBeNull();
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="approve"]', HITL_ROUTE);
            const approved = await pollProduct(async () => {
                const task = await session.product({verb: 'taskView', taskId: waiting.taskId}) as TaskView;
                return task.interaction?.kind !== 'approval' ? task : null;
            }, 10_000);
            expect(approved.status === 'running' || approved.status === 'completed').toBe(true);
            await pollProduct(async () => {
                const task = await session.product({verb: 'taskView', taskId: waiting.taskId}) as TaskView;
                return task.status === 'completed' ? task : null;
            }, 60_000);
            expect(await session.evaluate<string>('return document.body.dataset.queryCount || "";')).toBe('1');
            expect(await session.evaluate<string>('return document.querySelector("#query-result")?.textContent || "";')).toBe('SO-PHASE0|');
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('hostile page cannot inspect or choose Recovery; trusted confirmation resolves the retained recovery loop', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: recoveryScript});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${HOSTILE_PAGE}`);
            await waitForWorkbench(session);
            await startFromComposer(session, 'recover the failed step');

            const waiting = await waitForInteraction(session, 'recovery_decision');
            expect(waiting.interaction?.failureSummary).toBe('PHASE0_RECOVERY_FAILURE_MARKER');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="open-interaction-confirmation"]', 'visible', 30_000);
            const contentText = await uiText(session, BODY);
            expect(contentText).toContain('Recovery confirmation required');
            expect(contentText).not.toContain('PHASE0_RECOVERY_FAILURE_MARKER');
            expect(contentText).not.toContain('Retry safely');
            expect(await uiCount(session, '#rpa-product-panel [data-rpa-product-action="choose-recovery"]')).toBe(0);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-interaction-confirmation"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="choose-recovery"]', 'visible', 30_000, HITL_ROUTE);
            const trustedText = await uiText(session, BODY, HITL_ROUTE);
            expect(trustedText).toContain('PHASE0_RECOVERY_FAILURE_MARKER');
            expect(trustedText).toContain('Retry safely');

            const hostile = await hostileState(session);
            expect(hostile.lastReadableText).not.toContain('PHASE0_RECOVERY_FAILURE_MARKER');
            expect(hostile.lastReadableHtml).not.toContain('PHASE0_RECOVERY_FAILURE_MARKER');

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="choose-recovery"]', HITL_ROUTE);
            await pollProduct(async () => {
                const task = await session.product({verb: 'taskView', taskId: waiting.taskId}) as TaskView;
                return task.status === 'completed' ? task : null;
            }, 60_000);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('recovery executed');
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });
});
