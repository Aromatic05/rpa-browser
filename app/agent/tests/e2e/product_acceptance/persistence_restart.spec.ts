import {expect, test} from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {startFixtureServer} from '../../helpers/server';
import {startClosedBetaFauxModel, wireText} from '../../helpers/product_closed_beta/faux_model_server';
import {startClosedBetaSession, type ClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    clickUi,
    fillUi,
    pressUi,
    uiCount,
    uiText,
    uiValue,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const CUSTOMER_PROFILE = '/step_actions/customer_profile.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const COMPOSER = '#rpa-product-panel [data-rpa-product-composer]';
const CHAT_TAB = '#rpa-product-panel [data-rpa-product-tab="chat"]';
const SCRIPT_TAB = '#rpa-product-panel [data-rpa-product-tab="script"]';
const SCRIPT_SOURCE = '#rpa-product-panel [data-rpa-product-field="script-source"]';

type RunHistoryReply = Readonly<{
    items?: readonly Readonly<{runId?: string; status?: string}>[];
}>;

const openWorkbench = async (session: ClosedBetaSession, url: string): Promise<void> => {
    await session.openTab(url);
    await waitForUi(session, PANEL, 'visible', 30_000);
};

const openPaletteItem = async (session: ClosedBetaSession, key: string): Promise<void> => {
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
    await waitForUi(session, `#rpa-product-panel [data-rpa-product-palette-item="${key}"]`, 'visible', 30_000);
    await clickUi(session, `#rpa-product-panel [data-rpa-product-palette-item="${key}"]`);
};

test.describe('product acceptance: process restart persistence', () => {
    test.describe.configure({mode: 'serial', timeout: 300_000});

    test('real process restart restores durable Chat, Automation and Run history without ghost activity', async () => {
        const durableRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-acceptance-restart-'));
        const userDataDir = path.join(durableRoot, 'user-data');
        const workflowRoot = path.join(durableRoot, 'workflow');
        const sessionStorageRoot = path.join(durableRoot, 'sessions');
        const fixture = await startFixtureServer();
        const chatMarker = 'conversation survived process restart';
        const faux = await startClosedBetaFauxModel({script: () => wireText(chatMarker)});
        const options = {modelServer: faux, userDataDir, workflowRoot, sessionStorageRoot};
        const url = `${fixture.baseURL}${CUSTOMER_PROFILE}`;
        const source = 'output result = compute eq("restart", "restart")\n';
        const automationName = 'restart-automation';
        let first: ClosedBetaSession | null = null;
        let second: ClosedBetaSession | null = null;
        try {
            first = await startClosedBetaSession(options);
            await openWorkbench(first, url);

            await fillUi(first, COMPOSER, 'persist this chat across a real process restart');
            await pressUi(first, COMPOSER, 'Enter');
            await expect.poll(async () => await uiText(first as ClosedBetaSession, BODY), {timeout: 30_000}).toContain(chatMarker);

            await clickUi(first, SCRIPT_TAB);
            await fillUi(first, SCRIPT_SOURCE, source);
            await clickUi(first, '#rpa-product-panel [data-rpa-product-action="test-run"]');
            await expect.poll(async () => await uiText(first as ClosedBetaSession, BODY), {timeout: 30_000}).toContain('Completed');
            const history = await first.product({verb: 'runHistory', limit: 25}) as RunHistoryReply;
            const runId = history.items?.find((item) => item.status === 'completed')?.runId;
            expect(runId).toBeTruthy();

            await clickUi(first, SCRIPT_TAB);
            await clickUi(first, '#rpa-product-panel [data-rpa-product-action="save-script"]');
            await waitForUi(first, '#rpa-product-panel [data-rpa-product-field="script-save-name"]', 'visible', 30_000);
            await fillUi(first, '#rpa-product-panel [data-rpa-product-field="script-save-name"]', automationName);
            await clickUi(first, '#rpa-product-panel [data-rpa-product-action="confirm-save-script-as"]');
            await expect.poll(async () => await uiCount(first as ClosedBetaSession, `${SCRIPT_TAB} .rpa-tab-dirty`), {timeout: 30_000}).toBe(0);

            await first.close();
            first = null;

            second = await startClosedBetaSession(options);
            await openWorkbench(second, url);
            await expect.poll(async () => {
                const view = await (second as ClosedBetaSession).product({verb: 'workspaceView'}) as {activity?: {kind?: string}};
                return view.activity?.kind;
            }, {timeout: 30_000}).toBe('idle');

            await clickUi(second, CHAT_TAB);
            await expect.poll(async () => await uiText(second as ClosedBetaSession, BODY), {timeout: 30_000}).toContain(chatMarker);
            expect(await uiCount(second, '#rpa-product-panel [data-rpa-product-action="stop-chat-turn"]')).toBe(0);
            expect(await uiCount(second, '#rpa-product-panel [data-rpa-product-action="resume-chat-turn"]')).toBe(0);

            await openPaletteItem(second, `automation:${automationName}`);
            await expect.poll(async () => await uiValue(second as ClosedBetaSession, SCRIPT_SOURCE), {timeout: 30_000}).toBe(source);

            await openPaletteItem(second, `run:${String(runId)}`);
            await expect.poll(async () => await uiText(second as ClosedBetaSession, BODY), {timeout: 30_000}).toContain('Completed');
        } finally {
            if (first) {await first.close();}
            if (second) {await second.close();}
            await faux.close();
            await fixture.close();
            await fs.rm(durableRoot, {recursive: true, force: true});
        }
    });
});
