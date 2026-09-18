import {expect, test} from '@playwright/test';
import {createHash} from 'node:crypto';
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
const SCRIPT_SOURCE = '#rpa-product-panel [data-rpa-product-field="script-source"]';
const CHAT_TAB = '#rpa-product-panel [data-rpa-product-tab="chat"] .rpa-tab-activate';
const CHAT_TAB_ROOT = '#rpa-product-panel [data-rpa-product-tab="chat"]';
const RESIZE = '#rpa-product-panel [data-rpa-product-resize="true"]';
const CONTEXT_MENU = '#rpa-product-panel .rpa-context-menu';
const QUICK_OPEN_KEY = process.platform === 'darwin' ? 'Meta+P' : 'Control+P';

type RunStartReply = Readonly<{
    status?: string;
    run?: Readonly<{runId?: string}>;
}>;

type RunGetReply = Readonly<{status?: string}> | null;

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

    test('a focused Script Problems row survives real language and validation refreshes', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);
            await clickUi(session, SCRIPT_TAB);
            await fillUi(session, SCRIPT_SOURCE, 'let bare = input.value');

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="editor-problems"]');
            const problem = '#rpa-product-panel [data-rpa-product-action="editor-problem:0"]';
            await waitForUi(session, problem, 'visible', 30_000);
            const problemText = await uiText(session, problem);
            await pressUi(session, problem, 'Shift');
            await expect.poll(async () => await uiFocused(session, problem)).toBe(true);

            // Tree-sitter publishes first; authoritative Program validation is
            // debounced behind it. Keep the row focused while both settle.
            await new Promise((resolve) => setTimeout(resolve, 900));
            await expect.poll(async () => await uiText(session, problem), {timeout: 30_000}).toBe(problemText);
            await expect.poll(async () => await uiFocused(session, problem), {timeout: 30_000}).toBe(true);
        } finally {
            await session.close();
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

    test('a focused Formal Run Program node survives a real backend streaming update', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        let runId: string | undefined;
        try {
            const source = 'output first = input.value\noutput second = input.value\n';
            const started = await session.product({
                verb: 'runStartSource',
                source,
                sourceHash: `sha256:${createHash('sha256').update(source, 'utf8').digest('hex')}`,
                input: {value: 3},
                breakpoints: [{line: 2}],
            }) as RunStartReply;
            expect(started.status).toBe('started');
            runId = started.run?.runId;
            expect(runId).toBeTruthy();

            await expect.poll(async () => {
                const run = await session.product({verb: 'runGet', runId: String(runId)}) as RunGetReply;
                return run?.status ?? 'missing';
            }, {timeout: 30_000}).toBe('paused');

            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);
            const runTab = `#rpa-product-panel [data-rpa-product-tab="run:${String(runId)}"] .rpa-tab-activate`;
            await waitForUi(session, runTab, 'visible', 30_000);
            await clickUi(session, runTab);

            const selectedProgramNode = '#rpa-product-panel .rpa-run-program-node[aria-selected="true"]';
            await waitForUi(session, selectedProgramNode, 'visible', 30_000);
            await pressUi(session, selectedProgramNode, 'Enter');
            await expect.poll(async () => await uiFocused(session, selectedProgramNode)).toBe(true);
            const selectedProgramLabel = await uiText(session, selectedProgramNode);

            await session.product({verb: 'runStop', runId: String(runId), reason: 'interaction focus regression gate'});
            await expect.poll(async () => {
                const run = await session.product({verb: 'runGet', runId: String(runId)}) as RunGetReply;
                return run?.status ?? 'missing';
            }, {timeout: 30_000}).toBe('stopped');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain('Stopped');
            await expect.poll(async () => await uiCount(session, selectedProgramNode), {timeout: 30_000}).toBe(1);
            await expect.poll(async () => await uiText(session, selectedProgramNode), {timeout: 30_000}).toBe(selectedProgramLabel);
            await expect.poll(async () => await uiFocused(session, selectedProgramNode), {timeout: 30_000}).toBe(true);
        } finally {
            if (runId) {
                const run = await session.product({verb: 'runGet', runId}).catch(() => null) as RunGetReply;
                if (run?.status === 'paused' || run?.status === 'running') {
                    await session.product({verb: 'runStop', runId}).catch(() => undefined);
                }
            }
            await session.close();
            await fixture.close();
        }
    });
});
