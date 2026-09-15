import type {DslScopeSnapshot, DslStatementLocation} from '@rpa/executor/debug';
import {describeWorldView} from '../../../world/descriptor';
import type {WorldView, WorldViewDescriptor, WorldViewSource} from '../../../world/contracts';
import {diffWorldViews, isEmptyWorldViewDiff} from '../../../world/diff';
import {isSameWorldView} from '../../../world/revision';
import type {DebugEffectJournal} from '../effects/contracts';
import {effectMayHaveExecuted} from '../effects/outcome';
import type {DebugCompensationPort} from './compensation/contracts';
import {executePhysicalCompensations} from './compensation/executor';
import type {
    DebugRollbackOptions,
    DebugRollbackResult,
    DebugTransaction,
} from './contracts';

export type DebugRollbackExecution = Readonly<{
    result: DebugRollbackResult;
    refreshedView?: WorldView;
}>;

export const executeDebugRollback = async (options: Readonly<{
    transaction: DebugTransaction;
    savepointId: string;
    rollback: DebugRollbackOptions;
    journal: DebugEffectJournal;
    expectedWorld: WorldViewDescriptor;
    currentView: WorldView;
    worldViewSource: WorldViewSource;
    compensationPort?: DebugCompensationPort;
    location: DslStatementLocation;
    scope: DslScopeSnapshot;
}>): Promise<DebugRollbackExecution> => {
    const entry = options.transaction.readSavepoint(options.savepointId);
    if (!entry) {
        return Object.freeze({
            result: Object.freeze({
                status: 'not_found' as const,
                error: Object.freeze({
                    code: 'ERR_NOT_FOUND' as const,
                    message: `transaction savepoint not found: ${options.savepointId}`,
                }),
            }),
        });
    }

    const actualView = await options.worldViewSource.pin();
    const actual = describeWorldView(actualView);
    if (!isSameWorldView(options.expectedWorld, actual)) {
        return Object.freeze({
            result: Object.freeze({
                status: 'conflict' as const,
                conflict: Object.freeze({expected: options.expectedWorld, actual}),
            }),
        });
    }

    const sinceSavepoint = options.journal.list()
        .filter((record) => record.sequence > entry.savepoint.effectSequence);
    const compensatedSequences = new Set(
        sinceSavepoint.flatMap((record) =>
            record.compensates && record.outcome.status === 'succeeded'
                ? [record.compensates.effectSequence]
                : []),
    );
    const effects = sinceSavepoint.filter((record) =>
        !record.compensates
        && !compensatedSequences.has(record.sequence)
        && effectMayHaveExecuted(record));

    if (effects.length > 0) {
        if (options.rollback.strategy !== 'physical') {
            return Object.freeze({
                result: Object.freeze({
                    status: 'blocked' as const,
                    reason: 'effects_require_compensation' as const,
                    savepoint: entry.savepoint,
                    world: options.expectedWorld,
                    effects: Object.freeze([...effects]),
                    diff: diffWorldViews(entry.world, options.currentView),
                }),
            });
        }
        if (!options.compensationPort) {
            return Object.freeze({
                result: Object.freeze({
                    status: 'blocked' as const,
                    reason: 'compensation_executor_unavailable' as const,
                    savepoint: entry.savepoint,
                    world: options.expectedWorld,
                    effects: Object.freeze([...effects]),
                    diff: diffWorldViews(entry.world, options.currentView),
                }),
            });
        }

        const journalEntries = effects.map((record) => options.journal.read(record.sequence));
        if (journalEntries.some((value) => !value)) {
            throw new Error('effect journal entry disappeared during rollback planning');
        }
        const compensation = await executePhysicalCompensations({
            entries: journalEntries as NonNullable<(typeof journalEntries)[number]>[],
            port: options.compensationPort,
            worldViewSource: options.worldViewSource,
            journal: options.journal,
            location: options.location,
            scope: options.scope,
        });
        if (compensation.status === 'blocked') {
            return Object.freeze({
                result: Object.freeze({
                    status: 'blocked' as const,
                    reason: 'compensation_unavailable' as const,
                    savepoint: entry.savepoint,
                    world: options.expectedWorld,
                    effects: Object.freeze([...effects]),
                    diff: diffWorldViews(entry.world, options.currentView),
                    plans: compensation.plans,
                }),
            });
        }

        const residualDiff = diffWorldViews(entry.world, compensation.world);
        if (compensation.status === 'failed') {
            return Object.freeze({
                result: Object.freeze({
                    status: 'partial' as const,
                    mode: 'physical' as const,
                    semanticRisk: compensation.semanticRisk,
                    savepoint: entry.savepoint,
                    compensations: compensation.compensations,
                    failure: compensation.failure,
                    world: describeWorldView(compensation.world),
                    residualDiff,
                }),
                refreshedView: compensation.world,
            });
        }
        if (compensation.semanticRisk === 'reversible' && isEmptyWorldViewDiff(residualDiff)) {
            return Object.freeze({
                result: Object.freeze({
                    status: 'restored' as const,
                    mode: 'physical_verified' as const,
                    semanticRisk: 'reversible' as const,
                    savepoint: entry.savepoint,
                    compensations: compensation.compensations,
                    world: describeWorldView(compensation.world),
                    residualDiff,
                }),
                refreshedView: compensation.world,
            });
        }
        return Object.freeze({
            result: Object.freeze({
                status: 'compensated' as const,
                mode: 'physical' as const,
                semanticRisk: compensation.semanticRisk,
                savepoint: entry.savepoint,
                compensations: compensation.compensations,
                world: describeWorldView(compensation.world),
                residualDiff,
            }),
            refreshedView: compensation.world,
        });
    }

    if (!isSameWorldView(entry.savepoint.world, options.expectedWorld)) {
        const semanticDrift = diffWorldViews(entry.world, actualView);
        if (isEmptyWorldViewDiff(semanticDrift)) {
            return Object.freeze({
                result: Object.freeze({
                    status: 'restored' as const,
                    mode: 'noop' as const,
                    savepoint: entry.savepoint,
                    world: actual,
                }),
                refreshedView: actualView,
            });
        }
        return Object.freeze({
            result: Object.freeze({
                status: 'blocked' as const,
                reason: 'world_drift' as const,
                savepoint: entry.savepoint,
                world: options.expectedWorld,
                effects: Object.freeze([]),
                diff: semanticDrift,
            }),
        });
    }
    return Object.freeze({
        result: Object.freeze({
            status: 'restored' as const,
            mode: 'noop' as const,
            savepoint: entry.savepoint,
            world: options.expectedWorld,
        }),
    });
};
