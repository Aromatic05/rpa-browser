import assert from 'node:assert/strict';
import test from 'node:test';

import {createMemoryWorkbenchLocaleStore, setLocale} from '../../i18n/index.js';
import {clickAction, flush, idleView, mount} from './harness.js';

const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((complete, fail) => {resolve = complete; reject = fail;});
    return {promise, resolve, reject};
};

const settingsField = (fixture: ReturnType<typeof mount>, label: string): HTMLInputElement => {
    const field = Array.from(fixture.shadow.querySelectorAll<HTMLLabelElement>('.rpa-settings-field'))
        .find((candidate) => candidate.querySelector('.rpa-settings-label')?.textContent === label);
    const input = field?.querySelector<HTMLInputElement>('input');
    assert.ok(input, `Settings field ${label} is rendered`);
    return input;
};

test('a stale Model Settings Apply completion never overwrites input edited while save is pending', async () => {
    const firstSave = deferred<{
        configured: boolean;
        credentialConfigured: boolean;
        credentialHealth: 'unknown';
        invocationHealth: 'unknown';
        provider: string;
        model: string;
        baseUrl: string;
        thinkingLevel: 'medium';
    }>();
    const saves: Array<Record<string, unknown>> = [];
    const fixture = mount(idleView(), {
        initialModelSettingsOpen: true,
        modelSettings: {
            read: async () => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'unknown',
                invocationHealth: 'unknown',
                provider: 'openai-compatible',
                model: 'model-a',
                baseUrl: 'https://example.test/v1',
                thinkingLevel: 'medium',
            }),
            save: async (input) => {
                saves.push({...input});
                if (saves.length === 1) {return await firstSave.promise;}
                return {
                    configured: true,
                    credentialConfigured: true,
                    credentialHealth: 'unknown' as const,
                    invocationHealth: 'unknown' as const,
                    provider: input.provider,
                    model: input.model,
                    baseUrl: input.baseUrl,
                    thinkingLevel: input.thinkingLevel ?? 'medium',
                };
            },
        },
    });
    try {
        await flush();
        assert.equal(settingsField(fixture, 'Model ID').value, 'model-a');
        clickAction(fixture, 'apply-model-settings');
        assert.equal(saves.length, 1);
        assert.equal(saves[0]?.model, 'model-a');

        const editing = settingsField(fixture, 'Model ID');
        editing.value = 'model-b';
        editing.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));

        firstSave.resolve({
            configured: true,
            credentialConfigured: true,
            credentialHealth: 'unknown',
            invocationHealth: 'unknown',
            provider: 'openai-compatible',
            model: 'model-a',
            baseUrl: 'https://example.test/v1',
            thinkingLevel: 'medium',
        });
        await flush();

        assert.equal(settingsField(fixture, 'Model ID').value, 'model-b',
            'Apply(A) completion cannot replace newer local model input B');
        clickAction(fixture, 'apply-model-settings');
        await flush();
        assert.equal(saves.length, 2);
        assert.equal(saves[1]?.model, 'model-b', 'the next Apply submits the newer unsaved input B');
    } finally {
        fixture.cleanup();
    }
});

test('Model Settings distinguishes Agent connection from credential and provider invocation health', async () => {
    let reads = 0;
    const fixture = mount(idleView(), {
        initialModelSettingsOpen: true,
        modelSettings: {
            read: async () => {
                reads += 1;
                return reads === 1
                    ? {
                        configured: true,
                        credentialConfigured: true,
                        credentialHealth: 'rejected' as const,
                        invocationHealth: 'failed' as const,
                        lastFailureKind: 'authentication' as const,
                        provider: 'openai-compatible',
                        model: 'model-a',
                        baseUrl: 'https://example.test/v1',
                        thinkingLevel: 'off' as const,
                    }
                    : {
                        configured: true,
                        credentialConfigured: true,
                        credentialHealth: 'accepted' as const,
                        invocationHealth: 'healthy' as const,
                        provider: 'openai-compatible',
                        model: 'model-a',
                        baseUrl: 'https://example.test/v1',
                        thinkingLevel: 'off' as const,
                    };
            },
            save: async () => {throw new Error('unused');},
        },
    });
    try {
        await flush();
        assert.match(fixture.shadow.textContent, /Agent connection: Connected/u);
        assert.match(fixture.shadow.textContent, /Credential rejected by provider · Authentication rejected/u);

        (fixture.shadow.querySelector('[data-rpa-product-action="workbench-menu"]') as HTMLButtonElement).click();
        (fixture.shadow.querySelector('[data-rpa-product-action="workbench-menu"]') as HTMLButtonElement).click();
        await flush();

        assert.equal(reads, 2, 'reopening Settings refreshes authoritative model health');
        assert.match(fixture.shadow.textContent, /Credential accepted by provider · Provider invocation healthy/u);
    } finally {
        fixture.cleanup();
    }
});

test('Model Settings reports process-local unknown health without claiming the provider was never checked', async () => {
    const fixture = mount(idleView(), {
        initialModelSettingsOpen: true,
        modelSettings: {
            read: async () => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'unknown' as const,
                invocationHealth: 'unknown' as const,
                provider: 'openai-compatible',
                model: 'model-a',
                baseUrl: 'https://example.test/v1',
                thinkingLevel: 'off' as const,
            }),
            save: async () => {throw new Error('unused');},
        },
    });
    try {
        await flush();
        const text = fixture.shadow.textContent;
        assert.match(text, /Credential stored locally · verification status unknown · Provider status unknown/u);
        assert.doesNotMatch(text, /not yet (verified|checked)/u);
    } finally {
        fixture.cleanup();
    }
});

test('Provider presets auto-fill Base URL and Model ID and Test & Save verifies before persisting', async () => {
    const testCalls: Array<Record<string, unknown>> = [];
    const saveCalls: Array<Record<string, unknown>> = [];
    let shouldPassTest = false;
    const fixture = mount(idleView(), {
        initialModelSettingsOpen: true,
        modelSettings: {
            read: async () => ({
                configured: false,
                credentialConfigured: false,
                credentialHealth: 'missing' as const,
                invocationHealth: 'unknown' as const,
                provider: 'openai-compatible',
                model: '',
                baseUrl: '',
                thinkingLevel: 'off' as const,
            }),
            test: async (input) => {
                testCalls.push({...input});
                if (!shouldPassTest) {
                    return {
                        ok: false,
                        kind: 'authentication' as const,
                        statusCode: 401,
                        message: 'Authentication failed (HTTP 401). Check your API key.',
                        latencyMs: 32,
                    };
                }
                return {ok: true, statusCode: 200, message: 'Connection verified.', latencyMs: 45};
            },
            save: async (input) => {
                saveCalls.push({...input});
                return {
                    configured: true,
                    credentialConfigured: true,
                    credentialHealth: 'accepted' as const,
                    invocationHealth: 'healthy' as const,
                    provider: input.provider,
                    model: input.model,
                    baseUrl: input.baseUrl,
                    thinkingLevel: input.thinkingLevel ?? 'off',
                };
            },
        },
    });
    try {
        await flush();
        const presetSelect = fixture.shadow.querySelector<HTMLSelectElement>('[data-rpa-product-model-preset="true"]');
        assert.ok(presetSelect, 'Provider Preset dropdown is rendered');
        presetSelect.value = 'deepseek';
        presetSelect.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        assert.equal(settingsField(fixture, 'Model ID').value, 'deepseek-chat');
        assert.equal(settingsField(fixture, 'Base URL').value, 'https://api.deepseek.com/v1');

        const apiKeyInput = settingsField(fixture, 'API Key');
        apiKeyInput.value = 'sk-wrong';
        apiKeyInput.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));

        clickAction(fixture, 'test-and-save-model-settings');
        await flush();
        assert.equal(testCalls.length, 1);
        assert.equal(saveCalls.length, 0, 'failed Test & Save must not persist broken settings');
        assert.match(fixture.shadow.querySelector('.rpa-settings-error')?.textContent ?? '', /HTTP 401/u);

        shouldPassTest = true;
        apiKeyInput.value = 'sk-good';
        apiKeyInput.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        clickAction(fixture, 'test-and-save-model-settings');
        await flush();
        assert.equal(testCalls.length, 2);
        assert.equal(saveCalls.length, 1);
        assert.equal(saveCalls[0]?.baseUrl, 'https://api.deepseek.com/v1');
        assert.equal(saveCalls[0]?.model, 'deepseek-chat');
        assert.equal(apiKeyInput.value, '', 'successful Test & Save clears password input');
        assert.match(fixture.shadow.querySelector('.rpa-settings-notice')?.textContent ?? '', /Connection verified and saved/u);
        assert.match(fixture.shadow.textContent, /Credential accepted by provider · Provider invocation healthy/u);
    } finally {
        fixture.cleanup();
    }
});

test('first-start auto-opens trusted Model Settings once when unconfigured and stays closed when configured', async () => {
    const unconfigured = mount({...idleView(), modelConfigured: false}, {
        autoOpenModelSettingsWhenUnconfigured: true,
        modelSettings: {
            read: async () => ({
                configured: false,
                credentialConfigured: false,
                credentialHealth: 'missing' as const,
                invocationHealth: 'unknown' as const,
            }),
            save: async () => {throw new Error('unused');},
        },
    });
    try {
        await flush();
        assert.ok(unconfigured.shadow.querySelector('[data-rpa-product-menu="true"]'), 'first start auto-opens trusted Model Settings');
        assert.ok(
            unconfigured.shadow.querySelector('[data-rpa-product-action="chat-empty-configure-model"]'),
            'empty Chat renders direct Configure Model & API Key CTA when unconfigured',
        );
    } finally {
        unconfigured.cleanup();
    }

    const configured = mount({...idleView(), modelConfigured: true}, {
        autoOpenModelSettingsWhenUnconfigured: true,
        modelSettings: {
            read: async () => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'accepted' as const,
                invocationHealth: 'healthy' as const,
                provider: 'openai-compatible',
                model: 'deepseek-chat',
                baseUrl: 'https://api.deepseek.com/v1',
            }),
            save: async () => {throw new Error('unused');},
        },
    });
    try {
        await flush();
        assert.equal(configured.shadow.querySelector('[data-rpa-product-menu="true"]'), null, 'configured workspace does not auto-open Settings');
    } finally {
        configured.cleanup();
    }
});

test('switching interface language updates Settings, Composer, Chat, and Tabs in place without losing drafts', async () => {
    const localeStore = createMemoryWorkbenchLocaleStore('en');
    const fixture = mount({...idleView(), modelConfigured: false}, {
        initialModelSettingsOpen: true,
        locale: localeStore,
        modelSettings: {
            read: async () => ({
                configured: false,
                credentialConfigured: false,
                credentialHealth: 'missing' as const,
                invocationHealth: 'unknown' as const,
            }),
            save: async () => {throw new Error('unused');},
            test: async () => ({ok: true, statusCode: 200, message: 'ok', latencyMs: 10}),
        },
    });
    try {
        await flush();
        const composerInput = fixture.shadow.querySelector<HTMLTextAreaElement>('[data-rpa-product-composer="true"]');
        assert.ok(composerInput);
        composerInput.value = 'unsaved draft survives locale switch';
        composerInput.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));

        const modelIdInput = settingsField(fixture, 'Model ID');
        modelIdInput.value = 'my-custom-model';
        modelIdInput.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));

        const localeSelect = fixture.shadow.querySelector<HTMLSelectElement>('[data-rpa-product-locale="true"]');
        assert.ok(localeSelect, 'Language selector is rendered in Settings');
        localeSelect.value = 'zh-CN';
        localeSelect.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();

        assert.equal(await localeStore.read(), 'zh-CN');
        assert.equal(fixture.shadow.querySelector('.rpa-settings-title')?.textContent, '设置');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="test-and-save-model-settings"]')?.textContent, '测试并保存');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="chat-empty-configure-model"]')?.textContent, '配置模型与 API Key');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="model-settings"]')?.textContent, '尚未配置模型 · 打开设置');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-mode="agent"]')?.textContent, '智能体');
        assert.equal(composerInput.value, 'unsaved draft survives locale switch', 'Composer draft must survive live language switch');
        assert.equal(modelIdInput.value, 'my-custom-model', 'unsaved Model ID input must survive live language switch');

        // Bilingual search matches both Chinese and English keywords.
        const search = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="settings-search"]');
        assert.ok(search);
        search.value = '密钥';
        search.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        const visibleSections = Array.from(fixture.shadow.querySelectorAll<HTMLElement>('.rpa-settings-section'))
            .filter((node) => !node.hidden);
        assert.equal(visibleSections.length, 1);
        assert.equal(visibleSections[0]?.querySelector('.rpa-settings-section-title')?.textContent, '模型');
    } finally {
        fixture.cleanup();
        setLocale('en');
    }
});
