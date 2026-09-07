import crypto from 'crypto';
import type {McpToolHandler} from '../contracts';
import {
    browserGotoInputSchema,
    type BrowserGotoInput,
    browserGoBackInputSchema,
    type BrowserGoBackInput,
    browserReloadInputSchema,
    type BrowserReloadInput,
} from '../../schema/schemas';
import type {WorkspaceMcpToolDeps} from './contracts';
import {buildParseErrorResult, parseInput, runSingleStepWs} from './invoke';

export const handleGotoWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserGotoInput>(browserGotoInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.goto',
        args: { url: input.url },
        meta: { source: 'mcp' },
    });
};

export const handleGoBackWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserGoBackInput>(browserGoBackInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.go_back',
        args: {},
        meta: { source: 'mcp' },
    });
};

export const handleReloadWs = (deps: WorkspaceMcpToolDeps): McpToolHandler => async (args: unknown) => {
    const parsed = parseInput<BrowserReloadInput>(browserReloadInputSchema, args);
    if (!parsed.ok) {return buildParseErrorResult(parsed.error);}
    const input = parsed.data;
    return await runSingleStepWs(deps, input.tabName, {
        id: crypto.randomUUID(),
        name: 'browser.reload',
        args: {},
        meta: { source: 'mcp' },
    });
};
