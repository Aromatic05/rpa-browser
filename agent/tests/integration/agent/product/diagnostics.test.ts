import test from 'node:test';
import assert from 'node:assert/strict';
import type {AgentRunReport} from '../../../../src/agent/report/contracts';
import type {SessionSnapshot} from '../../../../src/agent/service/session/types';
import {projectTaskDiagnostics} from '../../../../src/agent/product/diagnostics';

const snapshot = (): SessionSnapshot => ({
    sessionId: 'session-1',
    state: 'completed',
    createdAt: 10,
    startedAt: 11,
    endedAt: 20,
    request: {
        prompt: 'SECRET_PROMPT',
        attachments: [{
            attachmentId: 'a1',
            name: 'secret.txt',
            kind: 'text',
            mediaType: 'text/plain',
            size: 17,
            text: 'SECRET_ATTACHMENT',
        }],
        provider: 'provider-a',
        model: 'model-a',
        executionMode: 'program',
        source: 'SECRET_REQUEST_SOURCE',
    },
    result: null,
    error: null,
    reportAvailable: true,
    resumable: false,
    interactions: [],
});

const report = (): AgentRunReport => ({
    schema: 'rpa.agent.run-report',
    schemaVersion: 1,
    run: {provider: 'provider-a', model: 'model-a', executionMode: 'program'},
    terminal: {status: 'completed', output: 'SECRET_OUTPUT'},
    toolMetrics: {
        turns: 3,
        toolCalls: 7,
        readCalls: 4,
        controlCalls: 1,
        effectCalls: 2,
        failedToolCalls: 1,
        postErrorEffectCalls: 0,
        repair: {rewindCalls: 1, rollbackCalls: 2, patchCalls: 3, recomputeCalls: 4, refreshCalls: 5},
    },
    world: {revisionsObserved: []},
    toolCalls: [{
        toolCallId: 'secret-tool-id',
        toolName: 'browser.fill',
        classification: 'effect',
        isError: false,
        startedAt: 12,
        durationMs: 1,
        args: {selector: '#SECRET_SELECTOR', value: 'SECRET_TOOL_ARG'},
        redactedPaths: [],
        worldBefore: null,
        worldAfter: null,
    }],
    effects: {
        availability: 'not-exposed',
        worldEffectCalls: null,
        failedWorldChangingEffects: [],
        compensationEffects: [],
        records: [],
    },
    programs: [{
        index: 0,
        status: 'completed',
        source: 'SECRET_PROGRAM_SOURCE',
        inputKeys: ['secret-input-key'],
        output: 'SECRET_PROGRAM_OUTPUT',
        effectsExposed: false,
        effectCount: null,
    }],
    savedArtifacts: [],
    context: {
        lastChars: 1200,
        lastBytes: 1400,
        peakChars: 2000,
        peakBytes: 2400,
        turns: [
            {turn: 1, chars: 1000, bytes: 1200},
            {turn: 2, chars: 2000, bytes: 2400, exceededBudget: true},
        ],
    },
    modelUsage: {
        requests: 3,
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 80,
        cacheWriteTokens: 10,
        totalTokens: 120,
        promptCacheReadRatio: 0.8,
        costUsd: 0.0123,
    },
});

test('Developer task diagnostics expose accounting and session health without raw Agent report payloads', () => {
    const diagnostics = projectTaskDiagnostics(snapshot(), report());
    assert.equal(diagnostics.sessionId, 'session-1');
    assert.deepEqual(diagnostics.run, {provider: 'provider-a', model: 'model-a', executionMode: 'program'});
    assert.deepEqual(diagnostics.context, {
        lastChars: 1200,
        lastBytes: 1400,
        peakChars: 2000,
        peakBytes: 2400,
        exceededBudgetTurns: 1,
        turns: [
            {turn: 1, chars: 1000, bytes: 1200, exceededBudget: false},
            {turn: 2, chars: 2000, bytes: 2400, exceededBudget: true},
        ],
    });
    assert.equal(diagnostics.modelUsage?.cacheReadTokens, 80);
    assert.equal(diagnostics.modelUsage?.promptCacheReadRatio, 0.8);
    assert.equal(diagnostics.toolMetrics?.repair.recomputeCalls, 4);

    const serialized = JSON.stringify(diagnostics);
    for (const secret of [
        'SECRET_PROMPT',
        'SECRET_ATTACHMENT',
        'SECRET_REQUEST_SOURCE',
        'SECRET_OUTPUT',
        'SECRET_SELECTOR',
        'SECRET_TOOL_ARG',
        'SECRET_PROGRAM_SOURCE',
        'SECRET_PROGRAM_OUTPUT',
        'secret-tool-id',
        'secret-input-key',
    ]) {
        assert.equal(serialized.includes(secret), false, `${secret} must not enter Developer diagnostics`);
    }
});

test('running diagnostics remain useful before a report exists', () => {
    const running: SessionSnapshot = {
        ...snapshot(),
        state: 'running',
        endedAt: null,
        reportAvailable: false,
        request: {...snapshot().request, executionMode: 'react-baseline'},
    };
    const diagnostics = projectTaskDiagnostics(running, null);
    assert.equal(diagnostics.state, 'running');
    assert.equal(diagnostics.run.executionMode, 'react-baseline');
    assert.equal(diagnostics.context, undefined);
    assert.equal(diagnostics.modelUsage, undefined);
    assert.equal(diagnostics.toolMetrics, undefined);
});
