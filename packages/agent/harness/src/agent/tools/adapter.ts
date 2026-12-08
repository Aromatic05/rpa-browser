import {Type} from '@earendil-works/pi-ai';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import {
    resolveAgentBrowserPlanningControlToolNames,
    resolveAgentBrowserReadToolNames,
    resolveAgentBrowserToolNames,
    resolveAgentBrowserToolExecutionMode,
} from './policy';
import {
    serializeAgentToolError,
    serializeAgentToolResult,
    type ToolResultSizePolicy,
} from './context/limit';
import {
    DEFAULT_COMPACT_SNAPSHOT_MAX_CHARS,
    formatCompactBrowserSnapshot,
} from './context/snapshot_text';

export type AgentToolsAdapterOptions = {
    resultSizePolicy?: ToolResultSizePolicy;
};

export type AgentToolSpec = Readonly<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}>;

export type AgentToolHandlerResult = Readonly<{
    ok: boolean;
    results: unknown[];
    trace?: unknown;
    error?: unknown;
}>;

export type AgentToolHandler = (args: unknown) => Promise<AgentToolHandlerResult>;

const toolError = (
    name: string,
    result: AgentToolHandlerResult,
    policy?: ToolResultSizePolicy,
): Error => new Error(serializeAgentToolError(name, {
    tool: name,
    error: result.error ?? {code: 'ERR_TOOL_FAILED', message: `${name} failed`},
    results: result.results,
}, policy));

export const createAgentToolsFromHandlers = (
    specs: readonly AgentToolSpec[],
    handlers: Readonly<Record<string, AgentToolHandler>>,
    options: AgentToolsAdapterOptions = {},
): AgentTool[] => specs.map((spec) => {
    const handler = handlers[spec.name];
    return {
        name: spec.name,
        label: spec.name,
        description: spec.description,
        parameters: Type.Unsafe(spec.inputSchema),
        executionMode: resolveAgentBrowserToolExecutionMode(spec.name),
        execute: async (_toolCallId, params) => {
            const result = await handler(params);
            if (!result.ok) {throw toolError(spec.name, result, options.resultSizePolicy);}
            const content = serializeAgentToolResult(spec.name, result, options.resultSizePolicy);
            return {
                content: [{type: 'text' as const, text: content.text}],
                details: result,
            };
        },
    };
});

const createSelectedAgentTools = (
    specs: readonly AgentToolSpec[],
    handlers: Readonly<Record<string, AgentToolHandler>>,
    enabledTools: ReadonlySet<string>,
    options: AgentToolsAdapterOptions = {},
): AgentTool[] => createAgentToolsFromHandlers(
    specs.filter((spec) => enabledTools.has(spec.name)),
    handlers,
    options,
);

export const createAgentBrowserTools = (
    specs: readonly AgentToolSpec[],
    handlers: Readonly<Record<string, AgentToolHandler>>,
    options: AgentToolsAdapterOptions = {},
): AgentTool[] => createSelectedAgentTools(
    specs,
    handlers,
    resolveAgentBrowserToolNames(),
    options,
);

export const createAgentBrowserReadTools = (
    specs: readonly AgentToolSpec[],
    handlers: Readonly<Record<string, AgentToolHandler>>,
    options: AgentToolsAdapterOptions = {},
): AgentTool[] => {
    const enabledTools = resolveAgentBrowserReadToolNames();
    return createSelectedAgentTools(
        specs,
        handlers,
        enabledTools,
        options,
    ).map((tool) => {
        if (tool.name === 'browser.snapshot') {
            const snapshotHandler = handlers[tool.name] as AgentToolHandler | undefined;
            const policyCap = options.resultSizePolicy?.['browser.snapshot']?.maxVisibleChars;
            const compactCap = typeof policyCap === 'number' && Number.isFinite(policyCap)
                ? Math.min(policyCap, DEFAULT_COMPACT_SNAPSHOT_MAX_CHARS)
                : DEFAULT_COMPACT_SNAPSHOT_MAX_CHARS;
            return {
                ...tool,
                description: 'Inspect the active page as a compact semantic tree with [obs:...] nodeIds. Defaults to interaction mode, which includes controls, states, and surrounding structure. Observed obs:... nodeIds can be passed directly into agent.execute_program input (or resolved via browser.capture_resolve). Use overview for page landmarks, or contain/filter to narrow to a specific region.',
                execute: async (callId, params, signal, onUpdate) => {
                    const input = params && typeof params === 'object' && !Array.isArray(params)
                        ? {mode: 'interaction', ...params}
                        : params;
                    if (snapshotHandler) {
                        const rawResult = await snapshotHandler(input);
                        if (!rawResult.ok) {throw toolError(tool.name, rawResult, options.resultSizePolicy);}
                        const compactText = formatCompactBrowserSnapshot(rawResult, compactCap);
                        if (compactText !== null) {
                            return {
                                content: [{type: 'text' as const, text: compactText}],
                                details: rawResult,
                            };
                        }
                        const content = serializeAgentToolResult(tool.name, rawResult, options.resultSizePolicy);
                        return {
                            content: [{type: 'text' as const, text: content.text}],
                            details: rawResult,
                        };
                    }
                    const result = await tool.execute(callId, input, signal, onUpdate);
                    const compactText = formatCompactBrowserSnapshot(result.details, compactCap);
                    if (compactText !== null) {
                        return {
                            ...result,
                            content: [{type: 'text' as const, text: compactText}],
                        };
                    }
                    return result;
                },
            };
        }
        if (tool.name === 'browser.get_page_info') {
            return {
                ...tool,
                description: 'Read page-level metadata only when URL/title/viewport details are specifically needed and not already clear from inspection. Do not call this routinely after browser.snapshot for an ordinary form task.',
            };
        }
        if (tool.name === 'browser.list_tabs') {
            return {
                ...tool,
                description: 'List tabs only when the task is genuinely multi-tab or the active tab is ambiguous. For ordinary current-page tasks, inspect the active page directly with browser.snapshot.',
            };
        }
        if (tool.name === 'browser.query') {
            return {
                ...tool,
                description: 'Query Snapshot V2 business entities using the canonical business query schema. This is not a generic DOM/ARIA selector lookup. Do not guess a businessTag; use it only when inspection already exposes a real business entity/tag.',
            };
        }
        if (tool.name === 'browser.capture_resolve') {
            return {
                ...tool,
                description: 'Optional DOM/ARIA lookup into a StepResolve draft plus target envelope. When browser.snapshot already exposes [obs:...] nodeIds, pass those nodeId strings directly in agent.execute_program input without calling this tool (especially for multi-step programs, to avoid pinning stale captureRevisions). Use browser.capture_resolve only when searching by selector, text, role, or name (supports batch `targets` array).',
            };
        }
        return tool;
    });
};

export const createAgentBrowserPlanningControlTools = (
    specs: readonly AgentToolSpec[],
    handlers: Readonly<Record<string, AgentToolHandler>>,
    options: AgentToolsAdapterOptions = {},
): AgentTool[] => {
    const enabledTools = resolveAgentBrowserPlanningControlToolNames();
    return createSelectedAgentTools(
        specs,
        handlers,
        enabledTools,
        options,
    ).map((tool) => tool.name === 'browser.switch_tab'
        ? {
            ...tool,
            description: 'Switch the Agent workspace focus to an already-open tab by tabName. This is planning/control only: it does not mutate page business state. Use browser.list_tabs first when the target tabName is not already known.',
        }
        : tool);
};
