import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createMemoryWorkbenchLocaleStore,
    detectBrowserLocale,
    getLocale,
    getLocalePreference,
    normalizeLocalePreference,
    resolveLocale,
    setLocale,
    setLocalePreference,
    subscribeLocale,
    t,
    translatePhrase,
} from '../index.js';
import {enMessages, type MessageKey} from '../locales/en.js';
import {zhCnMessages} from '../locales/zh-CN.js';

const placeholdersOf = (template: string): string[] =>
    Array.from(template.matchAll(/\{([a-zA-Z0-9_]+)\}/gu), (match) => match[1]).sort();

test('en and zh-CN catalogs have identical keys and matching interpolation placeholders', () => {
    const enKeys = Object.keys(enMessages).sort();
    const zhKeys = Object.keys(zhCnMessages).sort();
    assert.deepEqual(zhKeys, enKeys);
    for (const key of enKeys as MessageKey[]) {
        assert.ok(enMessages[key].trim().length > 0, `en key ${key} must be non-empty`);
        assert.ok(zhCnMessages[key].trim().length > 0, `zh-CN key ${key} must be non-empty`);
        assert.deepEqual(
            placeholdersOf(zhCnMessages[key]),
            placeholdersOf(enMessages[key]),
            `placeholder mismatch for key ${key}`,
        );
    }
});

test('detectBrowserLocale and resolveLocale map browser languages cleanly', () => {
    assert.equal(detectBrowserLocale('zh-CN'), 'zh-CN');
    assert.equal(detectBrowserLocale('zh-TW'), 'zh-CN');
    assert.equal(detectBrowserLocale('zh'), 'zh-CN');
    assert.equal(detectBrowserLocale('en-US'), 'en');
    assert.equal(detectBrowserLocale('fr-FR'), 'en');

    assert.equal(resolveLocale('auto', 'zh-CN'), 'zh-CN');
    assert.equal(resolveLocale('auto', 'en'), 'en');
    assert.equal(resolveLocale('en', 'zh-CN'), 'en');
    assert.equal(resolveLocale('zh-CN', 'en'), 'zh-CN');
    assert.equal(normalizeLocalePreference('zh-CN'), 'zh-CN');
    assert.equal(normalizeLocalePreference('en'), 'en');
    assert.equal(normalizeLocalePreference('unknown'), 'auto');
});

test('t() formats parameters and subscribeLocale notifies on locale changes', () => {
    const observed: string[] = [];
    const unsubscribe = subscribeLocale((locale) => {observed.push(locale);});
    try {
        setLocale('en');
        assert.equal(t('settings.model.verifiedSavedLatency', {ms: 42}), 'Connection verified and saved (42 ms).');
        assert.equal(t('chat.failureReasonLabel'), 'Failure reason');
        assert.equal(translatePhrase('Open Model Settings'), 'Open Model Settings');

        setLocalePreference('zh-CN');
        assert.equal(getLocale(), 'zh-CN');
        assert.equal(getLocalePreference(), 'zh-CN');
        assert.equal(t('settings.model.verifiedSavedLatency', {ms: 42}), '连接测试通过并已保存（42 ms）。');
        assert.equal(t('chat.failureReasonLabel'), '失败原因');
        assert.equal(translatePhrase('Open Model Settings'), '打开模型设置');
        assert.ok(observed.includes('zh-CN'));
    } finally {
        unsubscribe();
        setLocale('en');
    }
});

test('memory locale store persists preference and notifies subscribers', async () => {
    const store = createMemoryWorkbenchLocaleStore('auto');
    const seen: string[] = [];
    const unsubscribe = store.subscribe?.((pref) => {seen.push(pref);});
    try {
        assert.equal(await store.read(), 'auto');
        await store.write('zh-CN');
        assert.equal(await store.read(), 'zh-CN');
        assert.deepEqual(seen, ['zh-CN']);
    } finally {
        unsubscribe?.();
    }
});
