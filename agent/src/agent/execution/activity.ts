import type {AgentEvent} from '@earendil-works/pi-agent-core';
import type {AgentRunControl} from './types';

/** Project Pi's structured assistant stream into product activity events. */
export const emitVisibleAgentActivity = (event: AgentEvent, control?: AgentRunControl): void => {
    const emit = control?.onActivity;
    if (!emit) {return;}
    try {
        if (event.type === 'message_update') {
            const update = event.assistantMessageEvent;
            if (update.type === 'text_delta' && update.delta.length > 0) {
                emit({kind: 'assistant_text_delta', delta: update.delta});
            } else if (update.type === 'thinking_start') {
                emit({kind: 'assistant_thinking_started'});
            } else if (update.type === 'thinking_delta' && update.delta.length > 0) {
                emit({kind: 'assistant_thinking_delta', delta: update.delta});
            } else if (update.type === 'thinking_end') {
                emit({kind: 'assistant_thinking_end'});
            }
            return;
        }
        if (event.type === 'message_end') {
            const message = event.message as {role?: string};
            if (message.role === 'assistant') {
                emit({kind: 'assistant_text_end'});
            }
        }
    } catch {
        // Product telemetry must never be able to interrupt the Agent loop.
    }
};
