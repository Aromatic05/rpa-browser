import type {
    CreateDslDebugControllerOptions,
    DslBeforeStatementEvent,
    DslValueProvenanceEvent,
    PausedDslExecution,
} from '@rpa/executor/debug';
import {compileDslSource, type RunDslContext} from '@rpa/executor/language';
import type {WorldView, WorldViewDescriptor} from '../../worldview/contracts';
import type {DebugEffectJournalState} from '../effects/contracts';
import type {DebugStatementExecutionRecord} from '../history/contracts';
import {materializeDebugProgramSource} from '../program/materialize';
import type {DebugProgramPatch} from '../program/patches';
import {buildDebugProgramView, type DebugProgramView} from '../program/view';
import type {DebugTransactionState} from '../transaction/contracts';
import type {DebugExecutionSavepoint} from './state';
import {
    PROGRAM_EXECUTION_IMAGE_SCHEMA,
    PROGRAM_EXECUTION_IMAGE_VERSION,
    type ProgramExecutionImage,
    type ProgramExecutionImageExportResult,
} from './image_contracts';
import {jsonRoundTripProgramExecutionImage} from './image';

export type DurableProgramExecutionImageInput = Readonly<{
    active: Readonly<{
        pause: PausedDslExecution;
        view: WorldView;
        effectResolvedAt?: WorldViewDescriptor;
        automaticSavepointId?: string;
        rollbackSavepointId?: string;
    }> | null;
    pendingRecovery: boolean;
    statementEvent: DslBeforeStatementEvent | null;
    programs: readonly DebugProgramView[];
    patches: readonly DebugProgramPatch[];
    context: Pick<RunDslContext, 'entityRulesResolver' | 'resolveResolver' | 'failure'>;
    debug?: CreateDslDebugControllerOptions;
    journal: DebugEffectJournalState;
    transaction: DebugTransactionState;
    transactionEffectStartSequence: number;
    recoveryAttempts: Readonly<Record<string, Readonly<Record<string, number>>>>;
    latestEffectRollbackSavepointId?: string;
    executionSavepoints: readonly Readonly<{
        state: DebugExecutionSavepoint;
        provenance: readonly DslValueProvenanceEvent[];
        origin: 'automatic' | 'explicit';
    }>[];
    provenance: readonly DslValueProvenanceEvent[];
    statementHistory: readonly DebugStatementExecutionRecord[];
}>;

const unsupported = (message: string): ProgramExecutionImageExportResult => Object.freeze({
    ok: false as const,
    error: Object.freeze({code: 'ERR_CONTINUATION_UNSUPPORTED' as const, message}),
});

const sameProgramPoint = (
    left: DslBeforeStatementEvent['location'],
    right: PausedDslExecution['location'],
): boolean => left.programId === right.programId
    && left.path === right.path
    && JSON.stringify(left.loops) === JSON.stringify(right.loops)
    && JSON.stringify(left.callStack) === JSON.stringify(right.callStack);

export const buildDurableProgramExecutionImage = (
    input: DurableProgramExecutionImageInput,
): ProgramExecutionImageExportResult => {
    const current = input.active;
    if (current?.pause.reason !== 'barrier' || input.pendingRecovery) {
        return unsupported('only an ordinary retained Program barrier can be exported');
    }
    if (current.pause.location.programId !== 'main' || current.pause.location.callStack.length > 0) {
        return unsupported('v1 durable continuation supports only a main Program barrier');
    }
    if (input.patches.some((patch) => patch.programId !== 'main')) {
        return unsupported('v1 durable continuation cannot preserve non-main Program patches');
    }
    const event = input.statementEvent;
    if (!event || !sameProgramPoint(event.location, current.pause.location)) {
        return unsupported('barrier statement frames are unavailable');
    }

    const mainProgram = input.programs.find((program) => program.programId === 'main');
    if (!mainProgram) {return unsupported('main DSL debug program is unavailable');}

    let mainSource: string;
    try {
        mainSource = materializeDebugProgramSource(
            mainProgram,
            input.patches.filter((patch) => patch.programId === 'main'),
        );
    } catch (error) {
        return unsupported(error instanceof Error ? error.message : String(error));
    }

    let durablePrograms: DebugProgramView[];
    try {
        const compiledMain = compileDslSource(
            mainSource,
            input.context.entityRulesResolver,
            input.context.resolveResolver,
            {allowFailureRoot: input.context.failure !== undefined},
        );
        const mainView = buildDebugProgramView(Object.freeze({
            programId: 'main',
            source: mainSource,
            program: structuredClone(compiledMain.program),
            sourceMap: structuredClone(compiledMain.sourceMap),
        }));
        durablePrograms = [
            mainView,
            ...input.programs
                .filter((program) => program.programId !== 'main')
                .map((program) => structuredClone(program)),
        ];
    } catch (error) {
        return unsupported(`materialized Program cannot be compiled for durable continuation: ${error instanceof Error ? error.message : String(error)}`);
    }

    const image = {
        schema: PROGRAM_EXECUTION_IMAGE_SCHEMA,
        version: PROGRAM_EXECUTION_IMAGE_VERSION,
        mainSource,
        debug: structuredClone(input.debug ?? {}),
        active: {
            continuationId: current.pause.continuationId,
            location: structuredClone(current.pause.location),
            scope: structuredClone(current.pause.scope),
            frames: structuredClone(event.frames),
            statementEvent: structuredClone(event),
            effect: structuredClone(current.pause.effect),
            view: structuredClone(current.view),
            ...(current.effectResolvedAt ? {effectResolvedAt: structuredClone(current.effectResolvedAt)} : {}),
            ...(current.automaticSavepointId ? {automaticSavepointId: current.automaticSavepointId} : {}),
            ...(current.rollbackSavepointId ? {rollbackSavepointId: current.rollbackSavepointId} : {}),
        },
        journal: input.journal,
        transaction: input.transaction,
        transactionEffectStartSequence: input.transactionEffectStartSequence,
        recoveryAttempts: input.recoveryAttempts,
        ...(input.latestEffectRollbackSavepointId ? {latestEffectRollbackSavepointId: input.latestEffectRollbackSavepointId} : {}),
        executionSavepoints: input.executionSavepoints,
        provenance: input.provenance,
        statementHistory: input.statementHistory,
        programs: durablePrograms,
    } as ProgramExecutionImage;
    const roundTrip = jsonRoundTripProgramExecutionImage(image);
    return roundTrip.ok
        ? Object.freeze({ok: true as const, image: roundTrip.image})
        : Object.freeze({ok: false as const, error: roundTrip.error});
};
