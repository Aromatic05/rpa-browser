import type {AgentExecutionMode, AgentRunAttachment, AgentRunResult} from '../execution/runtime/types';
import type {AgentRunReport} from '../execution/report/contracts';
import type {
    InteractionId,
    InteractionKind,
    InteractionStatus,
} from '../agent/interaction/index';

export type SessionId = string;
export type {InteractionId, InteractionKind, InteractionStatus, RunId} from '../agent/interaction/index';

export type SessionInteractionView = Readonly<{
    id: InteractionId;
    kind: InteractionKind;
    status: InteractionStatus;
    revision: number;
    deadlineAt: number;
}>;

export type SessionInteractionPolicy = 'interactive' | 'headless';

/**
 * A session is `running` from creation until the runner settles it. Terminal and
 * retained states never move again once recorded:
 * - `paused`       the run finished but left a program paused for a later human
 *                  approval / control re-entry.
 * - `completed`    the run finished with no paused or failed program.
 * - `failed`       the runner threw or reported a failed/aborted program.
 * - `cancelled`    the session was aborted externally before the runner settled.
 * - `interrupted`  the session was active at service restart with no durable
 *                  continuation; it is derived, non-resumable and terminal.
 */
export type SessionState = 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'interrupted';

export type TerminalSessionState = Exclude<SessionState, 'running' | 'paused'>;

const TERMINAL_SESSION_STATES: ReadonlySet<SessionState> = new Set([
    'completed',
    'failed',
    'cancelled',
    'interrupted',
]);

export const isTerminalSessionState = (state: SessionState): state is TerminalSessionState =>
    TERMINAL_SESSION_STATES.has(state);

export type SessionRequestSummary = Readonly<{
    prompt: string;
    attachments?: readonly AgentRunAttachment[];
    provider: string;
    model: string;
    conversationId?: string;
    conversationTurnId?: string;
    executionMode?: AgentExecutionMode;
    source?: string;
}>;

export type SessionError = Readonly<{
    code: string;
    message: string;
}>;

export type SessionSnapshot = Readonly<{
    sessionId: SessionId;
    state: SessionState;
    createdAt: number;
    startedAt: number;
    endedAt: number | null;
    request: SessionRequestSummary;
    result: AgentRunResult | null;
    error: SessionError | null;
    reportAvailable: boolean;
    resumable: boolean;
    interactions: ReadonlyArray<SessionInteractionView>;
}>;

export type SessionReport = Readonly<{
    sessionId: SessionId;
    report: AgentRunReport | null;
}>;
