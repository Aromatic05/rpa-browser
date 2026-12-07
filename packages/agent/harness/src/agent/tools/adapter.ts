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
            return {
                ...tool,
                description: 'Inspect the active page. Defaults to interaction mode, which includes controls and their surrounding structure. For forms, locate textbox or combobox nodes by labels, aria-label or placeholder and use their nodeId with browser.capture_resolve. Use overview for page landmarks or contain to narrow to an observed region.',
                execute: (callId, params, signal, onUpdate) => {
                    const input = params && typeof params === 'object' && !Array.isArray(params)
                        ? {mode: 'interaction', ...params}
                        : params;
                    return tool.execute(callId, input, signal, onUpdate);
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
                description: 'Resolve an observed DOM/ARIA target into a stable StepResolve draft plus a runtime target envelope. For ordinary form controls without business annotations, call this after browser.snapshot using the observed nodeId/role/name and pass the returned target envelope {nodeId, resolve, meta:{pageEpoch,captureRevision}} into program input so effect targeting carries the observed world revision.',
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
