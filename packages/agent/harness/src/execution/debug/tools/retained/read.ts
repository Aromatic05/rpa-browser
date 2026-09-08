import {Type} from '@earendil-works/pi-ai';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import type {DslDebugExecutionSession} from '../../contracts/execution';
import {
    debugComputeJsonSchema,
    debugQueryJsonSchema,
    type DebugComputeToolInput,
    type DebugQueryToolInput,
} from '../schemas';
import {
    debugToolResult,
    failDebugTool,
    type RetainedDebugToolState,
} from './state';

export const RETAINED_DEBUG_READ_TOOL_NAMES = new Set([
    'debug.execution',
    'debug.scope',
    'debug.catalog',
    'debug.program',
    'debug.patches',
    'debug.history',
    'debug.explain',
    'debug.recompute',
    'debug.effects',
    'debug.diff',
    'debug.transaction',
    'debug.transaction_diff',
    'debug.rewind_plan',
    'debug.world',
    'debug.query',
    'debug.compute',
]);

export const createRetainedDebugReadTools = (
    execution: DslDebugExecutionSession,
    state: RetainedDebugToolState,
): AgentTool[] => [
    {
        name: 'debug.execution',
        label: 'debug.execution',
        description: 'Read the current paused DSL program point and continuation metadata without changing execution.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => debugToolResult({status: 'paused', pause: state.requirePause()}),
    },
    {
        name: 'debug.scope',
        label: 'debug.scope',
        description: 'Read the frozen DSL scope at the current pause: input, vars, output, and optional failure.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => debugToolResult({scope: state.requirePause().scope, world: state.requirePause().world}),
    },
    {
        name: 'debug.catalog',
        label: 'debug.catalog',
        description: 'Read the business schema available in the pinned WorldView: entities, fields, actions, row actions, query capabilities, primary keys, and explicit effect reversibility. This is a pure read.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => {
            const current = state.requirePause();
            return debugToolResult(execution.catalog(current.continuationId));
        },
    },
    {
        name: 'debug.program',
        label: 'debug.program',
        description: 'Read a normalized DSL ProgramView with stable execution paths and source locations. Defaults to the program owning the current pause; programId may select another compiled program such as a parent or checkpoint body.',
        parameters: Type.Object({
            programId: Type.Optional(Type.String({minLength: 1})),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {programId?: string};
            return debugToolResult({
                program: execution.program(current.continuationId, input.programId),
                world: current.world,
            });
        },
    },
    {
        name: 'debug.patches',
        label: 'debug.patches',
        description: 'Read session-local durable DSL statement patches. Patches overlay ProgramView paths during execution and rewind, but never persist workflow artifacts.',
        parameters: Type.Object({
            programId: Type.Optional(Type.String({minLength: 1})),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            return debugToolResult({
                patches: execution.patches(current.continuationId, (params as {programId?: string}).programId),
                world: current.world,
            });
        },
    },
    {
        name: 'debug.history',
        label: 'debug.history',
        description: 'Read successful DSL statement execution history and classify ProgramView paths as current, executed, or unexecuted. Repeated loop executions retain their loop iteration frames. This is a pure read.',
        parameters: Type.Object({
            programId: Type.Optional(Type.String({minLength: 1})),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {programId?: string};
            return debugToolResult({
                history: execution.history(current.continuationId, input.programId),
                world: current.world,
            });
        },
    },
    {
        name: 'debug.explain',
        label: 'debug.explain',
        description: 'Explain how one DSL scope path was produced. Returns query/compute/ref/checkpoint/loop provenance and recursively expands dependency paths. This is a pure read.',
        parameters: Type.Object({
            path: Type.String({minLength: 1}),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            return debugToolResult({
                explanation: execution.explain(current.continuationId, (params as {path: string}).path),
                world: current.world,
            });
        },
    },
    {
        name: 'debug.recompute',
        label: 'debug.recompute',
        description: 'Purely recompute one tracked DSL scope value from its executable provenance against the current pinned WorldView. Returns a candidate and changed flag without modifying scope or World.',
        parameters: Type.Object({
            path: Type.String({minLength: 1}),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            return debugToolResult({
                ...execution.recompute(current.continuationId, (params as {path: string}).path),
                world: current.world,
            });
        },
    },
    {
        name: 'debug.effects',
        label: 'debug.effects',
        description: 'Read the executed World-effect journal. Pending or aborted effects are excluded; records include outcome and before/after World revisions.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => {
            const current = state.requirePause();
            return debugToolResult({
                effects: execution.effects(current.continuationId),
                world: current.world,
            });
        },
    },
    {
        name: 'debug.diff',
        label: 'debug.diff',
        description: 'Materialize the Snapshot V2 semantic World delta for one executed effect journal entry. This is a pure read.',
        parameters: Type.Object({
            effectSequence: Type.Number({minimum: 1}),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const result = execution.diff(current.continuationId, (params as {effectSequence: number}).effectSequence);
            if (!result.ok) {return failDebugTool(result);}
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.transaction',
        label: 'debug.transaction',
        description: 'Read the current execution transaction baseline, current World, executed effect count, and savepoints. This is a pure read.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => {
            const current = state.requirePause();
            return debugToolResult({
                transaction: execution.transaction(current.continuationId),
                world: current.world,
            });
        },
    },
    {
        name: 'debug.transaction_diff',
        label: 'debug.transaction_diff',
        description: 'Materialize the semantic World delta from the retained execution transaction baseline to the current paused World. This is a pure read.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => {
            const current = state.requirePause();
            const result = execution.transactionDiff(current.continuationId);
            if (!result.ok) {return failDebugTool(result);}
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.rewind_plan',
        label: 'debug.rewind_plan',
        description: 'List execution savepoints for a main or checkpoint program path. Nested if/for paths are frame-aware; repeated checkpoint calls expose checkpointStack invocationIds so a specific invocation can be chosen. This is a pure read and does not claim a candidate is rollback-safe; debug.rewind performs the strict World restore check.',
        parameters: Type.Object({
            programId: Type.Optional(Type.String({minLength: 1})),
            path: Type.Optional(Type.String({minLength: 1})),
        }, {additionalProperties: false}),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as {programId?: string; path?: string};
            return debugToolResult(execution.rewindPlan(current.continuationId, input));
        },
    },
    {
        name: 'debug.world',
        label: 'debug.world',
        description: 'Read the pinned WorldView descriptor for the current paused continuation.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => debugToolResult({world: state.requirePause().world}),
    },
    {
        name: 'debug.query',
        label: 'debug.query',
        description: 'Execute canonical pure QueryIR against the pinned WorldView. Compose scan/traverse/filter/limit/one/exists/count or use business entity leaves.',
        parameters: Type.Unsafe<DebugQueryToolInput>(debugQueryJsonSchema),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const result = execution.query(current.continuationId, params as DebugQueryToolInput);
            if (!result.ok) {return failDebugTool(result);}
            return debugToolResult(result);
        },
    },
    {
        name: 'debug.compute',
        label: 'debug.compute',
        description: 'Evaluate a pure compute expression. If scope is omitted, refs resolve against the paused DSL scope roots input, vars, output, failure; local aliases vars.',
        parameters: Type.Unsafe<DebugComputeToolInput>(debugComputeJsonSchema),
        execute: async (_toolCallId, params) => {
            const current = state.requirePause();
            const input = params as DebugComputeToolInput;
            const result = execution.compute(
                current.continuationId,
                input.expr,
                input.scope ?? state.pauseScope(),
            );
            if (!result.ok) {return failDebugTool(result);}
            return debugToolResult(result);
        },
    },
];
