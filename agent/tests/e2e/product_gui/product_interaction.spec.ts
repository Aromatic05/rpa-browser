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
    screenshotUi,
    uiAttribute,
    uiCount,
    uiMetric,
    uiText,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const PRODUCT_PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const CUSTOMER_PROFILE = '/step_actions/customer_profile.html';
const CHECKPOINT_PAGE = '/checkpoint_recorder.html';

const pollText = async (session: ClosedBetaSession, pattern: RegExp, timeoutMs = 20_000): Promise<void> => {
    await expect.poll(async () => await uiText(session, BODY), {timeout: timeoutMs}).toMatch(pattern);
};

const openProductWithKeyboard = async (session: ClosedBetaSession): Promise<void> => {
    await waitForUi(session, '#rpa-product-panel [data-rpa-product-launcher]');
    await pressUi(session, '#rpa-product-panel [data-rpa-product-launcher]', 'Enter');
    await waitForUi(session, PRODUCT_PANEL);
};

test.describe('product GUI hardening', () => {
    test.describe.configure({mode: 'serial', timeout: 180_000});

    test('keyboard Start → Pause → Paused → Resume → Stop is one truthful real-browser state machine', async () => {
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
            await openProductWithKeyboard(session);

            const header = await uiMetric(session, '#rpa-product-panel .rpa-header');
            expect(header.height, 'default-width product header stays on one row').toBeLessThanOrEqual(56);
            expect(header.scrollWidth, 'default-width header does not overflow horizontally').toBeLessThanOrEqual(Math.ceil(header.width) + 1);

            await fillUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'keep working until I pause you');
            await pressUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'Enter');
            await pollText(session, /Running/);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="pause-task"]');
            await pollText(session, /Pausing at the next safe point/);
            expect(await uiCount(session, '#rpa-product-panel [data-rpa-product-action="pause-task"]')).toBe(0);

            releaseFirst();
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="resume-task"]', 'visible', 30_000);
            const pausedText = await uiText(session, BODY);
            expect(pausedText).toContain('Paused');
            expect(pausedText).not.toContain('Working…');
            expect(await uiCount(session, '#rpa-product-panel [data-rpa-product-action="stop"]')).toBe(1);
            expect(await screenshotUi(session)).toMatchSnapshot('task-paused.png');

            const pausedAxe = (await axeProductUi(session)).filter((violation) =>
                violation.impact === 'serious' || violation.impact === 'critical');
            expect(pausedAxe, JSON.stringify(pausedAxe, null, 2)).toEqual([]);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="resume-task"]');
            await pollText(session, /Running/, 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="stop"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="confirm-stop"]');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="confirm-stop"]');
            await pollText(session, /Task stopped/, 30_000);
            releaseSecond();

            await pressUi(session, PRODUCT_PANEL, 'Escape');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-launcher]');
        } finally {
            releaseFirst();
            releaseSecond();
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('complete → Save Automation → Library → Run is a real sidebar GUI loop', async () => {
        const script: ClosedBetaScript = (ctx) => {
            if (!ctx.lastTool) {
                return wireTool('agent.execute_program', {
                    source: 'output result = compute eq("ok", "ok")',
                    input: {},
                });
            }
            if (ctx.lastTool.toolName === 'agent.execute_program') {
                return wireText('zero-input automation completed');
            }
            return wireText('done');
        };
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openProductWithKeyboard(session);
            await fillUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'run a reusable zero-input check');
            await pressUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'Enter');
            await pollText(session, /Task completed/, 60_000);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="save-automation"]');
            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="automation-name"]', 'gui-reusable-check');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="confirm-save-automation"]');
            await pollText(session, /Saved as gui-reusable-check/, 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-saved-automation"]');
            await pollText(session, /gui-reusable-check/, 30_000);

            expect(await screenshotUi(session)).toMatchSnapshot('library-saved-automation.png');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="run-automation"]');
            await pollText(session, /Automation started\./, 30_000);

            const libraryAxe = (await axeProductUi(session)).filter((violation) =>
                violation.impact === 'serious' || violation.impact === 'critical');
            expect(libraryAxe, JSON.stringify(libraryAxe, null, 2)).toEqual([]);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('Teach demonstration → record → review → save is driven through the real page and sidebar', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: () => wireText('unused')});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openProductWithKeyboard(session);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="teach"]');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-field="teach-kind"][value="demonstration"]');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="start-teach"]');
            await pollText(session, /Teaching|Preparing teaching activity/, 30_000);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]', 'visible', 30_000);

            await fillUi(session, '#customerName', 'Recorded Customer');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]');
            await pollText(session, /Ready to save/, 30_000);
            expect(await uiText(session, BODY)).not.toContain('What are you teaching?');
            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="demonstration-name"]', 'gui-customer-demo');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="save-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-nav="library"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-nav="library"]');
            await pollText(session, /gui-customer-demo/, 30_000);
            expect(await uiCount(session, '#rpa-product-panel [data-rpa-product-action="replay-demonstration"]')).toBeGreaterThan(0);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('Annotate → edit → save exits the real canvas and returns to the product Library', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        try {
            await saveEntityRule(session, buildCheckpointFormRule({
                profileName: 'gui-annotate',
                fieldEffect: 'reversible',
                actionEffect: 'irreversible',
            }));
            await session.openTab(`${fixture.baseURL}${CHECKPOINT_PAGE}`);
            await openProductWithKeyboard(session);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-nav="library"]');
            await pollText(session, /gui-annotate/, 30_000);
            await clickUi(
                session,
                '#rpa-product-panel .rpa-library-item:has-text("gui-annotate") [data-rpa-product-action="edit-page-knowledge"]',
            );
            await waitForUi(session, '#rpa-entity-annotator-host [data-rpa-annotator-app="true"]', 'visible', 30_000);
            await expect.poll(
                async () => await uiAttribute(
                    session,
                    '#rpa-entity-annotator-host .annotator-root',
                    'data-annotator-profile',
                ),
                {timeout: 30_000},
            ).toBe('gui-annotate');
            expect(await uiAttribute(session, '#rpa-entity-annotator-host .annotator-root', 'data-annotator-draft')).toBe('present');
            expect(await uiAttribute(session, '#rpa-entity-annotator-host .annotator-root', 'data-product-stage')).toBe('edit');
            if (await uiCount(session, '#rpa-entity-annotator-host [data-annotator-action="edit-existing"]') > 0) {
                await clickUi(session, '#rpa-entity-annotator-host [data-annotator-action="edit-existing"]');
            }
            await waitForUi(session, '#rpa-entity-annotator-host [data-annotator-action="settings"]', 'visible', 30_000);
            await clickUi(session, '#rpa-entity-annotator-host [data-annotator-action="settings"]');
            await fillUi(session, '#rpa-entity-annotator-host .settings-popover input', 'GUI annotated orders');
            await clickUi(session, '#rpa-entity-annotator-host .settings-actions .dock-primary');
            await clickUi(session, '#rpa-entity-annotator-host [data-annotator-action="save-rules"]');
            await waitForUi(session, '#rpa-entity-annotator-host', 'hidden', 30_000);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-nav="library"]', 'visible', 30_000);
            await pollText(session, /gui-annotate/, 30_000);
        } finally {
            await session.close();
            await fixture.close();
        }
    });
});
