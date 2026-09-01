import type {AgentEvent} from '@earendil-works/pi-agent-core';
import type {AgentRunControl} from './types';

/**
 * Projects only user-visible assistant text from the pi-agent event stream.
 * Thinking/reasoning deltas are intentionally excluded from the product stream.
 */
export const emitVisibleAgentActivity = (event: AgentEvent, control?: AgentRunControl): void => {
    const emit = control?.onActivity;
    if (!emit) {return;}
    try {
        if (event.type === 'message_update') {
            const update = event.assistantMessageEvent;
            if (update.type === 'text_delta' && update.delta.length > 0) {
                emit({kind: 'assistant_text_delta', delta: update.delta});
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
