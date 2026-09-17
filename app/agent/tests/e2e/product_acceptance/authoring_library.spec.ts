import {expect, test} from '@playwright/test';
import {startFixtureServer} from '../../helpers/server';
import {startClosedBetaFauxModel, wireText, wireTool} from '../../helpers/product_closed_beta/faux_model_server';
import {startClosedBetaSession, type ClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    clickUi,
    fillUi,
    pressUi,
    uiAttributeValues,
    uiCount,
    uiText,
    uiValue,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const CUSTOMER_PROFILE = '/step_actions/customer_profile.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const SCRIPT_SOURCE = '#rpa-product-panel [data-rpa-product-field="script-source"]';
const SCRIPT_TAB = '#rpa-product-panel [data-rpa-product-tab="script"]';
const CHAT_TAB = '#rpa-product-panel [data-rpa-product-tab="chat"]';

const openWorkbench = async (session: ClosedBetaSession): Promise<void> => {
    await waitForUi(session, PANEL, 'visible', 30_000);
};

const openPaletteItem = async (session: ClosedBetaSession, key: string): Promise<void> => {
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
    await fillUi(
        session,
        '#rpa-product-panel [data-rpa-product-field="palette-filter"]',
        key.startsWith('command:') ? '>' : '',
    );
    await waitForUi(session, `#rpa-product-panel [data-rpa-product-palette-item="${key}"]`, 'visible', 30_000);
    await clickUi(session, `#rpa-product-panel [data-rpa-product-palette-item="${key}"]`);
};

test.describe('product acceptance: authoring and Library', () => {
    test.describe.configure({mode: 'serial', timeout: 300_000});

    test('Script edit → Run → Save As → panel switch → Library reopen restores the saved source', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: () => wireText('unused')});
        const session = await startClosedBetaSession({modelServer: faux});
        const source = 'output result = compute eq("ok", "ok")\n';
        const automationName = 'acceptance-script';
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);

            await clickUi(session, SCRIPT_TAB);
            await fillUi(session, SCRIPT_SOURCE, source);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="test-run"]');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toMatch(/Completed/u);

            await clickUi(session, SCRIPT_TAB);
            expect(await uiValue(session, SCRIPT_SOURCE)).toBe(source);
            expect(await uiCount(session, `${SCRIPT_TAB} .rpa-tab-dirty`)).toBe(1);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="save-script"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="script-save-name"]', 'visible', 30_000);
            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="script-save-name"]', automationName);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="confirm-save-script-as"]');
            await expect.poll(async () => await uiCount(session, `${SCRIPT_TAB} .rpa-tab-dirty`), {timeout: 30_000}).toBe(0);

            await clickUi(session, CHAT_TAB);
            await openPaletteItem(session, `automation:${automationName}`);
            await expect.poll(async () => await uiValue(session, SCRIPT_SOURCE), {timeout: 30_000}).toBe(source);
            expect(await uiCount(session, `${SCRIPT_TAB} .rpa-tab-dirty`)).toBe(0);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('Build → apply to Script → Save As → Library Run → Run history is one real user journey', async () => {
        const fixture = await startFixtureServer();
        const source = 'output built = compute eq("built", "built")\n';
        const summary = 'Adds a deterministic built output.';
        const automationName = 'acceptance-build-automation';
        const faux = await startClosedBetaFauxModel({
            script: (ctx) => ctx.lastTool
                ? wireText('Done.')
                : wireTool('workbench.build.update_source', {
                    source,
                    semanticChangeSummary: summary,
                }),
        });
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-mode="build"]');
            await fillUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'Create a deterministic built output.');
            await pressUi(session, '#rpa-product-panel [data-rpa-product-composer]', 'Enter');

            await expect.poll(async () => await uiValue(session, SCRIPT_SOURCE), {timeout: 30_000}).toBe(source);
            expect(await uiCount(session, `${SCRIPT_TAB} .rpa-tab-dirty`)).toBe(1);
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-build-review-summary'), {timeout: 30_000}).toContain(summary);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="save-script"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="script-save-name"]', 'visible', 30_000);
            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="script-save-name"]', automationName);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="confirm-save-script-as"]');
            await expect.poll(async () => await uiCount(session, `${SCRIPT_TAB} .rpa-tab-dirty`), {timeout: 30_000}).toBe(0);

            await clickUi(session, CHAT_TAB);
            await openPaletteItem(session, `automation:${automationName}`);
            await expect.poll(async () => await uiValue(session, SCRIPT_SOURCE), {timeout: 30_000}).toBe(source);
            expect(await uiCount(session, `${SCRIPT_TAB} .rpa-tab-dirty`)).toBe(0);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="test-run"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="test-run"]');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 60_000}).toContain('Completed');

            expect(await uiCount(session, '#rpa-product-panel [data-rpa-product-tab^="run:"]')).toBe(1);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="restart-run"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="restart-run"]');
            await expect.poll(
                async () => await uiCount(session, '#rpa-product-panel [data-rpa-product-tab^="run:"]'),
                {timeout: 30_000},
            ).toBe(2);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 60_000}).toContain('Completed');

            await clickUi(session, CHAT_TAB);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-palette-item^="run:"]', 'visible', 30_000);
            await expect.poll(
                async () => await uiCount(session, '#rpa-product-panel [data-rpa-product-palette-item^="run:"]'),
                {timeout: 30_000},
            ).toBeGreaterThanOrEqual(2);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-palette-item^="run:"]');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('Completed');
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('live Run Restart stops the old Run and opens a distinct Run from the same frozen source', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        const source = 'wait 10000\noutput result = compute eq("live-restart", "live-restart")\n';
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);
            await clickUi(session, SCRIPT_TAB);
            await fillUi(session, SCRIPT_SOURCE, source);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="test-run"]');

            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('Running');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="restart-run"]', 'visible', 30_000);
            const beforeRunTabs = await uiAttributeValues(
                session,
                '#rpa-product-panel [data-rpa-product-tab^="run:"]',
                'data-rpa-product-tab',
            );
            expect(beforeRunTabs).toHaveLength(1);
            const originalRunTab = beforeRunTabs[0];
            expect(originalRunTab).toMatch(/^run:/u);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="restart-run"]');
            await expect.poll(
                async () => await uiCount(session, '#rpa-product-panel [data-rpa-product-tab^="run:"]'),
                {timeout: 30_000},
            ).toBe(2);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('Running');

            const afterRunTabs = await uiAttributeValues(
                session,
                '#rpa-product-panel [data-rpa-product-tab^="run:"]',
                'data-rpa-product-tab',
            );
            expect(afterRunTabs).toHaveLength(2);
            const restartedRunTab = afterRunTabs.find((value) => value !== originalRunTab);
            expect(restartedRunTab).toMatch(/^run:/u);

            // Restart is a replacement execution, not a mutation of Run
            // identity. The old Run remains inspectable and truthfully stopped.
            await clickUi(session, `#rpa-product-panel [data-rpa-product-tab="${String(originalRunTab)}"]`);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('Stopped');

            await clickUi(session, `#rpa-product-panel [data-rpa-product-tab="${String(restartedRunTab)}"]`);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 45_000}).toContain('Completed');
            expect(await uiText(session, BODY)).toContain('result: true');
        } finally {
            await session.close();
            await fixture.close();
        }
    });

    test('Teach demonstration → Save → Library resource → Replay reuses the recorded browser actions', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: () => wireText('unused')});
        const session = await startClosedBetaSession({modelServer: faux});
        const demonstrationName = 'acceptance-customer-demo';
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);

            await openPaletteItem(session, 'command:teach-procedure');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="teach-kind"][value="demonstration"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-field="teach-kind"][value="demonstration"]');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="start-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]', 'visible', 30_000);

            await fillUi(session, '#customerName', 'Recorded Customer');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="demonstration-name"]', 'visible', 30_000);
            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="demonstration-name"]', demonstrationName);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="save-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]', 'visible', 30_000);

            await fillUi(session, '#customerName', 'Before Replay');
            expect(await uiValue(session, '#customerName')).toBe('Before Replay');

            await openPaletteItem(session, `demonstration:${demonstrationName}`);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(demonstrationName);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="replay-demonstration"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="replay-demonstration"]');

            await expect.poll(async () => await uiValue(session, '#customerName'), {timeout: 60_000}).toBe('Recorded Customer');
            await expect.poll(async () => {
                const view = await session.product({verb: 'workspaceView'}) as {activity?: {kind?: string}};
                return view.activity?.kind;
            }, {timeout: 30_000}).toBe('idle');
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });
});
