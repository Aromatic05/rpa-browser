import type {AgentToolClassification} from '../tools/policy';
import type {AgentContextAccount} from '../tools/context/budget';

export type AgentWorldRevision = {
    pageEpoch: string;
    captureRevision: number;
    freshness: 'missing' | 'dirty' | 'navigation' | 'fresh';
};

export type AgentToolTrace = {
    toolCallId: string;
    toolName: string;
    classification: AgentToolClassification;
    args: unknown;
    startedAt: number;
    endedAt?: number;
    isError?: boolean;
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
