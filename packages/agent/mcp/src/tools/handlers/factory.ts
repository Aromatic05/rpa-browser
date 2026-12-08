import type {McpToolHandler} from '../contracts';
import type {WorkspaceMcpToolDeps} from './contracts';
import {handleGotoWs, handleGoBackWs, handleReloadWs} from './navigation';
import {
    handleCreateTabWs,
    handleSwitchTabWs,
    handleCloseTabWs,
    handleGetPageInfoWs,
    handleListTabsWs,
} from './tabs';
import {
    handleClickWs,
    handleFillWs,
    handleTypeWs,
    handleSelectOptionWs,
    handleHoverWs,
    handleScrollWs,
    handlePressKeyWs,
    handleDragAndDropWs,
    handleMouseWs,
} from './actions';
import {
    handleSnapshotWs,
    handleCaptureResolveWs,
    handleEntityWs,
    handleQueryWs,
    handleGetContentWs,
    handleReadConsoleWs,
    handleReadNetworkWs,
    handleEvaluateWs,
    handleTakeScreenshotWs,
} from './observe';
import {handleBatchWs} from './batch';

const OBSERVATION_ONLY_TOOLS = new Set([
    'browser.list_tabs',
]);

const READ_ONLY_WORKSPACE_TOOLS = new Set([
    'browser.snapshot',
    'browser.capture_resolve',
    'browser.query',
    'browser.get_page_info',
    'browser.get_content',
    'browser.read_console',
    'browser.read_network',
    'browser.take_screenshot',
]);

const READ_ONLY_ENTITY_OPS = new Set([
    'list',
    'get',
    'find',
]);

const isReadOnlyWorkspaceCall = (toolName: string, args: unknown): boolean => {
    if (READ_ONLY_WORKSPACE_TOOLS.has(toolName)) {return true;}
    if (toolName !== 'browser.entity') {return false;}
    if (!args || typeof args !== 'object') {return false;}
    const op = (args as {op?: unknown}).op;
    return typeof op === 'string' && READ_ONLY_ENTITY_OPS.has(op);
};

const createAsyncFifoQueue = () => {
    let tail: Promise<void> = Promise.resolve();
    return async <T>(task: () => Promise<T>): Promise<T> => {
        const previous = tail;
        let release!: () => void;
        tail = new Promise<void>((resolve) => {
            release = resolve;
        });
        await previous;
        try {
            return await task();
        } finally {
            release();
        }
    };
};

export const createWorkspaceToolHandlers = (deps: WorkspaceMcpToolDeps): Record<string, McpToolHandler> => {
    const handlers: Record<string, McpToolHandler> = {
        'browser.goto': handleGotoWs(deps),
        'browser.go_back': handleGoBackWs(deps),
        'browser.reload': handleReloadWs(deps),
        'browser.create_tab': handleCreateTabWs(deps),
        'browser.switch_tab': handleSwitchTabWs(deps),
        'browser.close_tab': handleCloseTabWs(deps),
        'browser.get_page_info': handleGetPageInfoWs(deps),
        'browser.list_tabs': handleListTabsWs(deps),
        'browser.click': handleClickWs(deps),
        'browser.snapshot': handleSnapshotWs(deps),
        'browser.capture_resolve': handleCaptureResolveWs(deps),
        'browser.entity': handleEntityWs(deps),
        'browser.query': handleQueryWs(deps),
        'browser.get_content': handleGetContentWs(deps),
        'browser.read_console': handleReadConsoleWs(deps),
        'browser.read_network': handleReadNetworkWs(deps),
        'browser.evaluate': handleEvaluateWs(deps),
        'browser.fill': handleFillWs(deps),
        'browser.take_screenshot': handleTakeScreenshotWs(deps),
        'browser.type': handleTypeWs(deps),
        'browser.select_option': handleSelectOptionWs(deps),
        'browser.hover': handleHoverWs(deps),
        'browser.scroll': handleScrollWs(deps),
        'browser.press_key': handlePressKeyWs(deps),
        'browser.drag_and_drop': handleDragAndDropWs(deps),
        'browser.mouse': handleMouseWs(deps),
        'browser.batch': handleBatchWs(deps),
    };
    const runWorkspaceExecution = deps.runWorkspaceExecution;
    if (!runWorkspaceExecution) {return handlers;}
    const enqueueRead = createAsyncFifoQueue();
    return Object.fromEntries(Object.entries(handlers).map(([toolName, handler]) => [
        toolName,
        OBSERVATION_ONLY_TOOLS.has(toolName)
            ? handler
            : async (args: unknown) => {
                const run = async () => await runWorkspaceExecution(
                    `mcp.${toolName}`,
                    async () => await handler(args),
                );
                return isReadOnlyWorkspaceCall(toolName, args)
                    ? await enqueueRead(run)
                    : await run();
            },
    ]));
};
