import type {GuidanceMode, InteractionRecord} from '@rpa/harness/interaction';
import {isTerminalSessionState, type SessionManager} from '@rpa/harness/session';
import type {WorkspaceActivityCoordinator} from '@rpa/shared/activity';
import {promptSummaryFrom} from '../projection';
import type {ProductEventSink} from './log';

const ASSET_REF_KINDS = new Set(['procedure', 'recovery', 'demonstration', 'page_knowledge', 'automation']);

const parseSavedReference = (savedReference: string): {kind: string; name?: string} => {
    const separator = savedReference.indexOf(':');
    if (separator <= 0) {return {kind: 'asset'};}
    const kind = savedReference.slice(0, separator);
    const name = savedReference.slice(separator + 1).trim();
    if (!ASSET_REF_KINDS.has(kind) || name.length === 0 || name.length > 120) {return {kind: 'asset'};}
    return {kind, name};
};

const interactionHeadline = (record: {
    payload:
        | {kind: 'approval'; actionName: string}
        | {kind: 'clarification'; question: string}
        | {kind: 'recovery_decision'; failureSummary: string}
        | {kind: 'takeover'; reason: string};
}): string => {
    switch (record.payload.kind) {
        case 'approval': return record.payload.actionName;
        case 'clarification': return record.payload.question;
        case 'recovery_decision': return record.payload.failureSummary;
        case 'takeover': return record.payload.reason;
    }
};

const resolvedDecisionSummary = (record: {kind: string; decision: InteractionRecord['decision']}): string => {
    const decision = record.decision;
    if (decision?.kind === 'returnControl') {return `Returned control (${decision.mode})`;}
    if (decision?.kind === 'choose') {return `Chose ${decision.optionId}`;}
    if (decision?.kind === 'answer') {return 'Answered';}
    if (decision?.kind === 'deny') {return 'Denied';}
    if (decision?.kind === 'approve') {return 'Approved';}
    if (decision?.kind === 'cancel') {return 'Cancelled';}
    if (decision?.kind === 'expire') {return 'Expired';}
    return 'Resolved';
};

const guidanceCompletedEvent = (
    mode: GuidanceMode,
    savedReference: string | undefined,
): Parameters<ProductEventSink['append']>[1] => {
    const saved = savedReference ? parseSavedReference(savedReference) : undefined;
    return {
        kind: 'human_guidance_completed',
        mode,
        ...(saved?.kind === undefined ? {} : {savedAssetKind: saved.kind}),
        ...(saved?.name === undefined ? {} : {savedAssetRef: saved.name}),
    };
};

type TaskTracker = {
    seen: boolean;
    terminated: boolean;
    reportEmitted: boolean;
    effectsEmitted: Set<string>;
    toolCalls: Map<string, number>;
    nextToolCallIndex: number;
    interactions: Map<string, string>;
    guidance: Map<string, 'offered' | 'active'>;
};

export type ProductEventProjection = Readonly<{
    sync: () => void;
}>;

export const createProductEventProjection = (input: Readonly<{
    manager: SessionManager;
    activity: WorkspaceActivityCoordinator;
    events: ProductEventSink;
}>): ProductEventProjection => {
    const {manager, activity, events} = input;
    const trackers = new Map<string, TaskTracker>();

    const trackerOf = (taskId: string): TaskTracker => {
        const existing = trackers.get(taskId);
        if (existing) {return existing;}
        const created: TaskTracker = {
            seen: false,
            terminated: false,
            reportEmitted: false,
            effectsEmitted: new Set(),
            toolCalls: new Map(),
            nextToolCallIndex: 1,
            interactions: new Map(),
            guidance: new Map(),
        };
        trackers.set(taskId, created);
        return created;
    };

    const boundedArgsSummary = (value: unknown): string | undefined => {
        let text: string;
        try {text = JSON.stringify(value);} catch {text = String(value);}
        if (!text || text === '{}' || text === 'undefined') {return undefined;}
        return text.length <= 600 ? text : `${text.slice(0, 599)}…`;
    };

    const ensureTaskCreated = (taskId: string): void => {
        const tracker = trackerOf(taskId);
        if (tracker.seen) {return;}
        const snapshot = manager.status(taskId);
        if (!snapshot) {return;}
        events.append(taskId, {
            kind: 'task_created',
            promptSummary: promptSummaryFrom(snapshot.request.prompt),
            startedAt: snapshot.createdAt,
        });
        tracker.seen = true;
    };

    manager.subscribeActivity((taskId, activity) => {
        ensureTaskCreated(taskId);
        const tracker = trackerOf(taskId);
        if (activity.kind === 'assistant_output') {
            if (activity.text.length > 0) {events.append(taskId, {kind: 'assistant_output', text: activity.text});}
            return;
        }
        if (activity.kind === 'browser_action') {return;}
        if (
            activity.kind === 'assistant_thinking_started'
            || activity.kind === 'assistant_thinking_output'
            || activity.kind === 'assistant_thinking_end'
        ) {return;}
        if (activity.kind === 'tool_started') {
            const callIndex = tracker.nextToolCallIndex++;
            tracker.toolCalls.set(activity.toolCallId, callIndex);
            const argsSummary = boundedArgsSummary(activity.args);
            events.append(taskId, {
                kind: 'tool_started',
                callIndex,
                toolName: activity.toolName,
                classification: activity.classification,
                ...(argsSummary === undefined ? {} : {argsSummary}),
            });
            return;
        }
        if (activity.kind === 'tool_output_update') {return;}
        const callIndex = tracker.toolCalls.get(activity.toolCallId) ?? tracker.nextToolCallIndex++;
        tracker.toolCalls.delete(activity.toolCallId);
        events.append(taskId, {
            kind: 'tool_finished',
            callIndex,
            toolName: activity.toolName,
            status: activity.isError ? 'failed' : 'succeeded',
            durationMs: activity.durationMs,
        });
    });

    const appendGuidanceStarted = (
        taskId: string,
        record: {payload: InteractionRecord['payload']},
    ): void => {
        const current = activity.read().activity;
        const activeMode: GuidanceMode = current?.kind === 'agent'
            && current.ownerId === taskId
            && current.humanControl !== 'none'
            ? current.humanControl
            : 'manual';
        events.append(taskId, {
            kind: 'human_guidance_started',
            mode: activeMode,
            purpose: record.payload.kind === 'takeover' ? record.payload.reason : 'human guidance',
        });
    };

    const sync = (): void => {
        manager.expireStale();
        manager.sweepOrphans();
        const snapshots = manager.list();
        const retainedTaskIds = new Set(snapshots.map((snapshot) => snapshot.sessionId));
        for (const taskId of trackers.keys()) {
            if (retainedTaskIds.has(taskId)) {continue;}
            trackers.delete(taskId);
            events.delete(taskId);
        }
        for (const snapshot of snapshots) {
            const taskId = snapshot.sessionId;
            const tracker = trackerOf(taskId);
            ensureTaskCreated(taskId);

            for (const record of manager.listInteractions(taskId) ?? []) {
                const previous = tracker.interactions.get(record.id);
                if (previous === undefined) {
                    events.append(taskId, {
                        kind: 'interaction_requested',
                        interactionKind: record.kind,
                        headline: interactionHeadline(record),
                        deadlineAt: record.deadlineAt,
                    });
                    if (record.status === 'pending') {
                        if (record.kind === 'takeover') {
                            if (record.stage === 'active') {appendGuidanceStarted(taskId, record);}
                            tracker.guidance.set(record.id, record.stage === 'active' ? 'active' : 'offered');
                        }
                    } else if (record.decision?.kind === 'returnControl') {
                        events.append(taskId, {
                            kind: 'human_guidance_started',
                            mode: record.decision.mode,
                            purpose: 'human guidance',
                        });
                        events.append(taskId, {
                            kind: 'interaction_resolved',
                            interactionKind: record.kind,
                            decisionSummary: resolvedDecisionSummary(record),
                        });
                        events.append(taskId, guidanceCompletedEvent(record.decision.mode, record.decision.savedReference));
                    } else {
                        events.append(taskId, {
                            kind: 'interaction_resolved',
                            interactionKind: record.kind,
                            decisionSummary: resolvedDecisionSummary(record),
                        });
                    }
                } else if (record.status === 'pending') {
                    if (
                        record.kind === 'takeover'
                        && record.stage === 'active'
                        && tracker.guidance.get(record.id) !== 'active'
                    ) {
                        appendGuidanceStarted(taskId, record);
                        tracker.guidance.set(record.id, 'active');
                    }
                } else if (previous !== record.status) {
                    events.append(taskId, {
                        kind: 'interaction_resolved',
                        interactionKind: record.kind,
                        decisionSummary: resolvedDecisionSummary(record),
                    });
                    if (record.decision?.kind === 'returnControl') {
                        events.append(taskId, guidanceCompletedEvent(record.decision.mode, record.decision.savedReference));
                    }
                }
                tracker.interactions.set(record.id, record.status);
                if (record.status !== 'pending') {tracker.guidance.delete(record.id);}
            }

            const programs = snapshot.result?.programs ?? [];
            programs.forEach((program, programIndex) => {
                for (const effect of program.effects ?? []) {
                    const key = `${programIndex}:${effect.sequence}`;
                    if (tracker.effectsEmitted.has(key)) {continue;}
                    tracker.effectsEmitted.add(key);
                    events.append(taskId, {
                        kind: 'effect_applied',
                        summary: effect.stepName,
                        status: effect.status === 'succeeded' ? 'succeeded' : 'failed',
                    });
                }
            });

            if (isTerminalSessionState(snapshot.state) && !tracker.terminated) {
                events.append(taskId, {kind: 'task_terminated', outcome: snapshot.state});
                tracker.terminated = true;
            }
            if (snapshot.reportAvailable && !tracker.reportEmitted) {
                events.append(taskId, {kind: 'report_ready'});
                tracker.reportEmitted = true;
            }
        }
    };

    return Object.freeze({sync});
};
