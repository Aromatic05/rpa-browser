import type {AgentEvent, AgentTool} from '@earendil-works/pi-agent-core';

export type AgentPauseBoundary = Readonly<{
    tools: AgentTool[];
    interceptBeforeTool: (toolCallId: string) => boolean;
    terminateAfterTool: (toolCallId: string) => boolean;
    suppressTraceEvent: (event: AgentEvent) => boolean;
}>;

export const createAgentPauseBoundary = (options: Readonly<{
    tools: readonly AgentTool[];
    pauseRequested: () => boolean;
    onPause: () => void;
    abortActiveRun: () => void;
}>): AgentPauseBoundary => {
    const intercepted = new Set<string>();
    const suppressedStarts = new Set<string>();

    const markIfRequested = (toolCallId: string): boolean => {
        if (intercepted.has(toolCallId)) {return true;}
        if (!options.pauseRequested()) {return false;}
        intercepted.add(toolCallId);
        options.onPause();
        return true;
    };

    const tools = options.tools.map((tool): AgentTool => ({
        ...tool,
        // Preserve each tool's execution policy. Pure read batches may run in
        // parallel; any effect/control tool remains sequential and therefore
        // serializes its whole sibling batch under Pi's native semantics.
        execute: async (toolCallId, params, signal, onUpdate) => {
            if (!markIfRequested(toolCallId)) {
                return await tool.execute(toolCallId, params, signal, onUpdate);
            }
            options.abortActiveRun();
            return {
                content: [{type: 'text', text: `Paused before ${tool.name}; the tool was not executed.`}],
                details: {kind: 'rpa-browser.user-pause', toolName: tool.name},
                terminate: true,
            };
        },
    }));

    return Object.freeze({
        tools,
        interceptBeforeTool: markIfRequested,
        terminateAfterTool: (toolCallId) => {
            if (intercepted.has(toolCallId)) {return true;}
            if (!options.pauseRequested()) {return false;}
            options.onPause();
            options.abortActiveRun();
            return true;
        },
        suppressTraceEvent: (event) => {
            if (event.type === 'tool_execution_start') {
                if (!markIfRequested(event.toolCallId)) {return false;}
                suppressedStarts.add(event.toolCallId);
                return true;
            }
            if (event.type === 'tool_execution_end' && suppressedStarts.delete(event.toolCallId)) {
                return true;
            }
            return false;
        },
    });
};
