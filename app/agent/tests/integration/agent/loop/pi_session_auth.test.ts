import test from 'node:test';
import assert from 'node:assert/strict';
import {createFauxCore, fauxAssistantMessage} from '@earendil-works/pi-ai';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {createPiAgentSession} from '@rpa/harness/loop';

test('Pi session registers host-managed auth without runtime credential refresh', async () => {
    const faux = createFauxCore({provider: 'host-managed', models: [{id: 'm'}]});
    faux.setResponses([fauxAssistantMessage('done')]);
    const original = ModelRuntime.prototype.setRuntimeApiKey;
    let runtimeRefreshCalls = 0;
    ModelRuntime.prototype.setRuntimeApiKey = async function (..._args: Parameters<ModelRuntime['setRuntimeApiKey']>) {
        runtimeRefreshCalls += 1;
        throw new Error('runtime credential refresh must not be used by the per-session adapter');
    };
    try {
        const session = await createPiAgentSession({
            binding: {model: faux.getModel(), streamFn: faux.streamSimple},
            tools: [],
        });
        await session.prompt('go');
        assert.equal(runtimeRefreshCalls, 0);
        assert.equal(session.messages.at(-1)?.role, 'assistant');
    } finally {
        ModelRuntime.prototype.setRuntimeApiKey = original;
    }
});

test('Pi session resolves configured credentials once and uses the provider auth path', async () => {
    const faux = createFauxCore({provider: 'configured', models: [{id: 'm'}]});
    faux.setResponses([fauxAssistantMessage('done')]);
    const original = ModelRuntime.prototype.setRuntimeApiKey;
    let runtimeRefreshCalls = 0;
    let credentialReads = 0;
    ModelRuntime.prototype.setRuntimeApiKey = async function (..._args: Parameters<ModelRuntime['setRuntimeApiKey']>) {
        runtimeRefreshCalls += 1;
        throw new Error('runtime credential refresh must not be used by the per-session adapter');
    };
    try {
        const session = await createPiAgentSession({
            binding: {
                model: faux.getModel(),
                streamFn: faux.streamSimple,
                getApiKey: async (provider) => {
                    credentialReads += 1;
                    assert.equal(provider, 'configured');
                    return 'test-key';
                },
            },
            tools: [],
        });
        await session.prompt('go');
        assert.equal(runtimeRefreshCalls, 0);
        assert.equal(credentialReads, 1);
        assert.equal(session.messages.at(-1)?.role, 'assistant');
    } finally {
        ModelRuntime.prototype.setRuntimeApiKey = original;
    }
});
