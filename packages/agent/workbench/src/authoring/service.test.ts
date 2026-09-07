import test from 'node:test';
import assert from 'node:assert/strict';
import {createFauxCore, fauxAssistantMessage, fauxToolCall} from '@earendil-works/pi-ai';
import {createAgentConversationStore} from '@rpa/harness/conversation';
import {BUILD_UPDATE_SOURCE_TOOL, BuildAuthoringError, createBuildAuthoringService} from './service';

const createRuntime = (faux: ReturnType<typeof createFauxCore>) => ({
    resolve: (provider: string, model: string) => provider === 'faux' && model === 'author'
        ? {model: faux.getModel(), streamFn: faux.streamSimple}
        : null,
});

test('authors a validated DSL candidate and returns only the tool-provided semantic summary', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'author'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall(BUILD_UPDATE_SOURCE_TOOL, {
            source: 'output greeting = "hello"',
            semanticChangeSummary: 'Changes the greeting output to hello.',
        })),
        fauxAssistantMessage('Private reasoning that must not be returned.'),
    ]);
    const validated: string[] = [];
    const service = createBuildAuthoringService({
        modelRuntime: createRuntime(faux),
        validateSource: (source) => {
            validated.push(source);
            return {valid: true, diagnostics: []};
        },
    });

    const result = await service.author({
        currentSource: 'output greeting = "hi"',
        instruction: 'Make the greeting say hello.',
        provider: 'faux',
        model: 'author',
    });

    assert.deepEqual(validated, ['output greeting = "hello"']);
    assert.deepEqual(result, {
        source: 'output greeting = "hello"',
        semanticChangeSummary: 'Changes the greeting output to hello.',
    });
    assert.doesNotMatch(JSON.stringify(result), /Private reasoning/);
});

test('rejects an invalid proposal and accepts a later validated repair without browser effects', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'author'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall(BUILD_UPDATE_SOURCE_TOOL, {
            source: 'invalid DSL',
            semanticChangeSummary: 'Attempts the requested update.',
        })),
        fauxAssistantMessage(fauxToolCall(BUILD_UPDATE_SOURCE_TOOL, {
            source: 'output done = true',
            semanticChangeSummary: 'Adds a completed output.',
        })),
        fauxAssistantMessage('Done.'),
    ]);
    const validated: string[] = [];
    const service = createBuildAuthoringService({
        modelRuntime: createRuntime(faux),
        validateSource: (source) => {
            validated.push(source);
            return source === 'output done = true'
                ? {valid: true, diagnostics: []}
                : {valid: false, diagnostics: [{code: 'ERR_DSL_PARSE', message: 'unexpected token'}]};
        },
    });

    const result = await service.author({
        currentSource: 'output done = false',
        instruction: 'Set done to true.',
        provider: 'faux',
        model: 'author',
    });

    assert.deepEqual(validated, ['invalid DSL', 'output done = true']);
    assert.deepEqual(result, {
        source: 'output done = true',
        semanticChangeSummary: 'Adds a completed output.',
    });
});

test('fails when the model finishes without submitting a valid source candidate', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'author'}]});
    faux.setResponses([fauxAssistantMessage('I will not use the update tool.')]);
    const service = createBuildAuthoringService({
        modelRuntime: createRuntime(faux),
        validateSource: () => ({valid: true, diagnostics: []}),
    });

    await assert.rejects(
        () => service.author({
            currentSource: 'output old = true',
            instruction: 'Update it.',
            provider: 'faux',
            model: 'author',
        }),
        (error: unknown) => error instanceof BuildAuthoringError
            && error.code === 'ERR_BUILD_SOURCE_NOT_PROPOSED',
    );
});

test('Build may inspect through supplied read-only tools before proposing source', async () => {
    const {Type} = await import('@earendil-works/pi-ai');
    const faux = createFauxCore({provider: 'faux', models: [{id: 'author'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.snapshot', {})),
        fauxAssistantMessage(fauxToolCall(BUILD_UPDATE_SOURCE_TOOL, {
            source: 'output title = input.title',
            semanticChangeSummary: 'Adds a title output based on the observed page task.',
        })),
        fauxAssistantMessage('Done.'),
    ]);
    let reads = 0;
    const readTool = {
        name: 'browser.snapshot',
        label: 'browser.snapshot',
        description: 'Read-only page observation.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => {
            reads += 1;
            return {content: [{type: 'text' as const, text: 'Observed page'}], details: {title: 'Observed page'}};
        },
    };
    const service = createBuildAuthoringService({
        modelRuntime: createRuntime(faux),
        readTools: [readTool],
        validateSource: () => ({valid: true, diagnostics: []}),
    });

    const result = await service.author({
        currentSource: '',
        instruction: 'Build from the current page.',
        provider: 'faux',
        model: 'author',
    });

    assert.equal(reads, 1);
    assert.equal(result.source, 'output title = input.title');
});

test('Build is a real turn in the same structured Chat conversation', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'author'}]});
    const observed: Array<{roles: string[]; sessionId?: string}> = [];
    const streamFn: typeof faux.streamSimple = (model, context, options) => {
        observed.push({
            roles: context.messages.map((message) => message.role),
            ...(options?.sessionId ? {sessionId: options.sessionId} : {}),
        });
        return faux.streamSimple(model, context, options);
    };
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall(BUILD_UPDATE_SOURCE_TOOL, {
            source: 'output total = 42',
            semanticChangeSummary: 'Adds the remembered invoice total.',
        })),
        fauxAssistantMessage('Updated the Automation.'),
    ]);
    const conversationStore = createAgentConversationStore({workspace: 'ws-build-conversation'});
    const conversation = await conversationStore.open('chat-build');
    conversation.beginTurn('prior-turn');
    conversation.sessionManager.appendMessage({
        role: 'user',
        content: [{type: 'text', text: 'The invoice total is 42.'}],
        timestamp: 1,
    });
    conversation.sessionManager.appendMessage(fauxAssistantMessage('I will remember 42.', {timestamp: 2}));
    conversation.completeTurn('prior-turn');
    const service = createBuildAuthoringService({
        conversationStore,
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'author'
                ? {model: faux.getModel(), streamFn}
                : null,
        },
        validateSource: () => ({valid: true, diagnostics: []}),
    });

    await service.author({
        currentSource: 'output total = 0',
        instruction: 'Use the total from our conversation.',
        provider: 'faux',
        model: 'author',
        conversationId: 'chat-build',
        conversationTurnId: 'build-turn-1',
    });

    assert.deepEqual(observed[0]?.roles, ['user', 'assistant', 'user']);
    assert.equal(observed[0]?.sessionId, conversation.modelSessionId);
    const messages = conversation.sessionManager.buildSessionContext().messages;
    assert.deepEqual(messages.map((message) => message.role), [
        'user', 'assistant', 'user', 'assistant', 'toolResult', 'assistant',
    ]);
    assert.match(JSON.stringify(messages), /Use the total from our conversation/);
    assert.match(JSON.stringify(messages), /output total = 42/);
});
