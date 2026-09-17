import assert from 'node:assert/strict';
import test from 'node:test';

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
        assert.match(fixture.shadow.textContent ?? '', /Agent connection: Connected/u);
        assert.match(fixture.shadow.textContent ?? '', /Credential rejected by provider · Authentication rejected/u);

        (fixture.shadow.querySelector('[data-rpa-product-action="workbench-menu"]') as HTMLButtonElement).click();
        (fixture.shadow.querySelector('[data-rpa-product-action="workbench-menu"]') as HTMLButtonElement).click();
        await flush();

        assert.equal(reads, 2, 'reopening Settings refreshes authoritative model health');
        assert.match(fixture.shadow.textContent ?? '', /Credential accepted by provider · Provider invocation healthy/u);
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
        const text = fixture.shadow.textContent ?? '';
        assert.match(text, /Credential stored locally · verification status unknown · Provider status unknown/u);
        assert.doesNotMatch(text, /not yet (verified|checked)/u);
    } finally {
        fixture.cleanup();
    }
});
