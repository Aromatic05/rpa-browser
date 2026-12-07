import type {AgentToolClassification} from '../tools/policy';
import type {AgentContextAccount} from '../tools/context/budget';
import type {ObservedWorldRevision} from '../../world/contracts';

export type AgentWorldRevision = ObservedWorldRevision;

export type AgentToolActivityEvent =
    | Readonly<{
        kind: 'tool_started';
        toolCallId: string;
        toolName: string;
        classification: AgentToolClassification;
        args: unknown;
        startedAt: number;
    }>
    | Readonly<{
        kind: 'tool_finished';
        toolCallId: string;
        toolName: string;
        classification: AgentToolClassification;
        isError: boolean;
        durationMs: number;
    }>
    | Readonly<{
        kind: 'tool_output_update';
        toolCallId: string;
        toolName: string;
        classification: AgentToolClassification;
    }>;

export type AgentToolTrace = {
    toolCallId: string;
    toolName: string;
    classification: AgentToolClassification;
    args: unknown;
    startedAt: number;
    endedAt?: number;
    isError?: boolean;
    errorCode?: string;
    worldBefore?: AgentWorldRevision | null;
    worldAfter?: AgentWorldRevision | null;
};

export type AgentTraceContextMetrics = AgentContextAccount;

export type AgentTraceModelUsage = Readonly<{
    requests: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    totalTokens: number;
    costUsd: number;
}>;

export type AgentTraceSnapshot = {
    metrics: {
        turns: number;
        toolCalls: number;
        readCalls: number;
        controlCalls: number;
        effectCalls: number;
        failedToolCalls: number;
        postErrorEffectCalls: number;
    };
    tools: AgentToolTrace[];
    context?: AgentTraceContextMetrics;
    modelUsage?: AgentTraceModelUsage;
};
