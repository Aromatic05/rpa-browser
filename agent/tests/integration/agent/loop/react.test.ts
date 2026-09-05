import test from 'node:test';
import assert from 'node:assert/strict';
import {
    contentText,
    createFauxCore,
    fauxAssistantMessage,
    fauxToolCall,
    Type,
} from '@earendil-works/pi-ai';
import type {AgentEvent, AgentTool} from '@earendil-works/pi-agent-core';
import {createPiAgentSession} from '../../../../src/agent/loop/pi_session';

test('react loop delegates tool execution across turns to pi-agent-core', async () => {
    const faux = createFauxCore({provider: 'test', models: [{id: 'test-model'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('observe', {query: 'state'})),
        fauxAssistantMessage(fauxToolCall('mutate', {value: 'x'})),
        fauxAssistantMessage('done'),
    ]);
    const calls: string[] = [];
    const events: AgentEvent[] = [];
    const tools: AgentTool[] = [
        {
            name: 'observe',
            label: 'observe',
            description: 'read state',
            parameters: Type.Object({query: Type.String()}),
            execute: async () => {
                calls.push('observe');
                return {content: [{type: 'text', text: 'observed'}], details: {ok: true}};
            },
        },
        {
            name: 'mutate',
            label: 'mutate',
            description: 'change state',
            parameters: Type.Object({value: Type.String()}),
            execute: async () => {
                calls.push('mutate');
                return {content: [{type: 'text', text: 'changed'}], details: {ok: true}};
            },
        },
    ];
    const session = await createPiAgentSession({
        binding: {model: faux.getModel(), streamFn: faux.streamSimple},
        tools,
        onEvent: (event) => {events.push(event);},
    });

    await session.prompt('do it');

    assert.deepEqual(calls, ['observe', 'mutate']);
    assert.equal(events.filter((event) => event.type === 'turn_end').length, 3);
    assert.deepEqual(
        events.filter((event) => event.type === 'tool_execution_start').map((event) =>
            event.type === 'tool_execution_start' ? event.toolName : ''),
        ['observe', 'mutate'],
    );
});

test('pi session preserves native parallel multi-tool batches and source-ordered tool results', async () => {
    const faux = createFauxCore({provider: 'test', models: [{id: 'test-model'}]});
    faux.setResponses([
        fauxAssistantMessage([
            fauxToolCall('slow_read', {}),
            fauxToolCall('fast_read', {}),
        ]),
        fauxAssistantMessage('done'),
    ]);
    const events: AgentEvent[] = [];
    const observedToolResults: string[][] = [];
    const streamFn: typeof faux.streamSimple = (model, context, options) => {
        observedToolResults.push(context.messages
            .filter((message) => message.role === 'toolResult')
            .map((message) => contentText(message.content)));
        return faux.streamSimple(model, context, options);
    };

    let slowStartedResolve!: () => void;
    const slowStarted = new Promise<void>((resolve) => {slowStartedResolve = resolve;});
    let fastStartedResolve!: () => void;
    const fastStarted = new Promise<void>((resolve) => {fastStartedResolve = resolve;});
    let releaseSlow!: () => void;
    const slowRelease = new Promise<void>((resolve) => {releaseSlow = resolve;});
    const tools: AgentTool[] = [
        {
            name: 'slow_read',
            label: 'slow_read',
            description: 'slow pure read',
            parameters: Type.Object({}),
            executionMode: 'parallel',
            execute: async () => {
                slowStartedResolve();
                await fastStarted;
                await slowRelease;
                return {content: [{type: 'text', text: 'slow-result'}], details: {ok: true}};
            },
        },
        {
            name: 'fast_read',
            label: 'fast_read',
            description: 'fast pure read',
            parameters: Type.Object({}),
            executionMode: 'parallel',
            execute: async () => {
                fastStartedResolve();
                return {content: [{type: 'text', text: 'fast-result'}], details: {ok: true}};
            },
        },
    ];
    const session = await createPiAgentSession({
        binding: {model: faux.getModel(), streamFn},
        tools,
        onEvent: (event) => {events.push(event);},
    });

    const run = session.prompt('read both');
    await Promise.race([
        Promise.all([slowStarted, fastStarted]),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('parallel batch did not overlap')), 1000)),
    ]);
    await new Promise((resolve) => setImmediate(resolve));
    releaseSlow();
    await run;

    assert.deepEqual(
        events.filter((event) => event.type === 'tool_execution_end').map((event) =>
            event.type === 'tool_execution_end' ? event.toolName : ''),
        ['fast_read', 'slow_read'],
        'completion events follow actual completion order',
    );
    assert.deepEqual(
        observedToolResults.at(-1),
        ['slow-result', 'fast-result'],
        'tool results sent back to the model retain assistant source order',
    );
});

test('an unclassified custom tool remains sequential and serializes a mixed sibling batch', async () => {
    const faux = createFauxCore({provider: 'test', models: [{id: 'test-model'}]});
    faux.setResponses([
        fauxAssistantMessage([
            fauxToolCall('read', {}),
            fauxToolCall('mutate', {}),
        ]),
        fauxAssistantMessage('done'),
    ]);
    let readStartedResolve!: () => void;
    const readStarted = new Promise<void>((resolve) => {readStartedResolve = resolve;});
    let releaseRead!: () => void;
    const readRelease = new Promise<void>((resolve) => {releaseRead = resolve;});
    let mutateStarted = false;
    const session = await createPiAgentSession({
        binding: {model: faux.getModel(), streamFn: faux.streamSimple},
        tools: [
            {
                name: 'read', label: 'read', description: 'pure read', parameters: Type.Object({}),
                executionMode: 'parallel',
                execute: async () => {
                    readStartedResolve();
                    await readRelease;
                    return {content: [{type: 'text', text: 'read'}], details: {ok: true}};
                },
            },
            {
                name: 'mutate', label: 'mutate', description: 'stateful control', parameters: Type.Object({}),
                execute: async () => {
                    mutateStarted = true;
                    return {content: [{type: 'text', text: 'mutated'}], details: {ok: true}};
                },
            },
        ],
    });

    const run = session.prompt('read then mutate');
    await readStarted;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(mutateStarted, false, 'sequential sibling must not start while prior read is still running');
    releaseRead();
    await run;
    assert.equal(mutateStarted, true);
});
