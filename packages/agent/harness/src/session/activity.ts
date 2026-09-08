import type {AgentRunActivityEvent} from '../execution/runtime/types';
import type {SessionId} from './types';

export type SessionActivityEvent =
    | Readonly<{kind: 'assistant_output'; text: string}>
    | Readonly<{kind: 'assistant_thinking_started'}>
    | Readonly<{kind: 'assistant_thinking_output'; text: string}>
    | Readonly<{kind: 'assistant_thinking_end'}>
    | Extract<AgentRunActivityEvent, {kind: 'tool_started' | 'tool_output_update' | 'tool_finished' | 'browser_action'}>;

export type SessionActivityListener = (sessionId: SessionId, event: SessionActivityEvent) => void;

export type SessionActivityRelay = Readonly<{
    subscribe: (listener: SessionActivityListener) => () => void;
    forward: (sessionId: SessionId, event: AgentRunActivityEvent) => void;
    flushOutput: (sessionId: SessionId) => void;
    flush: (sessionId: SessionId) => void;
}>;

export type CreateSessionActivityRelayOptions = Readonly<{
    log?: (...args: unknown[]) => void;
    flushDelayMs?: number;
    flushChars?: number;
}>;

export const createSessionActivityRelay = (
    options: CreateSessionActivityRelayOptions = {},
): SessionActivityRelay => {
    const listeners = new Set<SessionActivityListener>();
    const textBuffers = new Map<SessionId, string>();
    const textFlushTimers = new Map<SessionId, ReturnType<typeof setTimeout>>();
    const thinkingBuffers = new Map<SessionId, string>();
    const thinkingFlushTimers = new Map<SessionId, ReturnType<typeof setTimeout>>();
    const thinkingActive = new Set<SessionId>();
    const flushDelayMs = options.flushDelayMs ?? 120;
    const flushChars = options.flushChars ?? 2048;

    const publish = (sessionId: SessionId, event: SessionActivityEvent): void => {
        for (const listener of listeners) {
            try {listener(sessionId, structuredClone(event));} catch (error) {
                options.log?.('agent session activity listener failed', sessionId, error);
            }
        }
    };

    const flushOutput = (sessionId: SessionId): void => {
        const timer = textFlushTimers.get(sessionId);
        if (timer) {clearTimeout(timer); textFlushTimers.delete(sessionId);}
        const text = textBuffers.get(sessionId) ?? '';
        textBuffers.delete(sessionId);
        if (text.length > 0) {publish(sessionId, {kind: 'assistant_output', text});}
    };

    const scheduleOutputFlush = (sessionId: SessionId): void => {
        if (textFlushTimers.has(sessionId)) {return;}
        textFlushTimers.set(sessionId, setTimeout(() => {flushOutput(sessionId);}, flushDelayMs));
    };

    const flushThinking = (sessionId: SessionId): void => {
        const timer = thinkingFlushTimers.get(sessionId);
        if (timer) {clearTimeout(timer); thinkingFlushTimers.delete(sessionId);}
        const text = thinkingBuffers.get(sessionId) ?? '';
        thinkingBuffers.delete(sessionId);
        if (text.length > 0) {publish(sessionId, {kind: 'assistant_thinking_output', text});}
    };

    const scheduleThinkingFlush = (sessionId: SessionId): void => {
        if (thinkingFlushTimers.has(sessionId)) {return;}
        thinkingFlushTimers.set(sessionId, setTimeout(() => {flushThinking(sessionId);}, flushDelayMs));
    };

    const finishThinking = (sessionId: SessionId): void => {
        flushThinking(sessionId);
        if (!thinkingActive.delete(sessionId)) {return;}
        publish(sessionId, {kind: 'assistant_thinking_end'});
    };

    const flush = (sessionId: SessionId): void => {
        flushOutput(sessionId);
        finishThinking(sessionId);
    };

    const forward = (sessionId: SessionId, event: AgentRunActivityEvent): void => {
        if (event.kind === 'assistant_text_delta') {
            finishThinking(sessionId);
            const next = `${textBuffers.get(sessionId) ?? ''}${event.delta}`;
            textBuffers.set(sessionId, next);
            if (next.length >= flushChars) {flushOutput(sessionId);} else {scheduleOutputFlush(sessionId);}
            return;
        }
        if (event.kind === 'assistant_text_end') {
            finishThinking(sessionId);
            flushOutput(sessionId);
            return;
        }
        if (event.kind === 'assistant_thinking_started') {
            flushOutput(sessionId);
            finishThinking(sessionId);
            thinkingActive.add(sessionId);
            publish(sessionId, event);
            return;
        }
        if (event.kind === 'assistant_thinking_delta') {
            flushOutput(sessionId);
            const next = `${thinkingBuffers.get(sessionId) ?? ''}${event.delta}`;
            thinkingBuffers.set(sessionId, next);
            if (next.length >= flushChars) {flushThinking(sessionId);} else {scheduleThinkingFlush(sessionId);}
            return;
        }
        if (event.kind === 'assistant_thinking_end') {
            flushThinking(sessionId);
            if (thinkingActive.delete(sessionId)) {publish(sessionId, event);}
            return;
        }
        flushOutput(sessionId);
        finishThinking(sessionId);
        publish(sessionId, event);
    };

    return Object.freeze({
        subscribe: (listener: SessionActivityListener) => {
            listeners.add(listener);
            return () => {listeners.delete(listener);};
        },
        forward,
        flushOutput,
        flush,
    });
};
