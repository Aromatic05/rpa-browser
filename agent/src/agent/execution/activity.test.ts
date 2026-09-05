import assert from 'node:assert/strict';
import test from 'node:test';
import type {AgentEvent} from '@earendil-works/pi-agent-core';
import {emitVisibleAgentActivity} from './activity';
import type {AgentRunActivityEvent, AgentRunControl} from './types';

const messageUpdate = (assistantMessageEvent: object): AgentEvent => ({
    type: 'message_update',
    message: {} as never,
    assistantMessageEvent: assistantMessageEvent as never,
});

test('Pi thinking lifecycle is projected as structured activity instead of parsed text tags', () => {
    const events: AgentRunActivityEvent[] = [];
    const control: AgentRunControl = {onActivity: (event) => {events.push(event);}};

    emitVisibleAgentActivity(messageUpdate({type: 'thinking_start', contentIndex: 0, partial: {}}), control);
    emitVisibleAgentActivity(messageUpdate({type: 'thinking_delta', contentIndex: 0, delta: 'Inspecting', partial: {}}), control);
    emitVisibleAgentActivity(messageUpdate({type: 'thinking_end', contentIndex: 0, content: 'Inspecting', partial: {}}), control);
    emitVisibleAgentActivity(messageUpdate({type: 'text_delta', contentIndex: 1, delta: 'Done', partial: {}}), control);

    assert.deepEqual(events, [
        {kind: 'assistant_thinking_started'},
        {kind: 'assistant_thinking_delta', delta: 'Inspecting'},
        {kind: 'assistant_thinking_end'},
        {kind: 'assistant_text_delta', delta: 'Done'},
    ]);
});
