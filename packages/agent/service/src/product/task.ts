import type {SessionState} from '@rpa/harness/session';

export type TerminalSessionState = Extract<SessionState, 'completed' | 'failed' | 'cancelled' | 'interrupted'>;

const TERMINAL_SESSION_STATES: ReadonlySet<SessionState> = new Set([
    'completed',
    'failed',
    'cancelled',
    'interrupted',
]);

export const isTerminalSessionState = (state: SessionState): state is TerminalSessionState =>
    TERMINAL_SESSION_STATES.has(state);
