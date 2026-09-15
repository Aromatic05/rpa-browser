import {expect, test} from '@playwright/test';
import {startFixtureServer} from '../../helpers/server';
import {startClosedBetaSession, type ClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {clickUi, fillUi, uiText, waitForUi} from '../../helpers/product_closed_beta/product_ui';
import type {StepUnion} from '@rpa/script/steps';

const MENU_PAGE = '/menu-replay.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const TARGET = '#replayFailureTarget';

const step = <T extends StepUnion['name']>(
    id: string,
    name: T,
    args: Extract<StepUnion, {name: T}>['args'],
): Extract<StepUnion, {name: T}> => ({id, name, args} as Extract<StepUnion, {name: T}>);

const mustRun = async (session: ClosedBetaSession, value: StepUnion): Promise<unknown> => {
    const result = await session.runStep(value);
    expect(result.ok, JSON.stringify(result.error ?? {})).toBe(true);
    return result.data;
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

test.describe('product acceptance: Replay failure', () => {
    test.describe.configure({mode: 'serial', timeout: 180_000});

    test('failed Demonstration Replay is visible, terminal, and leaves the workspace usable', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        const demonstrationName = 'acceptance-replay-failure';
        try {
            await session.openTab(`${fixture.baseURL}${MENU_PAGE}`);
            await waitForUi(session, PANEL, 'visible', 30_000);

            await openPaletteItem(session, 'command:teach-procedure');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-field="teach-kind"][value="demonstration"]');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="start-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]', 'visible', 30_000);

            await mustRun(session, step('seed-replay-failure-target', 'browser.evaluate', {
                expression: `document.body.insertAdjacentHTML('beforeend', '<button id="replayFailureTarget">Replay target</button>'); return true;`,
            }));
            await clickUi(session, TARGET);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="demonstration-name"]', 'visible', 30_000);
            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="demonstration-name"]', demonstrationName);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="save-teach"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]', 'visible', 30_000);

            await mustRun(session, step('remove-replay-failure-target', 'browser.evaluate', {
                expression: `document.querySelector('${TARGET}')?.remove(); return document.querySelector('${TARGET}') === null;`,
            }));

            await openPaletteItem(session, `demonstration:${demonstrationName}`);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="replay-demonstration"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="replay-demonstration"]');

            await expect.poll(async () => await uiText(session, BODY), {timeout: 60_000})
                .toMatch(/(failed|not found|selector|target|element)/iu);
            await expect.poll(async () => {
                const view = await session.product({verb: 'workspaceView'}) as {activity?: {kind?: string}};
                return view.activity?.kind;
            }, {timeout: 30_000}).toBe('idle');
            expect(await uiText(session, BODY)).not.toContain('Starting replay…');

            await mustRun(session, step('post-replay-failure-click', 'browser.click', {selector: 'a[href="#five"]'}));
            expect(await mustRun(session, step('post-replay-failure-state', 'browser.evaluate', {
                expression: 'return document.body.dataset.clicked || "";',
            }))).toBe('Orders');
        } finally {
            await session.close();
            await fixture.close();
        }
    });
});
