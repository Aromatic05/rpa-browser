import crypto from 'crypto';
import type {McpToolHandler} from '../contracts';
import {
    browserSnapshotInputSchema,
    type BrowserSnapshotInput,
    browserEntityInputSchema,
    type BrowserEntityInput,
    browserQueryInputSchema,
    type BrowserQueryInput,
    browserGetContentInputSchema,
    type BrowserGetContentInput,
    browserReadConsoleInputSchema,
    type BrowserReadConsoleInput,
    browserReadNetworkInputSchema,
    type BrowserReadNetworkInput,
    browserEvaluateInputSchema,
    type BrowserEvaluateInput,
    browserTakeScreenshotInputSchema,
    type BrowserTakeScreenshotInput,
    browserCaptureResolveInputSchema,
    type BrowserCaptureResolveInput,
} from '../../schema/schemas';
import type {WorkspaceMcpToolDeps} from './contracts';
import {buildParseErrorResult, parseInput, runSingleStepWs} from './invoke';

export const handleSnapshotWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserSnapshotInput>(browserSnapshotInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.snapshot',
        args: {
            mode: input.mode,
            refresh: input.refresh,
            contain: input.contain,
            depth: input.depth,
            filter: input.filter,
            diff: input.diff,
        },
        meta: { source: 'mcp' },
    });
};

export const handleEntityWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserEntityInput>(browserEntityInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    const { tabName, ...stepArgs } = input;
    return await runSingleStepWs(deps, tabName, {
        id: crypto.randomUUID(),
        name: 'browser.entity',
        args: stepArgs,
        meta: { source: 'mcp' },
    });
};

export const handleQueryWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserQueryInput>(browserQueryInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    const { tabName, ...stepArgs } = input;
    return await runSingleStepWs(deps, tabName, {
        id: crypto.randomUUID(),
        name: 'browser.query',
        args: stepArgs,
        meta: { source: 'mcp' },
    });
};

export const handleGetContentWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserGetContentInput>(browserGetContentInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.get_content',
        args: { ref: input.ref },
        meta: { source: 'mcp' },
    });
};

export const handleReadConsoleWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserReadConsoleInput>(browserReadConsoleInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.read_console',
        args: { limit: input.limit },
        meta: { source: 'mcp' },
    });
};

export const handleReadNetworkWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserReadNetworkInput>(browserReadNetworkInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.read_network',
        args: { limit: input.limit },
        meta: { source: 'mcp' },
    });
};

export const handleEvaluateWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserEvaluateInput>(browserEvaluateInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.evaluate',
        args: {
            expression: input.expression,
            arg: input.arg,
            mutatesPage: input.mutatesPage,
        },
        meta: { source: 'mcp' },
    });
};

export const handleTakeScreenshotWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserTakeScreenshotInput>(browserTakeScreenshotInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.take_screenshot',
        args: {
            nodeId: input.nodeId,
            selector: input.selector,
            resolveId: input.resolveId,
            full_page: input.full_page,
            inline: input.inline,
        },
        meta: { source: 'mcp' },
    });
};

export const handleCaptureResolveWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserCaptureResolveInput>(browserCaptureResolveInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.capture_resolve',
        args: {
            nodeId: input.nodeId,
            selector: input.selector,
            text: input.text,
            role: input.role,
            name: input.name,
            limit: input.limit,
            targets: input.targets,
        },
        meta: { source: 'mcp' },
    });
};
