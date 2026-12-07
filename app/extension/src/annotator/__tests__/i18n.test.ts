import test, {afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {
    ANNOTATOR_LOCALE_STORAGE_KEY,
    ANNOTATOR_MESSAGES,
    at,
    detectAnnotatorBrowserLocale,
    getAnnotatorLocale,
    initAnnotatorLocaleSync,
    normalizeAnnotatorLocalePreference,
    resolveAnnotatorLocale,
    setAnnotatorLocalePreference,
    useAnnotatorLocale,
    type AnnotatorMessageKey,
} from '../i18n.js';
import {createAnnotatorPanel} from '../panel.js';
import type {AnnotatorSession, AnnotatorSessionState} from '../contracts.js';

const originalChrome = (globalThis as {chrome?: unknown}).chrome;

afterEach(() => {
    (globalThis as {chrome?: unknown}).chrome = originalChrome;
    setAnnotatorLocalePreference('auto');
});

const placeholderSet = (text: string): string[] =>
    [...text.matchAll(/\{([A-Za-z0-9_]+)\}/gu)].map((match) => match[1]).sort();

test('annotator i18n uses the exact same rpaUiLocale storage key as Workbench', () => {
    assert.equal(ANNOTATOR_LOCALE_STORAGE_KEY, 'rpaUiLocale');
});

test('normalizeAnnotatorLocalePreference falls back safely to auto for unknown values', () => {
    assert.equal(normalizeAnnotatorLocalePreference('zh-CN'), 'zh-CN');
    assert.equal(normalizeAnnotatorLocalePreference('en'), 'en');
    assert.equal(normalizeAnnotatorLocalePreference('auto'), 'auto');
    assert.equal(normalizeAnnotatorLocalePreference('fr'), 'auto');
    assert.equal(normalizeAnnotatorLocalePreference(undefined), 'auto');
    assert.equal(normalizeAnnotatorLocalePreference(null), 'auto');
});

test('detectAnnotatorBrowserLocale resolves zh variants to zh-CN and others to en', () => {
    assert.equal(detectAnnotatorBrowserLocale('zh'), 'zh-CN');
    assert.equal(detectAnnotatorBrowserLocale('zh-CN'), 'zh-CN');
    assert.equal(detectAnnotatorBrowserLocale('zh_TW'), 'zh-CN');
    assert.equal(detectAnnotatorBrowserLocale('ZH-hans'), 'zh-CN');
    assert.equal(detectAnnotatorBrowserLocale('en'), 'en');
    assert.equal(detectAnnotatorBrowserLocale('en-US'), 'en');
    assert.equal(detectAnnotatorBrowserLocale('ja-JP'), 'en');
    assert.equal(resolveAnnotatorLocale('auto', 'zh-CN'), 'zh-CN');
    assert.equal(resolveAnnotatorLocale('auto', 'en-US'), 'en');
    assert.equal(resolveAnnotatorLocale('en', 'zh-CN'), 'en');
    assert.equal(resolveAnnotatorLocale('zh-CN', 'en-US'), 'zh-CN');
});

test('zh-CN and en dictionaries maintain strict key parity, non-empty values, and matching placeholders', () => {
    const zhKeys = Object.keys(ANNOTATOR_MESSAGES['zh-CN']).sort();
    const enKeys = Object.keys(ANNOTATOR_MESSAGES.en).sort();
    assert.deepEqual(enKeys, zhKeys);

    for (const key of zhKeys as AnnotatorMessageKey[]) {
        const zhValue = ANNOTATOR_MESSAGES['zh-CN'][key];
        const enValue = ANNOTATOR_MESSAGES.en[key];
        assert.ok(zhValue.trim().length > 0, `zh-CN.${key} must not be empty`);
        assert.ok(enValue.trim().length > 0, `en.${key} must not be empty`);
        assert.deepEqual(
            placeholderSet(enValue),
            placeholderSet(zhValue),
            `placeholder mismatch for key ${key}`,
        );
    }
});

test('useAnnotatorLocale and at react immediately to locale preference changes', () => {
    const {locale, preference, setPreference} = useAnnotatorLocale();

    setPreference('en');
    assert.equal(preference.value, 'en');
    assert.equal(locale.value, 'en');
    assert.equal(at('dock.saveAndExit'), 'Save & exit');
    assert.equal(at('dock.recognizedCount', {count: 4}), 'Recognized 4');

    setPreference('zh-CN');
    assert.equal(preference.value, 'zh-CN');
    assert.equal(locale.value, 'zh-CN');
    assert.equal(at('dock.saveAndExit'), '保存并退出');
    assert.equal(at('dock.recognizedCount', {count: 4}), '识别结果 4');
});

test('initAnnotatorLocaleSync reads initial chrome.storage.local preference and syncs live changes', async () => {
    type ChangeListener = (changes: Record<string, {newValue?: unknown}>, areaName: string) => void;
    const listeners = new Set<ChangeListener>();
    const stored: Record<string, unknown> = {[ANNOTATOR_LOCALE_STORAGE_KEY]: 'en'};

    (globalThis as {chrome?: unknown}).chrome = {
        i18n: {getUILanguage: () => 'zh-CN'},
        storage: {
            local: {
                get: async (keys: string[]) => {
                    const out: Record<string, unknown> = {};
                    for (const key of keys) {
                        if (key in stored) {out[key] = stored[key];}
                    }
                    return out;
                },
                set: async (items: Record<string, unknown>) => {
                    Object.assign(stored, items);
                },
            },
            onChanged: {
                addListener: (listener: ChangeListener) => {listeners.add(listener);},
                removeListener: (listener: ChangeListener) => {listeners.delete(listener);},
            },
        },
    };

    const stop = initAnnotatorLocaleSync();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(getAnnotatorLocale(), 'en');
    assert.equal(at('dock.closeCanvas'), 'Close canvas');

    // Unrelated storage area or key must be ignored
    for (const listener of listeners) {
        listener({[ANNOTATOR_LOCALE_STORAGE_KEY]: {newValue: 'zh-CN'}}, 'sync');
        listener({otherKey: {newValue: 'zh-CN'}}, 'local');
    }
    assert.equal(getAnnotatorLocale(), 'en');

    // Local rpaUiLocale change updates live immediately
    for (const listener of listeners) {
        listener({[ANNOTATOR_LOCALE_STORAGE_KEY]: {newValue: 'zh-CN'}}, 'local');
    }
    assert.equal(getAnnotatorLocale(), 'zh-CN');
    assert.equal(at('dock.closeCanvas'), '关闭画布');

    // Switching back to auto resolves via chrome.i18n.getUILanguage()
    for (const listener of listeners) {
        listener({[ANNOTATOR_LOCALE_STORAGE_KEY]: {newValue: 'auto'}}, 'local');
    }
    assert.equal(getAnnotatorLocale(), 'zh-CN');

    stop();
    assert.equal(listeners.size, 0);
});

test('createAnnotatorPanel defaults to JSDOM en-US locale and switches live between en and zh-CN', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const state: AnnotatorSessionState = {status: 'idle', profileName: ''};
    const session: AnnotatorSession = {
        getState: () => state,
        subscribe: () => () => undefined,
        setDraft: () => undefined,
        open: async () => state,
        recognize: async () => state,
        visualize: async () => state,
        apply: async () => state,
        check: async () => state,
        save: async () => state,
        startPicking: () => undefined,
        stopPicking: () => undefined,
        dispose: () => undefined,
    };

    const panel = createAnnotatorPanel({document: dom.window.document, session});
    const buttonLabels = (): string[] =>
        [...panel.getElementsByTagName('button')].map((item) => item.textContent || '');

    assert.ok(buttonLabels().includes('Open'));
    assert.ok(buttonLabels().includes('Apply annotation'));

    setAnnotatorLocalePreference('zh-CN');
    assert.ok(buttonLabels().includes('打开'));
    assert.ok(buttonLabels().includes('应用标注'));

    setAnnotatorLocalePreference('en');
    assert.ok(buttonLabels().includes('Open'));
    assert.ok(buttonLabels().includes('Apply annotation'));
});
