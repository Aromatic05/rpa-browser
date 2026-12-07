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

test('saving Model Settings immediately syncs modelConfigured, retranslates notice on live locale switch, and offers Start chatting', async () => {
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
                provider: 'openai-compatible',
                model: '',
                baseUrl: '',
                thinkingLevel: 'off' as const,
            }),
            test: async () => ({ok: true, statusCode: 200, message: 'ok', latencyMs: 64}),
            save: async (input) => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'accepted' as const,
                invocationHealth: 'healthy' as const,
                provider: input.provider,
                model: input.model,
                baseUrl: input.baseUrl,
                thinkingLevel: input.thinkingLevel ?? 'off',
            }),
        },
    });
    try {
        await flush();
        // Before saving, background Chat setup CTA and yellow Composer footer are visible.
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="chat-empty-configure-model"]'));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="model-settings"]'));
        // Unconfigured first start avoids noisy "Provider status unknown" suffix and Unix 0600 jargon.
        const initialText = fixture.shadow.textContent;
        assert.equal(initialText.includes('0600'), false, 'no Unix permission jargon');
        assert.equal(initialText.includes('Provider status unknown'), false, 'no unknown invocation noise when unconfigured');

        // Verify Playwright E2E selector contracts for Model ID and Base URL.
        const modelSection = fixture.shadow.querySelector<HTMLElement>('[data-rpa-settings-search*="model"]');
        assert.ok(modelSection);
        const firstFieldInput = modelSection.querySelector<HTMLInputElement>('label.rpa-settings-field:nth-of-type(1) input');
        const secondFieldInput = modelSection.querySelector<HTMLInputElement>('label.rpa-settings-field:nth-of-type(2) input');
        assert.equal(firstFieldInput, settingsField(fixture, 'Model ID'), '1st label.rpa-settings-field input stays Model ID');
        assert.equal(secondFieldInput, settingsField(fixture, 'Base URL'), '2nd label.rpa-settings-field input stays Base URL');

        // Type into Composer before saving to prove draft survives sync.
        const composer = fixture.shadow.querySelector<HTMLTextAreaElement>('[data-rpa-product-composer="true"]');
        assert.ok(composer);
        composer.value = 'keep draft after model save';
        composer.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));

        const presetSelect = fixture.shadow.querySelector<HTMLSelectElement>('[data-rpa-product-model-preset="true"]');
        assert.ok(presetSelect);
        presetSelect.value = 'deepseek';
        presetSelect.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();

        // Picking a cloud preset focuses the empty API Key input.
        const apiKeyInput = settingsField(fixture, 'API Key');
        assert.equal(fixture.shadow.activeElement, apiKeyInput, 'cloud preset selection moves focus to empty API Key input');
        assert.equal(apiKeyInput.type, 'password', 'API key input defaults to password');

        // API key eye toggle reveals and masks cleanly.
        clickAction(fixture, 'toggle-api-key-visibility');
        assert.equal(apiKeyInput.type, 'text');
        clickAction(fixture, 'toggle-api-key-visibility');
        assert.equal(apiKeyInput.type, 'password');

        apiKeyInput.value = 'sk-valid';
        apiKeyInput.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        clickAction(fixture, 'test-and-save-model-settings');
        await flush();

        // Background Chat CTA and yellow Composer footer disappear immediately without reload.
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="chat-empty-configure-model"]'), null, 'empty Chat CTA clears immediately after save');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="model-settings"]'), null, 'yellow Composer notice clears immediately after save');
        assert.equal(composer.value, 'keep draft after model save', 'Composer draft survives immediate modelConfigured sync');

        // Structured notice retranslates live when switching language in Settings.
        const noticeText = fixture.shadow.querySelector('.rpa-settings-notice-text');
        assert.equal(noticeText?.textContent, 'Connection verified and saved (64 ms).');
        const localeSelect = fixture.shadow.querySelector<HTMLSelectElement>('[data-rpa-product-locale="true"]');
        assert.ok(localeSelect);
        localeSelect.value = 'zh-CN';
        localeSelect.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        assert.equal(noticeText.textContent, '连接测试通过并已保存（64 ms）。', 'notice retranslates live on locale switch');

        // Keybindings labels, categories, and Unassigned are localized in zh-CN.
        const keybindingText = fixture.shadow.textContent;
        assert.match(keybindingText, /快速打开/u);
        assert.match(keybindingText, /未绑定/u);
        assert.match(keybindingText, /运行 \/ 调试/u);

        // Start chatting button closes Settings and focuses the Composer.
        const startChatBtn = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="start-chatting-from-settings"]');
        assert.ok(startChatBtn && !startChatBtn.hidden);
        assert.equal(startChatBtn.textContent, '开始对话');
        startChatBtn.click();
        await flush();
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-menu="true"]'), null, 'Start chatting closes Settings');
        assert.equal(fixture.shadow.activeElement, composer, 'Start chatting focuses Composer');
    } finally {
        fixture.cleanup();
        setLocale('en');
    }
});

test('first-start auto-open shows onboarding banner, focuses Provider Preset, and hides banner once configured', async () => {
    const fixture = mount({...idleView(), modelConfigured: false}, {
        autoOpenModelSettingsWhenUnconfigured: true,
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
            save: async (input) => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'accepted' as const,
                invocationHealth: 'healthy' as const,
                provider: input.provider,
                model: input.model,
                baseUrl: input.baseUrl,
                thinkingLevel: input.thinkingLevel ?? 'off',
            }),
        },
    });
    try {
        await flush();
        const banner = fixture.shadow.querySelector<HTMLElement>('[data-rpa-settings-onboarding="true"]');
        assert.ok(banner && !banner.hidden, 'first-start auto-open renders onboarding banner');
        assert.match(banner.textContent, /First-time setup/u);
        const presetSelect = fixture.shadow.querySelector<HTMLSelectElement>('[data-rpa-product-model-preset="true"]');
        assert.ok(presetSelect);
        assert.equal(fixture.shadow.activeElement, presetSelect, 'first-start auto-open focuses Provider Preset instead of Search');

        presetSelect.value = 'deepseek';
        presetSelect.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        clickAction(fixture, 'apply-model-settings');
        await flush();
        assert.equal(banner.hidden, true, 'onboarding banner hides once model is configured');
    } finally {
        fixture.cleanup();
    }
});

test('Chinese locale localizes Tabs aria-labels, Quick Open commands and hints, and Composer controls', async () => {
    const localeStore = createMemoryWorkbenchLocaleStore('zh-CN');
    const fixture = mount(idleView(), {locale: localeStore});
    try {
        await flush();
        const chatTabBtn = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-tab="chat"] .rpa-tab-activate');
        assert.equal(chatTabBtn?.getAttribute('aria-label'), '打开 对话', 'Chat tab aria-label uses localized template without mixed Open 对话');
        const sendBtn = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="send"]');
        assert.ok(sendBtn);
        assert.equal(sendBtn.getAttribute('aria-label'), '发送');
        assert.equal(sendBtn.title, '请输入内容');

        clickAction(fixture, 'open-palette');
        const filter = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="palette-filter"]');
        assert.equal(filter?.placeholder, '搜索对话、资源或运行记录…');
        assert.equal(fixture.shadow.querySelector('.rpa-palette-hint')?.textContent, '输入 > 运行命令');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-palette-item="command:settings"] .rpa-palette-item-title')?.textContent, '设置');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-palette-item="command:annotate-page"] .rpa-palette-item-title')?.textContent, '标注当前页面');
    } finally {
        fixture.cleanup();
        setLocale('en');
    }
});
