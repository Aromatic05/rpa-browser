import {Type} from '@earendil-works/pi-ai';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import type {DslDebugExecutionSession} from '../../contracts/execution';
import {debugToolResult, type RetainedDebugToolState} from './state';

export const createRetainedDebugMutationTools = (
    execution: DslDebugExecutionSession,
    state: RetainedDebugToolState,
): AgentTool[] => [
    {
        name: 'debug.commit',
        label: 'debug.commit',
        description: 'Commit the current retained transaction baseline at the pinned World without advancing the DSL. Old transaction savepoints and rewind points become invalid; the effect journal remains readable as audit history. A failure pause cannot be committed.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => {
            const current = state.requirePause();
            const result = await execution.commit(current.continuationId);
            if (result.status === 'committed') {
                state.setPause(await execution.refresh(current.continuationId));
            }
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.savepoint',
        label: 'debug.savepoint',
        description: 'Create transaction-local debugger savepoint metadata at the current pinned World and effect position. This does not change the World.',
        parameters: Type.Object({
            name: Type.Optional(Type.String({minLength: 1})),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {name?: string};
            const savepoint = execution.savepoint(current.continuationId, input.name);
            return debugToolResult({
                savepoint,
                execution: execution.executionSavepoint(current.continuationId, savepoint.id),
                world: current.world,
            });
        },
    },
    {
        name: 'debug.rollback',
        label: 'debug.rollback',
        description: 'Attempt to restore a transaction savepoint without advancing the DSL continuation. strategy=physical may execute explicit UI compensation through the configured compensation port, but successful compensation remains semantically unverified and is reported as compensated, never restored.',
        parameters: Type.Object({
            savepointId: Type.String({minLength: 1}),
            strategy: Type.Optional(Type.Union([
                Type.Literal('none'),
                Type.Literal('physical'),
            ])),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {savepointId: string; strategy?: 'none' | 'physical'};
            const result = await execution.rollback(
                current.continuationId,
                input.savepointId,
                {strategy: input.strategy},
            );
            if (result.status === 'compensated' || result.status === 'partial') {
                state.setPause(await execution.refresh(current.continuationId));
            }
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.rewind',
        label: 'debug.rewind',
        description: 'Rewind retained DSL execution to a saved statement point after strict World restoration. strategy=physical may compensate effects, but execution restarts only when every compensated effect is explicitly reversible and the semantic World diff verifies empty. Unknown or merely compensatable effects remain blocked.',
        parameters: Type.Object({
            savepointId: Type.String({minLength: 1}),
            strategy: Type.Optional(Type.Union([Type.Literal('none'), Type.Literal('physical')])),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {savepointId: string; strategy?: 'none' | 'physical'};
            const result = await execution.rewind(current.continuationId, input.savepointId, {strategy: input.strategy});
            if (result.status === 'rewound' || result.status === 'conflict') {
                state.setPause(result.pause);
            }
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.refresh',
        label: 'debug.refresh',
        description: 'Refresh only the debugger WorldView for the retained continuation. This is a read-only rebind and does not advance the DSL program.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => {
            const current = state.requirePause();
            const pause = await execution.refresh(current.continuationId);
            state.setPause(pause);
            return debugToolResult({status: 'refreshed', pause});
        },
    },
    {
        name: 'debug.patch_statement',
        label: 'debug.patch_statement',
        description: 'Patch a statement by stable programId/path. The current statement can be replaced immediately; an already executed target returns rewind_required and a future target returns not_current. Omit programId/path to patch the current statement. The patch is one-shot and never persists the DSL.',
        parameters: Type.Object({
            source: Type.String({minLength: 1}),
            programId: Type.Optional(Type.String({minLength: 1})),
            path: Type.Optional(Type.String({minLength: 1})),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {source: string; programId?: string; path?: string};
            const result = execution.patchStatement(
                current.continuationId,
                input.source,
                {programId: input.programId, path: input.path},
            );
            state.setPause(result.pause);
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.patch_program',
        label: 'debug.patch_program',
        description: 'Install or replace a session-local durable statement patch at a stable programId/path. Current and future statements use it immediately; an already executed path returns rewind_required with candidates. The workflow artifact is not modified.',
        parameters: Type.Object({
            programId: Type.String({minLength: 1}),
            path: Type.String({minLength: 1}),
            source: Type.String({minLength: 1}),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {programId: string; path: string; source: string};
            const result = execution.patchProgram(current.continuationId, input.programId, input.path, input.source);
            state.setPause(result.pause);
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.unpatch_program',
        label: 'debug.unpatch_program',
        description: 'Remove one session-local durable statement patch. If the patched statement is the current pause, the original ProgramView statement is restored immediately.',
        parameters: Type.Object({
            programId: Type.String({minLength: 1}),
            path: Type.String({minLength: 1}),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {programId: string; path: string};
            const result = execution.unpatchProgram(current.continuationId, input.programId, input.path);
            state.setPause(result.pause);
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.recompute_effect',
        label: 'debug.recompute_effect',
        description: 'Re-resolve the current pending logical effect target by executing its stored canonical QueryIR against the pinned WorldView, then rebind the pending effect without mutating the World.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => {
            const current = state.requirePause();
            const result = execution.recomputeEffect(current.continuationId);
            state.setPause(result.pause);
            return debugToolResult(result);
        },
    },
];
