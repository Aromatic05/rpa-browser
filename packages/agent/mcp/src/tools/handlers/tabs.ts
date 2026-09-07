import crypto from 'crypto';
import {runStepList} from '@rpa/runner/runtime';
import type {McpToolHandler} from '../contracts';
import {
    browserCreateTabInputSchema,
    type BrowserCreateTabInput,
    browserSwitchTabInputSchema,
    type BrowserSwitchTabInput,
    browserCloseTabInputSchema,
    type BrowserCloseTabInput,
    browserGetPageInfoInputSchema,
    type BrowserGetPageInfoInput,
    browserListTabsInputSchema,
    type BrowserListTabsInput,
} from '../../schema/schemas';
import type {WorkspaceMcpToolDeps} from './contracts';
import {buildParseErrorResult, parseInput, resolveTabNameOrActiveWs, runSingleStepWs} from './invoke';

export const handleCreateTabWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserCreateTabInput>(browserCreateTabInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const { pipe, checkpoint } = await runStepList(
        deps.workspace.name,
        [{
            id: crypto.randomUUID(),
            name: 'browser.create_tab',
            args: {},
            meta: { source: 'mcp' },
        }],
        deps.runStepsDeps,
        { stopOnError: true },
    );
    const items = pipe.items as Array<{ stepId: string; ok: boolean; data?: unknown; error?: unknown }>;
    const results = items.map((item) => ({ stepId: item.stepId, ok: item.ok, data: item.data, error: item.error }));
    if (checkpoint.status === 'failed') {
        return {
            ok: false,
            results,
            error: results.find((item) => !item.ok)?.error,
        };
    }
    return { ok: results.every((item) => item.ok), results };
};

export const handleSwitchTabWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserSwitchTabInput>(browserSwitchTabInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    const sourceTabName = resolveTabNameOrActiveWs(deps, input.tabName);
    const result = await runSingleStepWs(deps, sourceTabName, {
        id: crypto.randomUUID(),
        name: 'browser.switch_tab',
        args: { tabName: sourceTabName },
        meta: { source: 'mcp' },
    });
    if (!result.ok) {return result;}
    return result;
};

export const handleCloseTabWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserCloseTabInput>(browserCloseTabInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.close_tab',
        args: { tabName: input.tabName },
        meta: { source: 'mcp' },
    });
};

export const handleGetPageInfoWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserGetPageInfoInput>(browserGetPageInfoInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    try {
        return await runSingleStepWs(
            deps,
            input.tabName,
            {
                id: crypto.randomUUID(),
                name: 'browser.get_page_info',
                args: {},
                meta: { source: 'mcp' },
            },
        );
    } catch {
        return {
            ok: false,
            results: [
                {
                    stepId: 'invalid',
                    ok: false,
                    error: {
                        code: 'ERR_NOT_FOUND',
                        message: 'tab not found',
                    },
                },
            ],
            error: {
                code: 'ERR_NOT_FOUND',
                message: 'tab not found',
            },
        };
    }
};

export const handleListTabsWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserListTabsInput>(browserListTabsInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    try {
        return await runSingleStepWs(
            deps,
            input.tabName,
            {
                id: crypto.randomUUID(),
                name: 'browser.list_tabs',
                args: {},
                meta: { source: 'mcp' },
            },
        );
    } catch {
        return {
            ok: false,
            results: [
                {
                    stepId: 'invalid',
                    ok: false,
                    error: {
                        code: 'ERR_NOT_FOUND',
                        message: 'tab not found',
                    },
                },
            ],
            error: {
                code: 'ERR_NOT_FOUND',
                message: 'tab not found',
            },
        };
    }
};
