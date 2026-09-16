import {expect, test} from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {startFixtureServer} from '../../helpers/server';
import {parseProgramOutcome, startClosedBetaFauxModel, wireText, wireTool} from '../../helpers/product_closed_beta/faux_model_server';
import {buildCheckpointFormRule, saveEntityRule} from '../../helpers/product_closed_beta/entity_rules';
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
const CHECKPOINT_PAGE = '/checkpoint_recorder.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const COMPOSER = '#rpa-product-panel [data-rpa-product-composer]';
const CHAT_TAB = '#rpa-product-panel [data-rpa-product-tab="chat"]';
const SCRIPT_TAB = '#rpa-product-panel [data-rpa-product-tab="script"]';
const SCRIPT_SOURCE = '#rpa-product-panel [data-rpa-product-field="script-source"]';

const RESTART_APPROVAL_SOURCE = [
    'use entity_rules "restart-approval" as o',
    'fill o.ordersQuery.orderNo with input.orderNo',
    'click o.ordersQuery.query',
    'output ok = input.ok',
].join('\n');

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
        const changedSource = 'output result = compute eq("restart", "changed")\n';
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

            // Deliberately advance the saved Automation after the original Run.
            // Historical Restart must still execute the original frozen launch
            // spec, not reload this newer source revision.
            await fillUi(first, SCRIPT_SOURCE, changedSource);
            await expect.poll(async () => await uiCount(first as ClosedBetaSession, `${SCRIPT_TAB} .rpa-tab-dirty`), {timeout: 30_000}).toBe(1);
            await clickUi(first, '#rpa-product-panel [data-rpa-product-action="save-script"]');
            await expect.poll(async () => {
                const dirty = await uiCount(first as ClosedBetaSession, `${SCRIPT_TAB} .rpa-tab-dirty`);
                if (dirty === 0) {return 'saved';}
                const notice = await uiText(first as ClosedBetaSession, '#rpa-product-panel .rpa-editor-global-diagnostics');
                return `dirty:${String(dirty)} notice:${notice}`;
            }, {timeout: 30_000}).toBe('saved');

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
            await expect.poll(async () => await uiValue(second as ClosedBetaSession, SCRIPT_SOURCE), {timeout: 30_000}).toBe(changedSource);

            await openPaletteItem(second, `run:${String(runId)}`);
            await expect.poll(async () => await uiText(second as ClosedBetaSession, BODY), {timeout: 30_000}).toContain('Completed');
            expect(await uiText(second, BODY)).toContain('result: true');
            expect(await uiCount(second, `#rpa-product-panel [data-rpa-product-tab="run:${String(runId)}"]`)).toBe(1);

            await waitForUi(second, '#rpa-product-panel [data-rpa-product-action="restart-run"]', 'visible', 30_000);
            await clickUi(second, '#rpa-product-panel [data-rpa-product-action="restart-run"]');
            await expect.poll(
                async () => await uiCount(second as ClosedBetaSession, '#rpa-product-panel [data-rpa-product-tab^="run:"]'),
                {timeout: 30_000},
            ).toBe(2);
            await expect.poll(async () => await uiText(second as ClosedBetaSession, BODY), {timeout: 60_000}).toContain('Completed');
            expect(await uiText(second, BODY)).toContain('result: true');
            expect(await uiText(second, BODY)).not.toContain('result: false');
            expect(await uiCount(second, `#rpa-product-panel [data-rpa-product-tab="run:${String(runId)}"]`)).toBe(1);
        } finally {
            if (first) {await first.close();}
            if (second) {await second.close();}
            await faux.close();
            await fixture.close();
            await fs.rm(durableRoot, {recursive: true, force: true});
        }
    });

    test('process restart turns an in-flight Chat into a truthful interrupted turn and the next turn remains usable', async () => {
        const durableRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-acceptance-restart-active-chat-'));
        const userDataDir = path.join(durableRoot, 'user-data');
        const workflowRoot = path.join(durableRoot, 'workflow');
        const sessionStorageRoot = path.join(durableRoot, 'sessions');
        const fixture = await startFixtureServer();
        let releaseFirst!: () => void;
        const firstGate = new Promise<void>((resolve) => {releaseFirst = resolve;});
        const faux = await startClosedBetaFauxModel({
            script: async (ctx) => {
                if (ctx.requestNumber === 1) {
                    await firstGate;
                    return wireText('late response from the terminated process');
                }
                return wireText('fresh response after restart');
            },
        });
        const options = {modelServer: faux, userDataDir, workflowRoot, sessionStorageRoot};
        const url = `${fixture.baseURL}${CUSTOMER_PROFILE}`;
        let first: ClosedBetaSession | null = null;
        let second: ClosedBetaSession | null = null;
        try {
            first = await startClosedBetaSession(options);
            await openWorkbench(first, url);
            await fillUi(first, COMPOSER, 'keep this turn running across a process restart');
            await pressUi(first, COMPOSER, 'Enter');
            await expect.poll(() => faux.requestCount(), {timeout: 30_000}).toBe(1);
            await waitForUi(first, '#rpa-product-panel [data-rpa-product-action="stop-chat-turn"]', 'visible', 30_000);

            await first.close();
            first = null;
            releaseFirst();

            second = await startClosedBetaSession(options);
            await openWorkbench(second, url);
            await clickUi(second, CHAT_TAB);
            await expect.poll(async () => await uiText(second as ClosedBetaSession, BODY), {timeout: 30_000}).toMatch(/interrupted/i);
            expect(await uiCount(second, '#rpa-product-panel [data-rpa-product-action="stop-chat-turn"]')).toBe(0);
            expect(await uiCount(second, '#rpa-product-panel [data-rpa-product-action="resume-chat-turn"]')).toBe(0);
            await expect.poll(async () => {
                const view = await (second as ClosedBetaSession).product({verb: 'workspaceView'}) as {activity?: {kind?: string}};
                return view.activity?.kind;
            }, {timeout: 30_000}).toBe('idle');

            await fillUi(second, COMPOSER, 'continue with a fresh turn after restart');
            await pressUi(second, COMPOSER, 'Enter');
            await expect.poll(async () => await uiText(second as ClosedBetaSession, BODY), {timeout: 30_000}).toContain('fresh response after restart');
        } finally {
            releaseFirst();
            if (first) {await first.close();}
            if (second) {await second.close();}
            await faux.close();
            await fixture.close();
            await fs.rm(durableRoot, {recursive: true, force: true});
        }
    });

    test('process restart with a lost browser World interrupts a paused approval safely and leaves the Chat usable', async () => {
        const durableRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rpa-acceptance-restart-approval-'));
        const userDataDir = path.join(durableRoot, 'user-data');
        const workflowRoot = path.join(durableRoot, 'workflow');
        const sessionStorageRoot = path.join(durableRoot, 'sessions');
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({
            script: (ctx) => {
                if (ctx.lastUser.includes('fresh turn after interrupted approval')) {
                    return wireText('fresh response after interrupted approval');
                }
                const last = ctx.lastTool;
                if (!last) {return wireTool('browser.snapshot', {});}
                if (last.toolName === 'browser.snapshot') {
                    return wireTool('agent.execute_program', {
                        source: RESTART_APPROVAL_SOURCE,
                        input: {orderNo: 'SO-RESTART', ok: true},
                    });
                }
                const outcome = parseProgramOutcome(last.text);
                if (last.toolName === 'agent.execute_program' && outcome?.pause?.reason === 'barrier') {
                    return wireText('awaiting approval');
                }
                return wireText('approval completed after restart');
            },
        });
        const options = {modelServer: faux, userDataDir, workflowRoot, sessionStorageRoot};
        const url = `${fixture.baseURL}${CHECKPOINT_PAGE}`;
        let first: ClosedBetaSession | null = null;
        let second: ClosedBetaSession | null = null;
        try {
            first = await startClosedBetaSession(options);
            await saveEntityRule(first, buildCheckpointFormRule({
                profileName: 'restart-approval',
                fieldEffect: 'reversible',
                actionEffect: 'irreversible',
            }));
            await openWorkbench(first, url);
            await fillUi(first, COMPOSER, 'run the irreversible order query and wait for my approval');
            await pressUi(first, COMPOSER, 'Enter');
            await waitForUi(first, '#rpa-product-panel [data-rpa-product-action="open-interaction-confirmation"]', 'visible', 90_000);
            expect(await first.evaluate<string>('return document.body.dataset.queryCount || "";')).toBe('');
            const before = await first.product({verb: 'workspaceView'}) as {
                activeTask?: {taskId?: string; status?: string; resumable?: boolean};
            };
            expect(before.activeTask?.status).toBe('waiting_for_user');
            expect(before.activeTask?.resumable).toBe(true);
            const taskId = before.activeTask?.taskId;
            expect(taskId).toBeTruthy();

            await first.close();
            first = null;

            second = await startClosedBetaSession(options);
            await openWorkbench(second, url);
            await clickUi(second, CHAT_TAB);
            const interrupted = await second.product({verb: 'taskView', taskId: String(taskId)}) as {
                status?: string;
                resumable?: boolean;
                error?: {code?: string; message?: string};
            };
            expect(interrupted.status).toBe('interrupted');
            expect(interrupted.resumable).toBe(false);
            expect(interrupted.error?.code).toBe('ERR_CONTINUATION_WORLD_CONFLICT');
            expect(interrupted.error?.message).toMatch(/WorldView.*persisted continuation pause/i);
            expect(await second.evaluate<string>('return document.body.dataset.queryCount || "";')).toBe('');
            expect(await second.evaluate<string>('return document.querySelector("#query-result")?.textContent || "";')).not.toContain('SO-RESTART');
            expect(await uiCount(second, '#rpa-product-panel [data-rpa-product-action="open-interaction-confirmation"]')).toBe(0);
            await expect.poll(async () => {
                const view = await (second as ClosedBetaSession).product({verb: 'workspaceView'}) as {activity?: {kind?: string}};
                return view.activity?.kind;
            }, {timeout: 30_000}).toBe('idle');

            await fillUi(second, COMPOSER, 'fresh turn after interrupted approval');
            await pressUi(second, COMPOSER, 'Enter');
            await expect.poll(async () => await uiText(second as ClosedBetaSession, BODY), {timeout: 30_000})
                .toContain('fresh response after interrupted approval');
        } finally {
            if (first) {await first.close();}
            if (second) {await second.close();}
            await faux.close();
            await fixture.close();
            await fs.rm(durableRoot, {recursive: true, force: true});
        }
    });
});
