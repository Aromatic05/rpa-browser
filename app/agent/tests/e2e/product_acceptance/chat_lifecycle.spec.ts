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
const COMPOSER = '#rpa-product-panel [data-rpa-product-composer]';
const CHAT_SELECT = '#rpa-product-panel .rpa-chat-select';
const FIRST_PROMPT = 'read the customer profile once';
const SECOND_PROMPT = 'read the customer profile again';
const FIRST_REPLY = 'first chat turn finished';
const SECOND_REPLY = 'second chat turn finished';
const BRANCH_PROMPT = 'branch and edit this message';
const BRANCH_REPLY = 'original branch reply';
const EDITED_BRANCH_PROMPT = 'edited branch message';
const EDITED_BRANCH_REPLY = 'edited branch reply';
const REGENERATED_BRANCH_REPLY = 'regenerated branch reply';

const openWorkbench = async (session: Awaited<ReturnType<typeof startClosedBetaSession>>): Promise<void> => {
    await waitForUi(session, PANEL, 'visible', 30_000);
};

const sendChatTurn = async (
    session: Awaited<ReturnType<typeof startClosedBetaSession>>,
    prompt: string,
    reply: string,
    expectedReadCount: number,
    readCount: () => number,
): Promise<void> => {
    await fillUi(session, COMPOSER, prompt);
    await pressUi(session, COMPOSER, 'Enter');
    await expect.poll(
        readCount,
        {timeout: 30_000, message: `expected browser.snapshot read #${expectedReadCount}`},
    ).toBe(expectedReadCount);
    await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(reply);
    await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="send"]', 'visible', 30_000);
};

test.describe('Product Acceptance Chat lifecycle', () => {
    test.describe.configure({mode: 'serial', timeout: 180_000});

    test('browser reads and conversations survive turns and Chat switching', async () => {
        let snapshotCallsIssued = 0;
        const script: ClosedBetaScript = (ctx) => {
            const hasBrowserSnapshot = ctx.rawTools.some((tool) => {
                if (!tool || typeof tool !== 'object') return false;
                const fn = (tool as {function?: {name?: unknown}}).function;
                return fn?.name === 'browser.snapshot';
            });
            if (!hasBrowserSnapshot) {
                throw new Error('browser.snapshot was not projected to the faux model');
            }

            const lastMessage = ctx.messages[ctx.messages.length - 1] as {role?: unknown} | undefined;
            if (ctx.lastUser === FIRST_PROMPT || ctx.lastUser === SECOND_PROMPT) {
                if (lastMessage?.role === 'user') {
                    snapshotCallsIssued += 1;
                    return wireTool('browser.snapshot', {});
                }
                if (ctx.lastTool?.toolName === 'browser.snapshot') {
                    return wireText(ctx.lastUser === FIRST_PROMPT ? FIRST_REPLY : SECOND_REPLY);
                }
            }
            return wireText('unexpected faux-model state');
        };
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);

            await sendChatTurn(session, FIRST_PROMPT, FIRST_REPLY, 1, () => snapshotCallsIssued);
            await sendChatTurn(session, SECOND_PROMPT, SECOND_REPLY, 2, () => snapshotCallsIssued);

            const firstChatIndex = await uiSelectedIndex(session, CHAT_SELECT);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="new-chat"]');
            await expect.poll(async () => await uiCount(session, `${CHAT_SELECT} option`), {timeout: 30_000}).toBe(2);
            const secondChatIndex = await uiSelectedIndex(session, CHAT_SELECT);
            expect(secondChatIndex).not.toBe(firstChatIndex);

            const secondDraft = 'distinct draft in second chat';
            await fillUi(session, COMPOSER, secondDraft);
            expect(await uiValue(session, COMPOSER)).toBe(secondDraft);

            await selectUiByIndex(session, CHAT_SELECT, firstChatIndex);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(FIRST_REPLY);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(SECOND_REPLY);
            expect(await uiValue(session, COMPOSER)).toBe('');

            await selectUiByIndex(session, CHAT_SELECT, secondChatIndex);
            expect(await uiValue(session, COMPOSER)).toBe(secondDraft);
            expect(await uiText(session, BODY)).not.toContain(FIRST_REPLY);
            expect(await uiText(session, BODY)).not.toContain(SECOND_REPLY);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });

    test('message Branch, Edit, Regenerate and branch navigation stay on real Chat history', async () => {
        let editedRequests = 0;
        const script: ClosedBetaScript = (ctx) => {
            if (ctx.lastUser === BRANCH_PROMPT) {return wireText(BRANCH_REPLY);}
            if (ctx.lastUser === EDITED_BRANCH_PROMPT) {
                editedRequests += 1;
                return wireText(editedRequests === 1 ? EDITED_BRANCH_REPLY : REGENERATED_BRANCH_REPLY);
            }
            return wireText('unexpected branch test state');
        };
        const fixture = await startFixtureServer();
        const faux = await startClosedBetaFauxModel({script});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await openWorkbench(session);

            await fillUi(session, COMPOSER, BRANCH_PROMPT);
            await pressUi(session, COMPOSER, 'Enter');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(BRANCH_REPLY);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action^="branch-assistant:"]', 'visible', 30_000);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action^="branch-assistant:"]');
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-chat-branch-indicator'), {timeout: 30_000}).toBe('2 / 2');
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="previous-chat-branch"]');
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-chat-branch-indicator'), {timeout: 30_000}).toBe('1 / 2');
            expect(await uiText(session, BODY)).toContain(BRANCH_REPLY);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="next-chat-branch"]');
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-chat-branch-indicator'), {timeout: 30_000}).toBe('2 / 2');

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action^="edit-user:"]');
            await waitForUi(session, '#rpa-product-panel .rpa-chat-message-editor', 'visible', 30_000);
            await fillUi(session, '#rpa-product-panel .rpa-chat-message-editor', EDITED_BRANCH_PROMPT);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action^="save-edit-user:"]');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(EDITED_BRANCH_REPLY);
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-chat-branch-indicator'), {timeout: 30_000}).toBe('3 / 3');
            expect(await uiText(session, BODY)).toContain(EDITED_BRANCH_PROMPT);

            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action^="regenerate-assistant:"]', 'visible', 30_000);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action^="regenerate-assistant:"]');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(REGENERATED_BRANCH_REPLY);
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-chat-branch-indicator'), {timeout: 30_000}).toBe('4 / 4');
            expect(await uiText(session, BODY)).not.toContain(EDITED_BRANCH_REPLY);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="previous-chat-branch"]');
            await expect.poll(async () => await uiText(session, '#rpa-product-panel .rpa-chat-branch-indicator'), {timeout: 30_000}).toBe('3 / 4');
            expect(await uiText(session, BODY)).toContain(EDITED_BRANCH_REPLY);
            expect(await uiText(session, BODY)).not.toContain(REGENERATED_BRANCH_REPLY);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="next-chat-branch"]');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(REGENERATED_BRANCH_REPLY);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });
});
