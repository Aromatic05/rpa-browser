import type {AgentTraceSnapshot, AgentTraceContextMetrics, AgentTraceModelUsage} from './collector';
import {createRedactionPolicy, type RedactionPolicy} from '../../security/redaction';
import {mergeAgentContextAccounts} from '../tools/context/budget';

export const mergeAgentTraceSnapshots = (
    snapshots: readonly AgentTraceSnapshot[],
    redact?: RedactionPolicy,
): AgentTraceSnapshot => {
    const policy = redact ?? createRedactionPolicy();
    const contexts = snapshots
        .map((snapshot) => snapshot.context)
        .filter((context): context is AgentTraceContextMetrics => Boolean(context));
    const modelUsages = snapshots
        .map((snapshot) => snapshot.modelUsage)
        .filter((usage): usage is AgentTraceModelUsage => Boolean(usage));
    const modelUsage = modelUsages.length === 0 ? undefined : modelUsages.reduce<AgentTraceModelUsage>((total, usage) => ({
        requests: total.requests + usage.requests,
        inputTokens: total.inputTokens + usage.inputTokens,
        outputTokens: total.outputTokens + usage.outputTokens,
        cacheReadTokens: total.cacheReadTokens + usage.cacheReadTokens,
        cacheWriteTokens: total.cacheWriteTokens + usage.cacheWriteTokens,
        totalTokens: total.totalTokens + usage.totalTokens,
        costUsd: total.costUsd + usage.costUsd,
    }), {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        costUsd: 0,
    });
    return {
        metrics: snapshots.reduce((total, snapshot) => ({
            turns: total.turns + snapshot.metrics.turns,
            toolCalls: total.toolCalls + snapshot.metrics.toolCalls,
            readCalls: total.readCalls + snapshot.metrics.readCalls,
            controlCalls: total.controlCalls + snapshot.metrics.controlCalls,
            effectCalls: total.effectCalls + snapshot.metrics.effectCalls,
            failedToolCalls: total.failedToolCalls + snapshot.metrics.failedToolCalls,
            postErrorEffectCalls: total.postErrorEffectCalls + snapshot.metrics.postErrorEffectCalls,
        }), {
            turns: 0,
            toolCalls: 0,
            readCalls: 0,
            controlCalls: 0,
            effectCalls: 0,
            failedToolCalls: 0,
            postErrorEffectCalls: 0,
        }),
        tools: snapshots
            .flatMap((snapshot) => structuredClone(snapshot.tools)
                .map((tool) => ({...tool, args: policy.redact(tool.args).value})))
            .sort((left, right) => left.startedAt - right.startedAt),
        ...(contexts.length > 0 ? {context: mergeAgentContextAccounts(contexts)} : {}),
        ...(modelUsage ? {modelUsage} : {}),
    };
};
