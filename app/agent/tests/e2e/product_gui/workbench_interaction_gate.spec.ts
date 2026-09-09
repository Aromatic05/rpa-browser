import {expect, test} from '@playwright/test';
import {startFixtureServer} from '../../helpers/server';
import {
    startClosedBetaFauxModel,
    wireText,
    type ClosedBetaScript,
} from '../../helpers/product_closed_beta/faux_model_server';
import {startClosedBetaSession, type ClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    clickUi,
    dragUi,
    fillUi,
    pressBrowserKey,
    pressUi,
    rightClickUi,
    setBrowserViewport,
    startImeCompositionUi,
    uiCount,
    uiFocused,
    uiMetric,
    uiRect,
    uiText,
    uiValue,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const CUSTOMER_PROFILE = '/step_actions/customer_profile.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const COMPOSER = '#rpa-product-panel [data-rpa-product-composer]';
const PALETTE_FILTER = '#rpa-product-panel [data-rpa-product-field="palette-filter"]';
const SCRIPT_TAB = '#rpa-product-panel [data-rpa-product-tab="script"] .rpa-tab-activate';
const CHAT_TAB = '#rpa-product-panel [data-rpa-product-tab="chat"] .rpa-tab-activate';
const CHAT_TAB_ROOT = '#rpa-product-panel [data-rpa-product-tab="chat"]';
const RESIZE = '#rpa-product-panel [data-rpa-product-resize="true"]';
const CONTEXT_MENU = '#rpa-product-panel .rpa-context-menu';
const QUICK_OPEN_KEY = process.platform === 'darwin' ? 'Meta+P' : 'Control+P';

const openWorkbench = async (session: ClosedBetaSession): Promise<void> => {
    await waitForUi(session, PANEL, 'visible', 30_000);
};

test.describe('Phase 5 real Chromium Workbench interaction gate', () => {
    test.describe.configure({mode: 'serial', timeout: 180_000});

    test('focus, page shortcut ownership and IME composition survive a real streaming refresh', async () => {
        let releaseModel!: () => void;
        const modelGate = new Promise<void>((resolve) => {releaseModel = resolve;});
        const script: ClosedBetaScript = async () => {
            await modelGate;
            return wireText('PHASE5_STREAM_REFRESH_COMPLETE');
        };
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);

            const pageOwnsFocus = await session.evaluate<boolean>(`
                const input = document.querySelector('#customerName');
                if (!(input instanceof HTMLInputElement)) return false;
                input.focus();
                return document.activeElement === input;
            `);
            expect(pageOwnsFocus).toBe(true);
            await pressBrowserKey(session, QUICK_OPEN_KEY);
            await new Promise((resolve) => setTimeout(resolve, 100));
            expect(await uiCount(session, PALETTE_FILTER)).toBe(0);

            await clickUi(session, SCRIPT_TAB);
            expect(await uiFocused(session, SCRIPT_TAB)).toBe(true);
            await pressBrowserKey(session, QUICK_OPEN_KEY);
            await waitForUi(session, PALETTE_FILTER, 'visible', 15_000);
            await expect.poll(async () => await uiFocused(session, PALETTE_FILTER)).toBe(true);
            await pressBrowserKey(session, 'Escape');
            await waitForUi(session, PALETTE_FILTER, 'detached', 15_000);
            await expect.poll(async () => await uiFocused(session, SCRIPT_TAB)).toBe(true);

            await clickUi(session, CHAT_TAB);
            await fillUi(session, COMPOSER, 'start one streaming refresh');
            await pressUi(session, COMPOSER, 'Enter');
            await expect.poll(() => faux.requestCount(), {timeout: 20_000}).toBeGreaterThan(0);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="stop-chat-turn"]', 'visible', 30_000);
            await expect.poll(async () => await uiValue(session, COMPOSER)).toBe('');

            await startImeCompositionUi(session, COMPOSER, '日本');
            expect(await uiValue(session, COMPOSER)).toContain('日本');
            expect(await uiFocused(session, COMPOSER)).toBe(true);

            releaseModel();
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('PHASE5_STREAM_REFRESH_COMPLETE');
            expect(await uiValue(session, COMPOSER)).toContain('日本');
            expect(await uiFocused(session, COMPOSER)).toBe(true);
        } finally {
            releaseModel();
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('trusted resize drag, narrow viewport and native tab context menu keep geometry and focus ownership', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);
            await setBrowserViewport(session, 1000, 700);

            const before = await uiMetric(session, PANEL);
            await dragUi(session, RESIZE, -180);
            const draggedWidth = await expect.poll(async () => (await uiMetric(session, PANEL)).width).toBeGreaterThan(before.width + 100);
            void draggedWidth;
            const dragged = await uiMetric(session, PANEL);
            expect(dragged.width).toBeLessThanOrEqual(820);

            await clickUi(session, CHAT_TAB);
            expect(await uiFocused(session, CHAT_TAB)).toBe(true);
            await setBrowserViewport(session, 420, 320);
            await expect.poll(async () => (await uiRect(session, PANEL)).width).toBeLessThanOrEqual(420);
            const narrowPanel = await uiRect(session, PANEL);
            expect(narrowPanel.left).toBeGreaterThanOrEqual(0);
            expect(narrowPanel.right).toBeLessThanOrEqual(420);

            await rightClickUi(session, CHAT_TAB_ROOT);
            await waitForUi(session, CONTEXT_MENU, 'visible', 15_000);
            const menu = await uiRect(session, CONTEXT_MENU);
            expect(menu.left).toBeGreaterThanOrEqual(4);
            expect(menu.top).toBeGreaterThanOrEqual(4);
            expect(menu.right).toBeLessThanOrEqual(416);
            expect(menu.bottom).toBeLessThanOrEqual(316);
            await expect.poll(async () => await uiFocused(session, `${CONTEXT_MENU} .rpa-context-menu-item:nth-child(1)`)).toBe(true);
            await pressBrowserKey(session, 'ArrowDown');
            await expect.poll(async () => await uiFocused(session, `${CONTEXT_MENU} .rpa-context-menu-item:nth-child(2)`)).toBe(true);
            await pressBrowserKey(session, 'Escape');
            await waitForUi(session, CONTEXT_MENU, 'detached', 15_000);
            await expect.poll(async () => await uiFocused(session, CHAT_TAB)).toBe(true);

            await setBrowserViewport(session, 1000, 700);
            await expect.poll(async () => (await uiMetric(session, PANEL)).width).toBeGreaterThan(420);
            const restored = await uiMetric(session, PANEL);
            expect(Math.abs(restored.width - dragged.width)).toBeLessThan(2);
        } finally {
            await session.close();
            await fixture.close();
        }
    });
});
