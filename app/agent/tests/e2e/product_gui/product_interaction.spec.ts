import {expect, test} from '@playwright/test';
import {startFixtureServer} from '../../helpers/server';
import {
    startClosedBetaFauxModel,
    wireText,
    wireTool,
    type ClosedBetaScript,
} from '../../helpers/product_closed_beta/faux_model_server';
import {startClosedBetaSession, type ClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {buildCheckpointFormRule, saveEntityRule} from '../../helpers/product_closed_beta/entity_rules';
import {
    axeProductUi,
    clickUi,
    fillUi,
    pressUi,
    selectUiByIndex,
    uiAttribute,
    uiCount,
    uiText,
    uiValue,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const PRODUCT_PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const CUSTOMER_PROFILE = '/step_actions/customer_profile.html';
const CHECKPOINT_PAGE = '/checkpoint_recorder.html';

const openWorkbench = async (session: ClosedBetaSession): Promise<void> => {
    await waitForUi(session, PRODUCT_PANEL, 'visible', 30_000);
};

const openCommand = async (session: ClosedBetaSession, key: string): Promise<void> => {
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
    await fillUi(session, '#rpa-product-panel [data-rpa-product-field="palette-filter"]', '>');
    await clickUi(session, `#rpa-product-panel [data-rpa-product-palette-item="${key}"]`);
};

test.describe('product GUI hardening', () => {
    test.describe.configure({mode: 'serial', timeout: 180_000});

    test('Workbench Chat Pause → Continue → Stop is one truthful real-browser turn state machine', async () => {
        let releaseFirst!: () => void;
        let releaseSecond!: () => void;
        const firstGate = new Promise<void>((resolve) => {releaseFirst = resolve;});
        const secondGate = new Promise<void>((resolve) => {releaseSecond = resolve;});
        const script: ClosedBetaScript = async (ctx) => {
            if (ctx.requestNumber === 1) {
                await firstGate;
                return wireTool('browser.snapshot', {});
            }
            if (ctx.requestNumber === 2) {
                await secondGate;
                return wireText('finished after resume');
            }
            return wireText('done');
        };
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);

            await fillUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'keep working until I pause you');
            await pressUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'Enter');
            await expect.poll(
                () => faux.requestCount(),
                {timeout: 10_000, message: 'closed-beta Chat must route through the isolated faux model'},
            ).toBeGreaterThan(0);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="stop-chat-turn"]', 'visible', 30_000);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="pause-chat-turn"]', 'visible', 30_000);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="pause-chat-turn"]');
            releaseFirst();
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="resume-chat-turn"]', 'visible', 30_000);
            expect(await uiText(session, BODY)).toContain('Paused');

            const pausedAxe = (await axeProductUi(session)).filter((violation) =>
                violation.impact === 'serious' || violation.impact === 'critical');
            expect(pausedAxe, JSON.stringify(pausedAxe, null, 2)).toEqual([]);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="resume-chat-turn"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="stop-chat-turn"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="stop-chat-turn"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="send"]', 'visible', 30_000);
            releaseSecond();

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="collapse-panel"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-launcher]', 'visible', 30_000);
            await pressUi(session, '#rpa-product-panel [data-rpa-product-launcher]', 'Enter');
            await waitForUi(session, PRODUCT_PANEL, 'visible', 30_000);
        } finally {
            releaseFirst();
            releaseSecond();
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('dirty Script Run and multi-Chat drafts survive real Workbench document changes', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: () => wireText('unused')});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-tab="script"]');
            const source = 'output result = compute eq("ok", "ok")\n';
            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="script-source"]', source);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="test-run"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="test-run"]');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toMatch(/Completed/);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-tab="script"]');
            expect(await uiValue(session, '#rpa-product-panel [data-rpa-product-field="script-source"]')).toBe(source);
            expect(await uiCount(session, '#rpa-product-panel [data-rpa-product-tab="script"] .rpa-tab-dirty')).toBe(1);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="palette-filter"]');
            await pressUi(session, '#rpa-product-panel [data-rpa-product-field="palette-filter"]', 'Escape');
            expect(await uiValue(session, '#rpa-product-panel [data-rpa-product-field="script-source"]')).toBe(source);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-tab="chat"]');
            await fillUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'draft for primary');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="new-chat"]');
            await expect.poll(async () => await uiCount(session, '#rpa-product-panel .rpa-chat-select option'), {timeout: 30_000}).toBe(2);
            expect(await uiValue(session, '#rpa-product-panel [data-rpa-product-composer]')).toBe('');

            await fillUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'draft for secondary');
            await selectUiByIndex(session, '#rpa-product-panel .rpa-chat-select', 0);
            expect(await uiValue(session, '#rpa-product-panel [data-rpa-product-composer]')).toBe('draft for primary');

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="rename-chat"]');
            await fillUi(session, '#rpa-product-panel .rpa-chat-rename-input', 'Primary renamed');
            await pressUi(session, '#rpa-product-panel .rpa-chat-rename-input', 'Enter');
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-chat-select option:checked'), {timeout: 30_000}).toContain('Primary renamed');

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="archive-chat"]');
            await expect.poll(async () => await uiCount(session, '#rpa-product-panel .rpa-chat-select option'), {timeout: 30_000}).toBe(1);
            expect(await uiValue(session, '#rpa-product-panel [data-rpa-product-composer]')).toBe('draft for secondary');

            const workbenchAxe = (await axeProductUi(session)).filter((violation) =>
                violation.impact === 'serious' || violation.impact === 'critical');
            expect(workbenchAxe, JSON.stringify(workbenchAxe, null, 2)).toEqual([]);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('Teach demonstration is opened from Quick Open and saved back into the resource index', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: () => wireText('unused')});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);
            await openCommand(session, 'command:teach-procedure');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="teach-kind"][value="demonstration"]');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-field="teach-kind"][value="demonstration"]');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="start-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]', 'visible', 30_000);

            await fillUi(session, '#customerName', 'Recorded Customer');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="demonstration-name"]', 'visible', 30_000);
            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="demonstration-name"]', 'gui-customer-demo');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="save-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]', 'visible', 30_000);
            expect(await uiCount(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]')).toBe(0);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('Annotate is opened from Quick Open, saves Page Knowledge, and returns to Workbench', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        try {
            await saveEntityRule(session, buildCheckpointFormRule({
                profileName: 'gui-annotate',
                fieldEffect: 'reversible',
                actionEffect: 'irreversible',
            }));
            await session.openTab(`${fixture.baseURL}${CHECKPOINT_PAGE}`);
            await openWorkbench(session);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-palette-item="page_knowledge:gui-annotate"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-palette-item="page_knowledge:gui-annotate"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="edit-page-knowledge"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="edit-page-knowledge"]');
            await waitForUi(session, '#rpa-entity-annotator-host [data-rpa-annotator-app="true"]', 'visible', 30_000);
            await expect.poll(
                async () => await uiAttribute(session, '#rpa-entity-annotator-host .annotator-root', 'data-annotator-profile'),
                {timeout: 30_000},
            ).toBe('gui-annotate');

            if (await uiCount(session, '#rpa-entity-annotator-host [data-annotator-action="edit-existing"]') > 0) {
                await clickUi(session, '#rpa-entity-annotator-host [data-annotator-action="edit-existing"]');
            }
            await waitForUi(session, '#rpa-entity-annotator-host [data-annotator-action="settings"]', 'visible', 30_000);
            await clickUi(session, '#rpa-entity-annotator-host [data-annotator-action="settings"]');
            await fillUi(session, '#rpa-entity-annotator-host .settings-popover input', 'GUI annotated orders');
            await clickUi(session, '#rpa-entity-annotator-host .settings-actions .dock-primary');
            await clickUi(session, '#rpa-entity-annotator-host [data-annotator-action="save-rules"]');
            await waitForUi(session, '#rpa-entity-annotator-host', 'hidden', 30_000);
            await waitForUi(session, PRODUCT_PANEL, 'visible', 30_000);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-palette-item="page_knowledge:gui-annotate"]', 'visible', 30_000);
        } finally {
            await session.close();
            await fixture.close();
        }
    });
});
