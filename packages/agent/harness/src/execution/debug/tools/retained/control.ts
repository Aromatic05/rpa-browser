import {Type} from '@earendil-works/pi-ai';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import type {RetainedDebugToolState} from './state';

export const createRetainedDebugControlTools = (state: RetainedDebugToolState): AgentTool[] => [
    {
        name: 'debug.cross_barrier',
        label: 'debug.cross_barrier',
        description: 'Explicitly authorize only the current commit barrier effect. Later barriers still require separate authorization. If this returns a terminal status, stop calling debugger tools.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => await state.crossBarrier(),
    },
    {
        name: 'debug.step',
        label: 'debug.step',
        description: 'Resume the current continuation and pause before the next DSL statement, or return a terminal status. If terminal, stop calling debugger tools.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => await state.advance('step'),
    },
    {
        name: 'debug.continue',
        label: 'debug.continue',
        description: 'Resume until the next configured breakpoint or terminal state. At a failure pause this does not retry the failed step; it terminalizes the original failure. If terminal, stop calling debugger tools.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => await state.advance('continue'),
    },
    {
        name: 'debug.abort',
        label: 'debug.abort',
        description: 'Terminate the retained execution without executing the currently pending statement/effect. This is not rollback and does not undo effects that already happened.',
        parameters: Type.Object({}, {additionalProperties: false}),
        execute: async () => await state.advance('abort'),
    },
];
