import test from 'node:test';
import assert from 'node:assert/strict';
import type { AgentTaskView } from "../../contracts/product";
import { projectChatTranscript } from '../chatProjection.js';

const task = (overrides: Partial<AgentTaskView> = {}): AgentTaskView => ({
    taskId: 'task-1',
    status: 'running',
    title: 'Fill the order form',
    promptSummary: 'Fill the order form',
    timeline: [],
    reportAvailable: false,
    resumable: false,
    ...overrides,
});

test('an empty or missing task yields an empty transcript without fabrication', () => {
    assert.deepEqual(projectChatTranscript(undefined), { blocks: [], active: false });
    assert.deepEqual(projectChatTranscript(task()), { blocks: [], active: true });
});

test('the transcript projects semantic blocks and never raw tool rows or durations', () => {
    const transcript = projectChatTranscript(task({
        timeline: [
            { kind: 'task_created', summary: 'Fill the order form', at: 1 },
            { kind: 'assistant_output', text: 'On it.', at: 2 },
            { kind: 'tool_started', callIndex: 1, toolName: 'browser.fill', classification: 'effect', at: 3 },
            { kind: 'tool_finished', callIndex: 1, toolName: 'browser.fill', status: 'succeeded', durationMs: 812, at: 4 },
            { kind: 'effect_applied', summary: '填写 [搜索框]', status: 'ok', at: 5 },
            { kind: 'phase_changed', phase: 'executing', at: 6 },
            { kind: 'report_ready', at: 7 },
        ],
    }));
    assert.deepEqual(
        transcript.blocks.map((block) => block.kind),
        ['user_message', 'assistant_message', 'browser_action', 'artifact'],
    );
    const serialized = JSON.stringify(transcript.blocks);
    for (const banned of ['browser.fill', '812', 'tool_started', 'phase_changed', 'executing']) {
        assert.equal(serialized.includes(banned), false, `chat transcript must not contain ${banned}`);
    }
});

test('consecutive assistant output merges into one growing message block', () => {
    const transcript = projectChatTranscript(task({
        timeline: [
            { kind: 'assistant_output', text: 'First ', at: 1 },
            { kind: 'assistant_output', text: 'then more.', at: 2 },
        ],
    }));
    assert.equal(transcript.blocks.length, 1);
    const block = transcript.blocks[0];
    assert.ok(block);
    if (block.kind !== 'assistant_message') {
        throw new Error('expected a single assistant message block');
    }
    assert.equal(block.text, 'First then more.');
    assert.equal(block.streaming, true, 'streaming while running');
});

test('content timeline hides approval/recovery headlines while trusted timeline preserves them', () => {
    const source = task({
        timeline: [
            {kind: 'interaction_requested', interactionKind: 'approval', summary: 'browser.submit · irreversible', at: 1},
            {kind: 'interaction_requested', interactionKind: 'recovery_decision', summary: 'Retry destructive submit?', at: 2},
            {kind: 'interaction_requested', interactionKind: 'clarification', summary: 'Which vendor?', at: 3},
            {kind: 'interaction_requested', summary: 'unknown interaction headline', at: 4},
        ],
    });
    const content = projectChatTranscript(source);
    assert.deepEqual(content.blocks.map((block) => block.kind === 'interaction_note' ? block.summary : ''), [
        'Confirmation required',
        'Recovery confirmation required',
        'Which vendor?',
        'Confirmation required',
    ]);
    const trusted = projectChatTranscript(source, {trustedInteractionSurface: true});
    assert.deepEqual(trusted.blocks.map((block) => block.kind === 'interaction_note' ? block.summary : ''), [
        'browser.submit · irreversible',
        'Retry destructive submit?',
        'Which vendor?',
        'unknown interaction headline',
    ]);
});

test('a waiting task surfaces its pending interaction and terminal tasks settle in place', () => {
    const waiting = projectChatTranscript(task({
        status: 'waiting_for_user',
        interaction: {
            kind: 'approval',
            interactionToken: 'tok',
            effectName: 'Submit order',
            risk: 'irreversible',
        },
    }));
    assert.equal(waiting.pendingInteraction?.kind, 'approval');
    assert.equal(waiting.active, true);

    const done = projectChatTranscript(task({ status: 'completed' }));
    assert.equal(done.outcome, 'Task completed');
    assert.equal(done.active, false);
    assert.equal(done.pendingInteraction, undefined);
});
