import {expect, test} from '@playwright/test';
import {startFixtureServer} from '../../helpers/server';
import {
    startClosedBetaFauxModel,
    wireText,
    wireTool,
    type ClosedBetaScript,
} from '../../helpers/product_closed_beta/faux_model_server';
import {startClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    clickUi,
    fillUi,
    pressUi,
    uiAttribute,
    uiText,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const CUSTOMER_PROFILE = '/step_actions/customer_profile.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const COMPOSER = '#rpa-product-panel [data-rpa-product-composer]';
const SEND = '#rpa-product-panel [data-rpa-product-action="send"]';
const STOP = '#rpa-product-panel [data-rpa-product-action="stop-chat-turn"]';
const PAUSE = '#rpa-product-panel [data-rpa-product-action="pause-chat-turn"]';
const RESUME = '#rpa-product-panel [data-rpa-product-action="resume-chat-turn"]';

test.describe('product acceptance: execution lifecycle', () => {
    test.describe.configure({mode: 'serial', timeout: 300_000});

    test('running → pause → resume → stop leaves the same Chat usable for a later turn', async () => {
        let releaseFirst!: () => void;
        let releaseSecond!: () => void;
        const firstGate = new Promise<void>((resolve) => {releaseFirst = resolve;});
        const secondGate = new Promise<void>((resolve) => {releaseSecond = resolve;});
        const script: ClosedBetaScript = async (ctx) => {
            if (ctx.lastUser.includes('after stop')) {
                return wireText('continued after stop');
            }
            if (ctx.requestNumber === 1) {
                await firstGate;
                return wireTool('browser.snapshot', {});
            }
            if (ctx.requestNumber === 2) {
                await secondGate;
                return wireText('should be cancelled before this is committed');
            }
            return wireText('unexpected extra turn');
        };
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await waitForUi(session, PANEL, 'visible', 30_000);

            await fillUi(session, COMPOSER, 'run until I pause and stop this turn');
            await pressUi(session, COMPOSER, 'Enter');
            await expect.poll(() => faux.requestCount(), {timeout: 20_000}).toBeGreaterThan(0);
            await waitForUi(session, PAUSE, 'visible', 30_000);
            await waitForUi(session, STOP, 'visible', 30_000);

            await clickUi(session, PAUSE);
            releaseFirst();
            await waitForUi(session, RESUME, 'visible', 30_000);
            expect(await uiText(session, BODY)).toContain('Paused');

            await clickUi(session, RESUME);
            await waitForUi(session, STOP, 'visible', 30_000);
            await expect.poll(() => faux.requestCount(), {timeout: 30_000}).toBeGreaterThanOrEqual(2);
            await clickUi(session, STOP);
            releaseSecond();
            await expect.poll(async () => {
                const view = await session.product({verb: 'workspaceView'}) as {activity?: {kind?: string}};
                return view.activity?.kind;
            }, {timeout: 30_000}).toBe('idle');
            await waitForUi(session, SEND, 'visible', 30_000);
            await fillUi(session, COMPOSER, 'after stop continue in this same chat');
            await expect.poll(async () => await uiAttribute(session, SEND, 'disabled'), {timeout: 30_000}).toBeNull();
            await pressUi(session, COMPOSER, 'Enter');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('continued after stop');
            await waitForUi(session, SEND, 'visible', 30_000);
            expect(await uiText(session, BODY)).toContain('after stop continue in this same chat');
        } finally {
            releaseFirst();
            releaseSecond();
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('a healthy Chat can complete more than the former turn limit without a max-turn stop', async () => {
        const TOOL_TURNS = 96;
        const script: ClosedBetaScript = (ctx) =>
            ctx.requestNumber <= TOOL_TURNS
                ? wireTool('browser.list_tabs', {})
                : wireText(`completed after ${String(TOOL_TURNS)} browser reads`);
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await waitForUi(session, PANEL, 'visible', 30_000);

            await fillUi(session, COMPOSER, 'exercise a long healthy tool sequence');
            await pressUi(session, COMPOSER, 'Enter');

            await expect.poll(async () => await uiText(session, BODY), {timeout: 180_000})
                .toContain(`completed after ${String(TOOL_TURNS)} browser reads`);
            await waitForUi(session, SEND, 'visible', 30_000);
            expect(faux.toolResultLog.filter((entry) => entry.name === 'browser.list_tabs')).toHaveLength(TOOL_TURNS);
            expect(faux.requestCount()).toBe(TOOL_TURNS + 1);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });
});
