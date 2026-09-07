import crypto from 'crypto';
import type {McpToolHandler} from '../contracts';
import {
    browserClickInputSchema,
    type BrowserClickInput,
    browserFillInputSchema,
    type BrowserFillInput,
    browserTypeInputSchema,
    type BrowserTypeInput,
    browserSelectOptionInputSchema,
    type BrowserSelectOptionInput,
    browserHoverInputSchema,
    type BrowserHoverInput,
    browserScrollInputSchema,
    type BrowserScrollInput,
    browserPressKeyInputSchema,
    type BrowserPressKeyInput,
    browserDragAndDropInputSchema,
    type BrowserDragAndDropInput,
    browserMouseInputSchema,
    type BrowserMouseInput,
} from '../../schema/schemas';
import type {WorkspaceMcpToolDeps} from './contracts';
import {buildParseErrorResult, parseInput, runSingleStepWs} from './invoke';

export const handleClickWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserClickInput>(browserClickInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    const options = {
        button: input.options?.button ?? 'left',
        double: input.options?.double ?? false,
    };
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.click',
        args: {
            nodeId: input.nodeId,
            selector: input.selector,
            resolveId: input.resolveId,
            options,
        },
        meta: { source: 'mcp' },
    });
};

export const handleFillWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserFillInput>(browserFillInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.fill',
        args: {
            nodeId: input.nodeId,
            selector: input.selector,
            resolveId: input.resolveId,
            value: input.value,
        },
        meta: { source: 'mcp' },
    });
};

export const handleTypeWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserTypeInput>(browserTypeInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.type',
        args: {
            nodeId: input.nodeId,
            selector: input.selector,
            resolveId: input.resolveId,
            text: input.text,
        },
        meta: { source: 'mcp' },
    });
};

export const handleSelectOptionWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserSelectOptionInput>(browserSelectOptionInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.select_option',
        args: {
            nodeId: input.nodeId,
            selector: input.selector,
            resolveId: input.resolveId,
            kind: 'native_select',
            values: input.values,
        },
        meta: { source: 'mcp' },
    });
};

export const handleHoverWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserHoverInput>(browserHoverInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.hover',
        args: {
            nodeId: input.nodeId,
            selector: input.selector,
            resolveId: input.resolveId,
        },
        meta: { source: 'mcp' },
    });
};

export const handleScrollWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserScrollInput>(browserScrollInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.scroll',
        args: {
            nodeId: input.nodeId,
            selector: input.selector,
            resolveId: input.resolveId,
            direction: input.direction,
            amount: input.amount ?? 600,
        },
        meta: { source: 'mcp' },
    });
};

export const handlePressKeyWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserPressKeyInput>(browserPressKeyInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.press_key',
        args: {
            key: input.key,
            nodeId: input.nodeId,
            selector: input.selector,
            resolveId: input.resolveId,
        },
        meta: { source: 'mcp' },
    });
};

export const handleDragAndDropWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserDragAndDropInput>(browserDragAndDropInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.drag_and_drop',
        args: {
            sourceNodeId: input.sourceNodeId,
            sourceSelector: input.sourceSelector,
            destNodeId: input.destNodeId,
            destSelector: input.destSelector,
            destCoord: input.destCoord,
        },
        meta: { source: 'mcp' },
    });
};

export const handleMouseWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserMouseInput>(browserMouseInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.mouse',
        args: {
            action: input.action,
            x: input.x,
            y: input.y,
            deltaY: input.deltaY,
            button: input.button,
        },
        meta: { source: 'mcp' },
    });
};
