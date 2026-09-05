import type {AgentRunReport} from '../report/contracts';
import type {SessionSnapshot} from '../service/session/types';
import type {ProductTaskDiagnostics} from './types';

const executionMode = (snapshot: SessionSnapshot, report: AgentRunReport | null): ProductTaskDiagnostics['run']['executionMode'] => {
    if (report) {return report.run.executionMode;}
    const mode = snapshot.request.executionMode;
    return mode === 'program' || mode === 'react-baseline' ? mode : 'unknown';
};

export const projectTaskDiagnostics = (
    snapshot: SessionSnapshot,
    report: AgentRunReport | null,
): ProductTaskDiagnostics => {
    const context = report?.context;
    const modelUsage = report?.modelUsage;
    const toolMetrics = report?.toolMetrics;
    return Object.freeze({
        taskId: snapshot.sessionId,
        sessionId: snapshot.sessionId,
        state: snapshot.state,
        resumable: snapshot.resumable,
        reportAvailable: snapshot.reportAvailable,
        createdAt: snapshot.createdAt,
        startedAt: snapshot.startedAt,
        endedAt: snapshot.endedAt,
        run: Object.freeze({
            provider: report?.run.provider ?? snapshot.request.provider,
            model: report?.run.model ?? snapshot.request.model,
            executionMode: executionMode(snapshot, report),
        }),
        ...(context ? {context: Object.freeze({
            lastChars: context.lastChars,
            lastBytes: context.lastBytes,
            peakChars: context.peakChars,
            peakBytes: context.peakBytes,
            exceededBudgetTurns: context.turns.filter((turn) => turn.exceededBudget === true).length,
            turns: Object.freeze(context.turns.map((turn) => Object.freeze({
                turn: turn.turn,
                chars: turn.chars,
                bytes: turn.bytes,
                exceededBudget: turn.exceededBudget === true,
            }))),
        })} : {}),
        ...(modelUsage ? {modelUsage: Object.freeze({...modelUsage})} : {}),
        ...(toolMetrics ? {toolMetrics: Object.freeze({
            turns: toolMetrics.turns,
            toolCalls: toolMetrics.toolCalls,
            readCalls: toolMetrics.readCalls,
            controlCalls: toolMetrics.controlCalls,
            effectCalls: toolMetrics.effectCalls,
            failedToolCalls: toolMetrics.failedToolCalls,
            postErrorEffectCalls: toolMetrics.postErrorEffectCalls,
            repair: Object.freeze({...toolMetrics.repair}),
        })} : {}),
    });
};
