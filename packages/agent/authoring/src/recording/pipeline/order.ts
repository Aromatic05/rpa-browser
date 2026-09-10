import type { StepUnion } from '@rpa/script/steps';
import { getLogger } from '@rpa/shared/logging';

export const normalizeRecordingStepOrder = (steps: StepUnion[], _navDedupeWindowMs: number): StepUnion[] => {
    const indexed = steps.map((step, index) => ({ step, index }));
    if (!indexed.every(({step}) => typeof step.meta?.recordSeq === 'number')) {
        // Legacy or externally supplied steps have no proven causal sequence.
        // Their accepted array order is the only trustworthy order; timestamps
        // are evidence and must never be promoted into causal truth.
        return indexed.map((item) => item.step);
    }
    return indexed
        .sort((a, b) => (a.step.meta!.recordSeq! - b.step.meta!.recordSeq!) || (a.index - b.index))
        .map((item) => item.step);
};

export const insertRecordingStepByCausalSeq = (steps: StepUnion[], step: StepUnion): number => {
    const recordSeq = step.meta?.recordSeq;
    if (typeof recordSeq !== 'number' || steps.some((item) => typeof item.meta?.recordSeq !== 'number')) {
        steps.push(step);
        return steps.length - 1;
    }

    let insertIndex = steps.length;
    for (let index = 0; index < steps.length; index += 1) {
        const currentSeq = steps[index].meta?.recordSeq;
        if (typeof currentSeq === 'number' && currentSeq > recordSeq) {
            insertIndex = index;
            break;
        }
    }

    steps.splice(insertIndex, 0, step);
    getLogger('record').debug('record_step_insert_order', {
        stepId: step.id,
        stepName: step.name,
        recordSeq,
        insertIndex,
    });
    return insertIndex;
};
