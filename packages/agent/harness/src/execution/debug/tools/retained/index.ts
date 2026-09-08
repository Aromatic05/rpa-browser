import type {AgentTool} from '@earendil-works/pi-agent-core';
import type {DslDebugExecutionSession, PausedDslDebugExecution} from '../../contracts/execution';
import {createRetainedDebugControlTools} from './control';
import {createRetainedDebugMutationTools} from './mutation';
import {createRetainedDebugReadTools, RETAINED_DEBUG_READ_TOOL_NAMES} from './read';
import {createRetainedDebugToolState} from './state';

const RETAINED_DEBUG_TOOL_ORDER = [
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
    'debug.commit',
    'debug.savepoint',
    'debug.rollback',
    'debug.rewind_plan',
    'debug.rewind',
    'debug.world',
    'debug.refresh',
    'debug.patch_statement',
    'debug.patch_program',
    'debug.unpatch_program',
    'debug.recompute_effect',
    'debug.query',
    'debug.compute',
    'debug.cross_barrier',
    'debug.step',
    'debug.continue',
    'debug.abort',
] as const;

export type PausedDslDebugAgentTools = {
    tools: AgentTool[];
    readWorldRevision: ReturnType<typeof createRetainedDebugToolState>['readWorldRevision'];
    readPause: ReturnType<typeof createRetainedDebugToolState>['readPause'];
    readTerminal: ReturnType<typeof createRetainedDebugToolState>['readTerminal'];
};

export const createPausedDslDebugAgentTools = (
    execution: DslDebugExecutionSession,
    initialPause: PausedDslDebugExecution,
): PausedDslDebugAgentTools => {
    const state = createRetainedDebugToolState(execution, initialPause);
    const unorderedTools = [
        ...createRetainedDebugReadTools(execution, state),
        ...createRetainedDebugMutationTools(execution, state),
        ...createRetainedDebugControlTools(state),
    ];
    const toolByName = new Map(unorderedTools.map((tool) => [tool.name, tool]));
    const tools = RETAINED_DEBUG_TOOL_ORDER.map((name) => {
        const tool = toolByName.get(name);
        if (!tool) {throw new Error(`retained Debug Agent tool is missing: ${name}`);}
        return tool;
    });
    return {
        tools: tools.map((tool) => ({
            ...tool,
            executionMode: RETAINED_DEBUG_READ_TOOL_NAMES.has(tool.name) ? 'parallel' : 'sequential',
        })),
        readWorldRevision: state.readWorldRevision,
        readPause: state.readPause,
        readTerminal: state.readTerminal,
    };
};
