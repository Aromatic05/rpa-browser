import {expect, test} from '@playwright/test';
import {startFixtureServer} from '../../helpers/server';
import {startClosedBetaFauxModel, wireText} from '../../helpers/product_closed_beta/faux_model_server';
import {startClosedBetaSession, type ClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    clickUi,
    fillUi,
    pressUi,
    uiAttribute,
    uiText,
    uiValue,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const CUSTOMER_PROFILE = '/step_actions/customer_profile.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const COMPOSER = '#rpa-product-panel [data-rpa-product-composer]';
const MODEL_SETTINGS_ROUTE = 'rpaModelSettings=1';
const MODEL_INPUT = '#rpa-product-panel label.rpa-settings-field:nth-of-type(1) input';
const BASE_URL_INPUT = '#rpa-product-panel label.rpa-settings-field:nth-of-type(2) input';
const CREDENTIAL_INPUT = '#rpa-product-panel input[type="password"]';
const APPLY_MODEL = '#rpa-product-panel [data-rpa-product-action="apply-model-settings"]';

const openTrustedModelSettings = async (session: ClosedBetaSession): Promise<void> => {
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="workbench-menu"]');
    await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="open-model-settings"]', 'visible', 30_000);
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-model-settings"]');
    await waitForUi(session, CREDENTIAL_INPUT, 'visible', 30_000, MODEL_SETTINGS_ROUTE);
};

const saveModelSettings = async (
    session: ClosedBetaSession,
    input: {model: string; baseUrl: string; apiKey: string},
): Promise<void> => {
    await fillUi(session, MODEL_INPUT, input.model, MODEL_SETTINGS_ROUTE);
    await fillUi(session, BASE_URL_INPUT, input.baseUrl, MODEL_SETTINGS_ROUTE);
    await fillUi(session, CREDENTIAL_INPUT, input.apiKey, MODEL_SETTINGS_ROUTE);
    await expect.poll(async () => await uiAttribute(session, APPLY_MODEL, 'disabled', MODEL_SETTINGS_ROUTE)).toBeNull();
    await clickUi(session, APPLY_MODEL, MODEL_SETTINGS_ROUTE);
    await expect.poll(async () => await uiValue(session, CREDENTIAL_INPUT, MODEL_SETTINGS_ROUTE), {timeout: 30_000}).toBe('');
    expect(await uiText(session, '#rpa-product-panel .rpa-settings-error', MODEL_SETTINGS_ROUTE)).toBe('');
};

test.describe('product acceptance: Model Settings failure recovery', () => {
    test.describe.configure({mode: 'serial', timeout: 300_000});

    test('provider failure is visible, then repaired Model Settings drive the next Chat request', async () => {
        const fixture = await startFixtureServer();
        const successMarker = 'MODEL_SETTINGS_RECOVERY_OK';
        const faux = await startClosedBetaFauxModel({script: () => wireText(successMarker)});
        const session = await startClosedBetaSession({modelServer: faux});
        try {
            await session.openTab(`${fixture.baseURL}${CUSTOMER_PROFILE}`);
            await waitForUi(session, PANEL, 'visible', 30_000);

            await openTrustedModelSettings(session);
            await saveModelSettings(session, {
                model: faux.model,
                baseUrl: 'http://127.0.0.1:1/v1',
                apiKey: 'acceptance-bad-model-key',
            });

            const failedPrompt = 'this request should surface a provider failure';
            await fillUi(session, COMPOSER, failedPrompt);
            await pressUi(session, COMPOSER, 'Enter');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 60_000})
                .toContain('The model request failed. Check Model Settings and try again.');
            expect(await uiText(session, BODY)).toContain(failedPrompt);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="send"]', 'visible', 30_000);
            expect(faux.requestCount()).toBe(0);

            await openTrustedModelSettings(session);
            const repairedKey = 'acceptance-repaired-model-key';
            await saveModelSettings(session, {
                model: faux.model,
                baseUrl: faux.baseUrl,
                apiKey: repairedKey,
            });

            const recoveredPrompt = 'retry after repairing Model Settings';
            await fillUi(session, COMPOSER, recoveredPrompt);
            await pressUi(session, COMPOSER, 'Enter');
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(successMarker);
            expect(await uiText(session, BODY)).toContain(recoveredPrompt);
            await expect.poll(
                () => faux.receivedAuthHeaders.some((value) => value === `Bearer ${repairedKey}`),
                {timeout: 30_000},
            ).toBe(true);
            expect(faux.observedRequestModels.every((model) => model === faux.model)).toBe(true);
        } finally {
            await session.close();
            await faux.close();
            await fixture.close();
        }
    });
});
