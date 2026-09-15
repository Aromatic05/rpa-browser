import type {DebugEffectRecord} from './contracts';

/** Failed effects are conservatively assumed to have reached the World unless
 * the executor explicitly proves failure happened before physical dispatch. */
export const effectMayHaveExecuted = (record: DebugEffectRecord): boolean =>
    !(record.outcome.status === 'failed' && record.outcome.effectExecution === 'not_started');
