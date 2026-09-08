import type {
    DslBeforeStatementEvent,
    DslStatementLocation,
    PausedDslExecution,
} from '@rpa/executor/debug';
import type {WorldViewDescriptor} from '../../../world/contracts';
import type {DebugStatementHistoryStore} from '../history/contracts';
import type {DebugValueProvenanceStore} from '../provenance/contracts';
import type {DebugSavepoint} from '../transaction/contracts';
import type {DebugExecutionSavepointRecord} from '../contracts/state';
import {isRewindableStatementLocation} from './rewind_policy';

export type DebugExecutionSavepointStore = Readonly<{
    currentStatementEvent: () => DslBeforeStatementEvent | null;
    setCurrentStatementEvent: (event: DslBeforeStatementEvent) => void;
    clearCurrentStatementEventAt: (location: DslStatementLocation) => void;
    rewindableCurrentStatementAt: (location: DslStatementLocation) => DslBeforeStatementEvent | null;
    capturePause: (
        pause: PausedDslExecution,
        world: WorldViewDescriptor,
        savepoint: DebugSavepoint,
        origin: DebugExecutionSavepointRecord['origin'],
    ) => void;
    captureStatement: (
        event: DslBeforeStatementEvent,
        world: WorldViewDescriptor,
        savepoint: DebugSavepoint,
        origin: DebugExecutionSavepointRecord['origin'],
    ) => boolean;
    captureCurrentStatementAt: (
        location: DslStatementLocation,
        world: WorldViewDescriptor,
        savepoint: DebugSavepoint,
    ) => boolean;
    get: (savepointId: string) => DebugExecutionSavepointRecord | null;
    delete: (savepointId: string) => boolean;
    clear: () => void;
    list: () => readonly DebugExecutionSavepointRecord[];
    promote: (savepoint: DebugSavepoint) => boolean;
    exportState: () => readonly DebugExecutionSavepointRecord[];
}>;

export const createDebugExecutionSavepointStore = (input: Readonly<{
    history: DebugStatementHistoryStore;
    provenance: DebugValueProvenanceStore;
    seed?: readonly DebugExecutionSavepointRecord[];
    currentStatementEvent?: DslBeforeStatementEvent | null;
}>): DebugExecutionSavepointStore => {
    const records = new Map<string, DebugExecutionSavepointRecord>();
    for (const saved of input.seed ?? []) {
        records.set(saved.state.savepoint.id, structuredClone(saved));
    }
    let currentStatementEvent = input.currentStatementEvent ?? null;

    const capturePause = (
        pause: PausedDslExecution,
        world: WorldViewDescriptor,
        savepoint: DebugSavepoint,
        origin: DebugExecutionSavepointRecord['origin'],
    ): void => {
        const history = input.history.list();
        records.set(savepoint.id, Object.freeze({
            state: Object.freeze({
                savepoint,
                reason: pause.reason,
                location: structuredClone(pause.location),
                scope: structuredClone(pause.scope),
                frames: pause.reason === 'statement'
                    ? structuredClone(pause.frames)
                    : Object.freeze([]),
                historySequence: history.at(-1)?.sequence ?? 0,
                world: structuredClone(world),
            }),
            provenance: input.provenance.snapshot(),
            origin,
        }));
    };

    const captureStatement = (
        event: DslBeforeStatementEvent,
        world: WorldViewDescriptor,
        savepoint: DebugSavepoint,
        origin: DebugExecutionSavepointRecord['origin'],
    ): boolean => {
        if (records.has(savepoint.id)) {return false;}
        const history = input.history.list();
        records.set(savepoint.id, Object.freeze({
            state: Object.freeze({
                savepoint,
                reason: 'statement' as const,
                location: structuredClone(event.location),
                scope: structuredClone(event.scope),
                frames: structuredClone(event.frames),
                historySequence: history.at(-1)?.sequence ?? 0,
                world: structuredClone(world),
            }),
            provenance: input.provenance.snapshot(),
            origin,
        }));
        return true;
    };

    return Object.freeze({
        currentStatementEvent: () => currentStatementEvent,
        setCurrentStatementEvent: (event) => {currentStatementEvent = event;},
        clearCurrentStatementEventAt: (location) => {
            if (currentStatementEvent && isSameProgramPoint(currentStatementEvent.location, location)) {
                currentStatementEvent = null;
            }
        },
        rewindableCurrentStatementAt: (location) => {
            const event = currentStatementEvent;
            return event
                && isSameProgramPoint(event.location, location)
                && isRewindableStatementLocation(event.location, event.frames)
                ? event
                : null;
        },
        capturePause,
        captureStatement,
        captureCurrentStatementAt: (location, world, savepoint) => {
            const event = currentStatementEvent;
            if (!event
                || !isSameProgramPoint(event.location, location)
                || !isRewindableStatementLocation(event.location, event.frames)) {
                return false;
            }
            return captureStatement(event, world, savepoint, 'automatic');
        },
        get: (savepointId) => records.get(savepointId) ?? null,
        delete: (savepointId) => records.delete(savepointId),
        clear: () => {records.clear();},
        list: () => Object.freeze([...records.values()]),
        promote: (savepoint) => {
            const captured = records.get(savepoint.id);
            if (!captured) {return false;}
            records.set(savepoint.id, Object.freeze({
                ...captured,
                state: Object.freeze({...captured.state, savepoint}),
                origin: 'explicit' as const,
            }));
            return true;
        },
        exportState: () => Object.freeze([...records.values()].map((value) => structuredClone(value))),
    });
};

const isSameProgramPoint = (
    left: DslStatementLocation,
    right: DslStatementLocation,
): boolean => left.programId === right.programId && left.path === right.path;
