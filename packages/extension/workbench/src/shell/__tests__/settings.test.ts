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
