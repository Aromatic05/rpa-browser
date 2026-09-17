import {expect, test} from '@playwright/test';
import {createHash} from 'node:crypto';
import {startFixtureServer} from '../../helpers/server';
import {startClosedBetaFauxModel, wireText} from '../../helpers/product_closed_beta/faux_model_server';
import {startClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    clickUi,
    fillUi,
    pressUi,
    reloadBrowserPage,
    selectUiByIndex,
    uiCount,
    uiSelectedIndex,
    uiText,
    uiValue,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const CUSTOMER_PROFILE = '/step_actions/customer_profile.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const SCRIPT_TAB = '#rpa-product-panel [data-rpa-product-tab="script"]';
const CHAT_TAB = '#rpa-product-panel [data-rpa-product-tab="chat"]';
const SCRIPT_SOURCE = '#rpa-product-panel [data-rpa-product-field="script-source"]';
const COMPOSER = '#rpa-product-panel [data-rpa-product-composer]';
const CHAT_SELECT = '#rpa-product-panel .rpa-chat-select';

type RunHistoryReply = Readonly<{
    items?: readonly Readonly<{
        runId?: string;
        status?: string;
    }>[];
}>;

type RunStartReply = Readonly<{
    status?: string;
    run?: Readonly<{runId?: string; status?: string}>;
    runId?: string;
}>;

type RunGetReply = Readonly<{runId?: string; status?: string}> | null;

const waitForTerminalRun = async (session: ReturnType<typeof startClosedBetaSession> extends Promise<infer T> ? T : never, runId: string): Promise<void> => {
    await expect.poll(async () => {
        const run = await session.product({verb: 'runGet', runId}) as RunGetReply;
        return run?.status ?? 'missing';
    }, {timeout: 30_000}).toMatch(/^(completed|failed|cancelled)$/u);
};

test.describe('Phase 5 Workbench reload and scaling browser gate', () => {
    test.describe.configure({mode: 'serial', timeout: 180_000});

    test('real page reload restores Chat presentation while terminal Run is reopened from bounded history', async () => {
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script: () => wireText('unused')});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await waitForUi(session, PANEL, 'visible', 30_000);

            await clickUi(session, SCRIPT_TAB);
            const source = 'output result = compute eq("reload", "reload")\n';
            await fillUi(session, SCRIPT_SOURCE, source);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="test-run"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="test-run"]');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('Completed');

            const history = await session.product({verb: 'runHistory', limit: 25}) as RunHistoryReply;
            const runId = history.items?.find((item) => item.status === 'completed')?.runId;
            expect(runId).toBeTruthy();

            // Build a dense real history. Each source has a distinct frozen
            // revision, so these are real Runs rather than duplicate-start
            // responses. The backend query below remains independently bounded.
            const seededRunCount = 29;
            for (let index = 0; index < seededRunCount; index += 1) {
                const seededSource = `output result = compute eq("phase5-${String(index)}", "phase5-${String(index)}")\n`;
                const seeded = await session.product({
                    verb: 'runStartSource',
                    source: seededSource,
                    sourceHash: `sha256:${createHash('sha256').update(seededSource, 'utf8').digest('hex')}`,
                }) as RunStartReply;
                expect(seeded.status).toBe('started');
                const seededRunId = seeded.run?.runId;
                expect(seededRunId).toBeTruthy();
                await waitForTerminalRun(session, String(seededRunId));
            }
            const boundedHistory = await session.product({verb: 'runHistory', limit: 25}) as RunHistoryReply;
            expect(boundedHistory.items).toHaveLength(25);
            const recentRunId = boundedHistory.items?.[0]?.runId;
            expect(recentRunId).toBeTruthy();

            await clickUi(session, CHAT_TAB);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="new-chat"]');
            await expect.poll(async () => await uiCount(session, `${CHAT_SELECT} option`), {timeout: 30_000}).toBe(2);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="rename-chat"]');
            await fillUi(session, '#rpa-product-panel .rpa-chat-rename-input', 'Reload secondary');
            await pressUi(session, '#rpa-product-panel .rpa-chat-rename-input', 'Enter');
            await expect.poll(async () => await uiText(session, `${CHAT_SELECT} option:checked`), {timeout: 30_000}).toContain('Reload secondary');
            await fillUi(session, COMPOSER, 'draft survives real page reload');
            expect(await uiValue(session, COMPOSER)).toBe('draft survives real page reload');

            // Presentation write ordering is covered deterministically by the
            // controller suite; this delay only lets extension storage settle
            // before the browser performs a genuine navigation/remount.
            await new Promise((resolve) => setTimeout(resolve, 250));
            await reloadBrowserPage(session);
            await waitForUi(session, PANEL, 'visible', 30_000);

            expect(await uiCount(session, `#rpa-product-panel [data-rpa-product-tab="run:${String(runId)}"]`)).toBe(0);
            await expect.poll(async () => await uiCount(session, `${CHAT_SELECT} option`), {timeout: 30_000}).toBe(2);
            await expect.poll(async () => await uiText(session, `${CHAT_SELECT} option:checked`), {timeout: 30_000}).toContain('Reload secondary');
            await expect.poll(async () => await uiValue(session, COMPOSER), {timeout: 30_000}).toBe('draft survives real page reload');

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="palette-filter"]', 'visible', 15_000);
            await expect.poll(
                async () => await uiCount(session, '#rpa-product-panel [data-rpa-product-palette-item^="run:"]'),
                {timeout: 30_000},
            ).toBe(seededRunCount + 1);
            const historicalRun = `#rpa-product-panel [data-rpa-product-palette-item="run:${String(recentRunId)}"]`;
            await waitForUi(session, historicalRun, 'visible', 30_000);
            await clickUi(session, historicalRun);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('Completed');
            expect(await uiCount(session, `#rpa-product-panel [data-rpa-product-tab="run:${String(recentRunId)}"]`)).toBe(1);

            await clickUi(session, CHAT_TAB);
            await waitForUi(session, CHAT_SELECT, 'visible', 15_000);
            const restoredIndex = await uiSelectedIndex(session, CHAT_SELECT);
            expect(restoredIndex).toBeGreaterThanOrEqual(0);
            const otherIndex = restoredIndex === 0 ? 1 : 0;
            await selectUiByIndex(session, CHAT_SELECT, otherIndex);
            await selectUiByIndex(session, CHAT_SELECT, restoredIndex);
            expect(await uiValue(session, COMPOSER)).toBe('draft survives real page reload');
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });
});
