import type { Page } from 'playwright';
import type { RecorderEvent } from '../capture/recorder';
import type { RecordingState } from './contracts';
import type { StepName, StepUnion } from '@rpa/script/steps';
import type { NormalizeContext } from '../normalizer';
import { flushPendingChoiceEvents as flushChoiceEventsFromNormalizer } from '../normalizer/select_option';
import { insertRecordingStepByCausalSeq } from './order';

type PendingFlushOptions = { exceptKey?: string; workspaceName?: string; page?: Page };

type PendingFlushHooks = {
    toStep: (event: RecorderEvent) => StepUnion | null;
    enrichRecordedStep: (state: RecordingState, recordingToken: string, sourceTabName: string, step: StepUnion) => StepUnion;
    startRecordedStepEnrichment: (input: {
        state: RecordingState;
        recordingToken: string;
        stepId: string;
        event: RecorderEvent;
        page?: Page;
        workspaceName: string;
        stepName: StepName;
        ts?: number;
        tabName?: string;
    }) => void;
};

export const isFillLikeEvent = (event: RecorderEvent): boolean => {
    return (event.type === 'input' || event.type === 'change' || event.type === 'paste' || event.type === 'date')
        && typeof event.selector === 'string'
        && event.selector.trim().length > 0
        && typeof event.value === 'string';
};

export const fillEventKey = (tabName: string, selector: string, framePath?: RecorderEvent['framePath']): string =>
    JSON.stringify([tabName, framePath ?? [], selector]);

export const queuePendingFillEvent = (
    state: RecordingState,
    recordingToken: string,
    tabName: string,
    event: RecorderEvent,
    recordSeq?: number,
): void => {
    const selector = (event.selector || '').trim();
    if (!selector) {return;}
    let pending = state.pendingFillEvents.get(recordingToken);
    if (!pending) {
        pending = new Map();
        state.pendingFillEvents.set(recordingToken, pending);
    }
    const key = fillEventKey(tabName, selector, event.framePath);
    const existing = pending.get(key);
    pending.set(key, {
        event: {...event, selector},
        tabName,
        // Pending fill coalescing may replace input with a later change/blur
        // carrying the same final value. That later evidence must not move the
        // user's original fill action after intervening actions.
        recordSeq: existing ? existing.recordSeq : recordSeq,
    });
};

export const flushPendingFillEvents = (
    state: RecordingState,
    recordingToken: string,
    options?: PendingFlushOptions,
    hooks?: PendingFlushHooks,
): void => {
    const pending = state.pendingFillEvents.get(recordingToken);
    if (!pending || pending.size === 0) {return;}
    if (!hooks) {
        if (options?.exceptKey) {
            pending.delete(options.exceptKey);
        }
        if (pending.size === 0) {
            state.pendingFillEvents.delete(recordingToken);
        }
        return;
    }
    const list = state.recordings.get(recordingToken) || [];
    const entries = Array.from(pending.entries())
        .filter(([key]) => key !== options?.exceptKey)
        .map(([key, item]) => ({ key, item }));
    if (entries.every(({item}) => typeof item.recordSeq === 'number')) {
        entries.sort((a, b) => a.item.recordSeq! - b.item.recordSeq!);
    }
    for (const entry of entries) {
        const step = hooks.toStep(entry.item.event);
        if (!step) {
            pending.delete(entry.key);
            continue;
        }
        if (typeof entry.item.recordSeq === 'number') {
            step.meta = { ...(step.meta || { source: 'record' }), recordSeq: entry.item.recordSeq };
        }
        const normalized = hooks.enrichRecordedStep(state, recordingToken, entry.item.tabName, step);
        insertRecordingStepByCausalSeq(list, normalized);
        state.recordings.set(recordingToken, list);
        pending.delete(entry.key);
        hooks.startRecordedStepEnrichment({
            state,
            recordingToken,
            stepId: normalized.id,
            event: entry.item.event,
            page: options?.page,
            workspaceName: options?.workspaceName || (normalized.meta?.workspaceName || ''),
            stepName: normalized.name,
            ts: normalized.meta?.ts,
            tabName: normalized.meta?.tabName || entry.item.tabName,
        });
    }
    if (pending.size === 0) {
        state.pendingFillEvents.delete(recordingToken);
    }
};

export const queueRecordingStep = (
    state: RecordingState,
    recordingToken: string,
    tabName: string,
    step: StepUnion,
    event: RecorderEvent,
    hooks: PendingFlushHooks,
    options?: PendingFlushOptions,
): void => {
    const list = state.recordings.get(recordingToken) || [];
    const normalized = hooks.enrichRecordedStep(state, recordingToken, tabName, step);
    insertRecordingStepByCausalSeq(list, normalized);
    state.recordings.set(recordingToken, list);
    hooks.startRecordedStepEnrichment({
        state,
        recordingToken,
        stepId: normalized.id,
        event,
        page: options?.page,
        workspaceName: options?.workspaceName || (normalized.meta?.workspaceName || ''),
        stepName: normalized.name,
        ts: normalized.meta?.ts,
        tabName: normalized.meta?.tabName || tabName,
    });
};

export const flushPendingChoiceEvents = (
    state: RecordingState,
    recordingToken: string,
    context: NormalizeContext,
    hooks: PendingFlushHooks,
    options?: PendingFlushOptions & { reason?: 'navigate' | 'click' | 'stop' | 'save' | 'append_step' },
): void => {
    const emitted = flushChoiceEventsFromNormalizer({
        state,
        recordingToken,
        workspaceName: context.workspaceName,
        tabName: context.tabName,
        reason: options?.reason || 'navigate',
        context,
    });
    for (const item of emitted) {
        queueRecordingStep(state, recordingToken, context.tabName, item.step, item.event, hooks, options);
    }
};
