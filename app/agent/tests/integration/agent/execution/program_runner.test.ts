import test from 'node:test';
import assert from 'node:assert/strict';
import {createFauxCore, fauxAssistantMessage, fauxThinking, fauxToolCall, Type} from '@earendil-works/pi-ai';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import {createProgramFirstAgentRunner} from '@rpa/harness/execution';
import type {AgentProgramExecutor} from '@rpa/harness/execution';
import {createAgentConversationStore} from '@rpa/harness/conversation';

const runtime = (faux: ReturnType<typeof createFauxCore>) => ({
    resolve: (provider: string, model: string) => provider === 'faux' && model === 'planner'
        ? {model: faux.getModel(), streamFn: faux.streamSimple}
        : null,
});

test('program-first runner makes program execution the only mutation control', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {
            source: 'fill input.target with input.value',
            input: {target: {nodeId: 'buyer'}, value: 'alice'},
        })),
        fauxAssistantMessage('Completed through the program transaction.'),
    ]);
    const programs: Array<{source: string; input: Readonly<Record<string, unknown>>}> = [];
    const execute: AgentProgramExecutor = async (program) => {
        programs.push(program);
        return {
            summary: {
                ...program,
                status: 'completed',
                text: 'program complete',
            },
        };
    };
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: execute,
        modelRuntime: runtime(faux),
    });

    const result = await runner.run({prompt: 'Fill buyer', provider: 'faux', model: 'planner'});

    assert.equal(result.executionMode, 'program');
    assert.equal(result.text, 'Completed through the program transaction.');
    assert.equal(result.programs?.[0].status, 'completed');
    assert.deepEqual(programs, [{
        source: 'fill input.target with input.value',
        input: {target: {nodeId: 'buyer'}, value: 'alice'},
    }]);
    assert.equal(result.trace.metrics.controlCalls, 1);
    assert.equal(result.trace.metrics.effectCalls, 0);
});

test('program-first runner continues the same Pi session after a length-only assistant response', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    const observedRoles: string[][] = [];
    const streamFn: typeof faux.streamSimple = (model, context, options) => {
        observedRoles.push(context.messages.map((message) => message.role));
        return faux.streamSimple(model, context, options);
    };
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {
            source: 'output clicked = input.clicked',
            input: {clicked: true},
        })),
        fauxAssistantMessage(fauxThinking('Planning the remaining user task.'), {stopReason: 'length'}),
        fauxAssistantMessage('Recovered from the output limit and completed the user task.'),
    ]);
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: async (program) => ({summary: {...program, status: 'completed', text: '{"clicked":true}'}}),
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'planner'
                ? {model: faux.getModel(), streamFn}
                : null,
        },
    });

    const result = await runner.run({prompt: 'Finish the entire task.', provider: 'faux', model: 'planner'});

    assert.equal(result.text, 'Recovered from the output limit and completed the user task.');
    assert.equal(result.programs?.length, 1);
    assert.equal(observedRoles.length, 3, 'length recovery must continue rather than falsely settling after two model requests');
    assert.equal(result.trace.modelUsage?.requests, 3);
});

test('program-first runner fails closed when repeated length responses cannot recover', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxThinking('still planning 1'), {stopReason: 'length'}),
        fauxAssistantMessage(fauxThinking('still planning 2'), {stopReason: 'length'}),
        fauxAssistantMessage(fauxThinking('still planning 3'), {stopReason: 'length'}),
        fauxAssistantMessage(fauxThinking('still planning 4'), {stopReason: 'length'}),
    ]);
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: async (program) => ({summary: {...program, status: 'completed', text: 'unexpected'}}),
        modelRuntime: runtime(faux),
    });

    await assert.rejects(
        () => runner.run({prompt: 'Finish the entire task.', provider: 'faux', model: 'planner'}),
        (error: unknown) => error instanceof Error && error.message.includes('output limit'),
    );
});

test('program-first Chat turns reuse structured history across separate execution sessions', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    const observed: Array<{
        roles: string[];
        systemPrompt?: string;
        toolNames: string[];
        sessionId?: string;
    }> = [];
    const streamFn: typeof faux.streamSimple = (model, context, options) => {
        observed.push({
            roles: context.messages.map((message) => message.role),
            systemPrompt: context.systemPrompt,
            toolNames: (context.tools ?? []).map((tool) => tool.name),
            ...(options?.sessionId ? {sessionId: options.sessionId} : {}),
        });
        return faux.streamSimple(model, context, options);
    };
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {
            source: 'output remembered = input.value',
            input: {value: 42},
        })),
        fauxAssistantMessage('I recorded 42 through the Program.'),
        fauxAssistantMessage('The value from the previous turn was 42.'),
    ]);
    const conversationStore = createAgentConversationStore({workspace: 'ws-program-chat'});
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        conversationStore,
        executeProgram: async (program) => ({summary: {...program, status: 'completed', text: '42'}}),
        saveProgram: async (request) => ({status: 'saved', name: request.name, artifactRevision: 'rev-1'}),
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'planner'
                ? {model: faux.getModel(), streamFn}
                : null,
        },
    });

    await runner.run({
        prompt: 'Record the value 42.',
        conversationId: 'chat-program',
        provider: 'faux',
        model: 'planner',
    });
    const second = await runner.run({
        prompt: 'What value did we use in the previous turn?',
        conversationId: 'chat-program',
        provider: 'faux',
        model: 'planner',
    });

    assert.equal(second.text, 'The value from the previous turn was 42.');
    assert.deepEqual(observed.at(-1)?.roles, ['user', 'assistant', 'toolResult', 'assistant', 'user']);
    assert.equal(new Set(observed.map((entry) => entry.sessionId)).size, 1);
    assert.equal(
        new Set(observed.map((entry) => entry.systemPrompt)).size,
        1,
        'provider-visible system prefix must stay stable across program phases and later Chat turns',
    );
    assert.equal(
        new Set(observed.map((entry) => JSON.stringify(entry.toolNames))).size,
        1,
        'provider-visible tool schema prefix must stay stable across program phases and later Chat turns',
    );
    assert.ok(observed.every((entry) => entry.toolNames.includes('agent.save_program')));
});

test('one long-horizon Program-first run keeps one cache session across reads, execution and verification', async () => {
    const faux = createFauxCore({api: 'faux', provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 1})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 2})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 3})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 4})),
        fauxAssistantMessage(fauxToolCall('browser.query', {stage: 5})),
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {
            source: 'output verified = input.verified',
            input: {verified: true},
        })),
        fauxAssistantMessage('All five observations and the Program result are verified.'),
    ]);
    const queryTool: AgentTool = {
        name: 'browser.query',
        label: 'browser.query',
        description: 'Inspect one dependent stage before constructing the final Program.',
        parameters: Type.Object({stage: Type.Number()}),
        execute: async (_toolCallId, args) => ({
            content: [{type: 'text', text: `stage ${String((args as {stage: number}).stage)} observed`}],
            details: {ok: true},
        }),
    };
    const runner = createProgramFirstAgentRunner({
        readTools: [queryTool],
        executeProgram: async (program) => ({summary: {...program, status: 'completed', text: 'verified'}}),
        modelRuntime: runtime(faux),
    });

    const result = await runner.run({
        prompt: 'Inspect five dependent stages, synthesize one Program, execute it once, verify its result, then finish.',
        systemPrompt: 'Long-horizon Program-first acceptance. Preserve all earlier observations while converging on one transaction.'.padEnd(8_000, ' context'),
        provider: 'faux',
        model: 'planner',
    });

    assert.equal(result.executionMode, 'program');
    assert.equal(result.programs?.length, 1);
    assert.equal(result.programs?.[0]?.status, 'completed');
    assert.equal(result.trace.metrics.turns, 7);
    assert.equal(result.trace.metrics.readCalls, 5);
    assert.equal(result.trace.metrics.controlCalls, 1);
    const usage = result.trace.modelUsage;
    assert.ok(usage);
    assert.equal(usage.requests, 7);
    assert.ok(usage.cacheReadTokens > 0, 'later Program-first turns must read the shared prompt prefix cache');
    const promptTokens = usage.inputTokens + usage.cacheReadTokens;
    assert.ok(promptTokens > 0);
    assert.ok(usage.cacheReadTokens / promptTokens > 0.5, 'one retained Program-first run should reuse most prompt-prefix tokens after warmup');
    assert.equal(usage.costUsd, 0, 'faux long-horizon acceptance must never spend a real provider budget');
});

test('user pause before a pending tool leaves a resumable toolResult transcript', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {
            source: 'output ok = input.ok',
            input: {ok: true},
        })),
    ]);
    let executeCalls = 0;
    let pauseRequested = true;
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: async (program) => {
            executeCalls += 1;
            return {summary: {...program, status: 'completed', text: 'unexpected'}};
        },
        modelRuntime: runtime(faux),
    });

    const paused = await runner.run(
        {prompt: 'Produce output', provider: 'faux', model: 'planner'},
        {pauseRequested: () => pauseRequested},
    );
    assert.equal(paused.pausedByUser, true);
    assert.equal(executeCalls, 0, 'the pending tool stays behind the safe pause boundary');
    assert.ok(paused.continuation, 'user pause preserves an in-memory continuation');
    assert.equal(faux.state.callCount, 1, 'pause does not leak into another model turn');

    faux.appendResponses([fauxAssistantMessage('Continued after the user resumed the task.')]);
    pauseRequested = false;
    const resumed = await paused.continuation!.resume();
    assert.equal(resumed.pausedByUser, undefined);
    assert.equal(resumed.text, 'Continued after the user resumed the task.');
    assert.equal(executeCalls, 0, 'the blocked tool is not replayed behind the user’s back');
});

test('program-first runner permits compile repair before execution starts', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {source: 'not valid dsl'})),
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {source: 'output ok = input.ok', input: {ok: true}})),
        fauxAssistantMessage('Recompiled and completed.'),
    ]);
    let calls = 0;
    const execute: AgentProgramExecutor = async (program) => {
        calls += 1;
        return calls === 1
            ? {summary: {...program, status: 'invalid', error: {code: 'ERR_DSL_PARSE', message: 'bad source'}}}
            : {summary: {...program, status: 'completed', text: 'ok'}};
    };
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: execute,
        modelRuntime: runtime(faux),
    });

    const result = await runner.run({prompt: 'Produce output', provider: 'faux', model: 'planner'});

    assert.equal(calls, 2);
    assert.deepEqual(result.programs?.map((program) => program.status), ['invalid', 'completed']);
});

test('program-first runner may start a later transaction after the previous one committed', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {source: 'output ok = input.ok', input: {ok: true}})),
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {source: 'output second = input.ok', input: {ok: true}})),
        fauxAssistantMessage('Completed both committed stages.'),
    ]);
    let calls = 0;
    const execute: AgentProgramExecutor = async (program) => {
        calls += 1;
        return {summary: {...program, status: 'completed', text: 'ok'}};
    };
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: execute,
        modelRuntime: runtime(faux),
    });

    const result = await runner.run({prompt: 'Produce output', provider: 'faux', model: 'planner'});

    assert.equal(calls, 2);
    assert.deepEqual(result.programs?.map((program) => program.status), ['completed', 'completed']);
    assert.equal(result.trace.metrics.failedToolCalls, 0);
    assert.equal(result.text, 'Completed both committed stages.');
});

test('a committed stage restores planning controls so one long turn can switch tabs and transact again', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {source: 'output stage = input.stage', input: {stage: 'open'}})),
        fauxAssistantMessage(fauxToolCall('browser.switch_tab', {tabName: 'payment'})),
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {source: 'output stage = input.stage', input: {stage: 'verify'}})),
        fauxAssistantMessage('Finished the multi-stage turn.'),
    ]);
    const switches: string[] = [];
    const switchTab: AgentTool = {
        name: 'browser.switch_tab',
        label: 'browser.switch_tab',
        description: 'Switch planning World.',
        parameters: Type.Object({tabName: Type.String()}),
        execute: async (_toolCallId, params) => {
            switches.push((params as {tabName: string}).tabName);
            return {
                content: [{type: 'text' as const, text: '{"ok":true}'}],
                details: {ok: true},
            };
        },
    };
    let calls = 0;
    const execute: AgentProgramExecutor = async (program) => {
        calls += 1;
        return {summary: {...program, status: 'completed', text: 'ok'}};
    };
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        planningControlTools: [switchTab],
        executeProgram: execute,
        modelRuntime: runtime(faux),
    });

    const result = await runner.run({prompt: 'Complete a two-tab workflow', provider: 'faux', model: 'planner'});

    assert.equal(calls, 2);
    assert.deepEqual(switches, ['payment']);
    assert.deepEqual(result.programs?.map((program) => program.status), ['completed', 'completed']);
    assert.equal(result.trace.metrics.failedToolCalls, 0);
    assert.equal(result.text, 'Finished the multi-stage turn.');
});

test('program-first runner rejects model request failures instead of returning an empty success', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage([], {
            stopReason: 'error',
            errorMessage: 'connect ECONNREFUSED 127.0.0.1:43179',
        }),
    ]);
    let executed = false;
    const outcomes: unknown[] = [];
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: async (program) => {
            executed = true;
            return {summary: {...program, status: 'completed', text: 'should not run'}};
        },
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'planner'
                ? {model: faux.getModel(), streamFn: faux.streamSimple, recordOutcome: (outcome) => {outcomes.push(outcome);}}
                : null,
        },
    });

    await assert.rejects(
        () => runner.run({prompt: 'Summarize this page', provider: 'faux', model: 'planner'}),
        (error: unknown) => {
            const failure = error as {code?: string; message?: string; kind?: string};
            assert.equal(failure.code, 'ERR_AGENT_MODEL_REQUEST_FAILED');
            assert.equal(failure.kind, 'transport');
            assert.equal(failure.message, 'The model provider could not be reached. Check the provider endpoint and network connection.');
            return true;
        },
    );
    assert.equal(executed, false);
    assert.deepEqual(outcomes, [{status: 'failed', kind: 'transport'}]);
});

test('program-first runner does not promote a runtime-aborted model turn to completed', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage([], {stopReason: 'aborted'}),
    ]);
    let aborted = false;
    const signal = {
        get aborted() {return aborted;},
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
    } as unknown as AbortSignal;
    const streamFn: typeof faux.streamSimple = (model, context, options) => {
        aborted = true;
        return faux.streamSimple(model, context, options);
    };
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: async (program) => ({summary: {...program, status: 'completed', text: 'unexpected'}}),
        modelRuntime: {
            resolve: (provider, model) => provider === 'faux' && model === 'planner'
                ? {model: faux.getModel(), streamFn}
                : null,
        },
    });

    await assert.rejects(
        () => runner.run(
            {prompt: 'Finish the task.', provider: 'faux', model: 'planner'},
            {signal},
        ),
        (error: unknown) => (error as {code?: string}).code === 'ERR_AGENT_MODEL_REQUEST_FAILED',
    );
});

test('program-first runner controls a retained barrier in the same ReAct session', async () => {
    const faux = createFauxCore({provider: 'faux', models: [{id: 'planner'}]});
    faux.setResponses([
        fauxAssistantMessage(fauxToolCall('agent.execute_program', {
            source: 'fill input.target with input.value',
            input: {target: {nodeId: 'buyer'}, value: 'alice'},
        })),
        fauxAssistantMessage(fauxToolCall('debug.cross_barrier', {})),
        fauxAssistantMessage('Transaction completed and can now be verified.'),
    ]);
    let crossed = 0;
    const session = {
        materializeProgram: () => 'fill input.target with input.value',
        crossBarrier: async () => {
            crossed += 1;
            return {status: 'completed' as const, output: {filled: 'alice'}};
        },
        auditEffects: () => [],
    } as any;
    const pause = {
        continuationId: 'continuation-1',
        reason: 'barrier' as const,
        location: {programId: 'main', path: 'body.0', kind: 'fill'},
        scope: {input: {}, vars: {}, output: {}},
        world: {
            workspaceName: 'ws',
            tabName: 'main',
            pageUrl: 'https://example.test/',
            revision: {pageEpoch: 'page-1', captureRevision: 1},
        },
        effect: {
            stepId: 'fill-1',
            stepName: 'browser.fill',
            args: {nodeId: 'buyer', value: 'alice'},
            semantics: {reversibility: 'unknown'},
        },
    } as any;
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: async (program) => ({
            summary: {...program, status: 'paused', effects: []},
            debug: {session, pause},
        }),
        modelRuntime: runtime(faux),
    });

    const result = await runner.run({prompt: 'Fill buyer', provider: 'faux', model: 'planner'});

    assert.equal(crossed, 1);
    assert.deepEqual(result.trace.tools.map((tool) => tool.toolName), [
        'agent.execute_program',
        'debug.cross_barrier',
    ]);
    assert.equal(result.trace.metrics.controlCalls, 2);
    assert.equal(result.trace.metrics.failedToolCalls, 0);
    assert.equal(result.programs?.[0].status, 'completed');
    assert.equal(result.programs?.[0].text, '{"filled":"alice"}');
});

test('structured source executes directly without planner prompt smuggling', async () => {
    let called = false;
    const runner = createProgramFirstAgentRunner({
        readTools: [],
        executeProgram: async (program) => {
            called = true;
            return {summary: {...program, status: 'completed', text: 'direct'}};
        },
        modelRuntime: {resolve: () => null},
    });

    const result = await runner.run({
        prompt: 'Run supplied program',
        provider: 'unused',
        model: 'unused',
        source: 'output ok = input.ok',
        input: {ok: true},
    });

    assert.equal(called, true);
    assert.equal(result.text, 'direct');
    assert.equal(result.executionMode, 'program');
    assert.equal(result.programs?.length, 1);
});
