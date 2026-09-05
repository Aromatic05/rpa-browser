import test from 'node:test';
import assert from 'node:assert/strict';
import type {AgentEvent} from '@earendil-works/pi-agent-core';
import {createAgentTraceCollector} from '../../../../src/agent/trace/collector';
import type {AgentRunActivityEvent} from '../../../../src/agent/execution/types';

const start = (toolCallId: string, toolName: string): AgentEvent => ({
    type: 'tool_execution_start', toolCallId, toolName, args: {},
});
const update = (toolCallId: string, toolName: string): AgentEvent => ({
    type: 'tool_execution_update',
    toolCallId,
    toolName,
    args: {},
    partialResult: {content: [{type: 'text', text: 'must stay inside Pi/tool boundary'}]},
});
const end = (toolCallId: string, toolName: string, isError: boolean): AgentEvent => ({
    type: 'tool_execution_end',
    toolCallId,
    toolName,
    isError,
    result: {content: [], details: {}},
});

const turnEnd = (input: number, cacheRead: number, cacheWrite: number, output: number): AgentEvent => ({
    type: 'turn_end',
    message: {
        role: 'assistant',
        content: [],
        api: 'faux',
        provider: 'faux',
        model: 'faux-1',
        usage: {
            input,
            output,
            cacheRead,
            cacheWrite,
            totalTokens: input + output + cacheRead + cacheWrite,
            cost: {input: 0.01, output: 0.02, cacheRead: 0.003, cacheWrite: 0.004, total: 0.037},
        },
        stopReason: 'toolUse',
        timestamp: 1,
    },
    toolResults: [],
});

test('trace distinguishes pure reads, execution controls, effects and post-error effects', async () => {
    let revision = 0;
    const trace = createAgentTraceCollector({
        classifyToolCall: (name) => name === 'read' ? 'read' : name === 'control' ? 'control' : 'effect',
        readWorldRevision: () => ({pageEpoch: 'p1', captureRevision: revision++, freshness: 'fresh'}),
    });
    await trace.handle(start('1', 'read'));
    await trace.handle(end('1', 'read', true));
    await trace.handle(start('2', 'control'));
    await trace.handle(end('2', 'control', false));
    await trace.handle(start('3', 'effect'));
    await trace.handle(end('3', 'effect', false));

    const snapshot = trace.snapshot();
    assert.equal(snapshot.metrics.toolCalls, 3);
    assert.equal(snapshot.metrics.readCalls, 1);
    assert.equal(snapshot.metrics.controlCalls, 1);
    assert.equal(snapshot.metrics.effectCalls, 1);
    assert.equal(snapshot.metrics.failedToolCalls, 1);
    assert.equal(snapshot.metrics.postErrorEffectCalls, 1);
    assert.equal(snapshot.tools[0]?.worldBefore?.captureRevision, 0);
    assert.equal(snapshot.tools[0]?.worldAfter?.captureRevision, 1);
});

test('trace projects tool output streaming state without forwarding raw partial results', async () => {
    const activity: AgentRunActivityEvent[] = [];
    const trace = createAgentTraceCollector({
        classifyToolCall: () => 'read',
        onActivity: (event) => {activity.push(event);},
    });
    await trace.handle(start('stream-1', 'browser.snapshot'));
    await trace.handle(update('stream-1', 'browser.snapshot'));
    await trace.handle(end('stream-1', 'browser.snapshot', false));

    assert.deepEqual(activity.map((event) => event.kind), ['tool_started', 'tool_output_update', 'tool_finished']);
    assert.equal(JSON.stringify(activity).includes('must stay inside Pi/tool boundary'), false);
});

test('trace aggregates provider-reported model usage and prompt cache accounting per run', async () => {
    const trace = createAgentTraceCollector({classifyToolCall: () => 'read'});
    await trace.handle(turnEnd(100, 0, 80, 20));
    await trace.handle(turnEnd(25, 75, 20, 10));
    await trace.handle(turnEnd(10, 90, 0, 5));

    const snapshot = trace.snapshot();
    assert.equal(snapshot.metrics.turns, 3);
    assert.deepEqual(snapshot.modelUsage, {
        requests: 3,
        inputTokens: 135,
        outputTokens: 35,
        cacheReadTokens: 165,
        cacheWriteTokens: 100,
        totalTokens: 435,
        costUsd: 0.11099999999999999,
    });
});
