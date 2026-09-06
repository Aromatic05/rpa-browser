/**
 * Trace tools：绑定 Page/Context，提供原子操作函数集合。
 *
 * 设计说明：
 * - 统一通过 traceCall 记录 op.start/op.end
 * - 本层不做高阶策略，仅调用 Playwright 原语
 * - A11y snapshot 结果会进入 cache，供 adoptA11yNode 使用
 */

import type { BrowserContext, Locator, Page } from 'playwright';
import type { Action } from '@rpa/shared/action';
import type {
    ConsoleEntry,
    NetworkEntry,
    ToolResult,
    TraceContext,
    TraceHooks,
    TraceOpName,
    TraceSink,
    TraceTags,
} from './types';
import type {ExecutorPageRegistryPort} from '../context';
import type { RedactionPolicy } from '@rpa/shared/security';
import { traceCall } from './trace_call';
import { createLoggingHooks } from './hooks';
import { getA11yTree } from './a11y/getA11yTree';
import { createTabsTools } from './tools/tabs';
import { createPageTools } from './tools/page';
import { createLocatorTools } from './tools/locator';

export type {BrowserAutomationTools, TraceLocatorTarget} from './tools/contracts';
import type {BrowserAutomationTools} from './tools/contracts';

export const createTraceContext = (opts: {
    sinks?: TraceSink[];
    hooks?: TraceHooks;
    tags?: TraceTags;
    redact?: RedactionPolicy;
}): TraceContext => ({
    sinks: opts.sinks || [],
    // 默认启用日志 hooks，便于 demo/人工验收；调用方可显式覆盖为 noop
    hooks: opts.hooks || createLoggingHooks(),
    cache: {},
    tags: opts.tags,
    redact: opts.redact,
});

export const createTraceTools = (opts: {
    page: Page;
    context?: BrowserContext;
    pageRegistry?: ExecutorPageRegistryPort;
    workspaceName?: string;
    dispatchAction?: (action: Action) => Promise<Action>;
    sinks?: TraceSink[];
    hooks?: TraceHooks;
    tags?: TraceTags;
    redact?: RedactionPolicy;
}): { tools: BrowserAutomationTools; ctx: TraceContext } => {
    const ctx = createTraceContext({
        sinks: opts.sinks,
        hooks: opts.hooks,
        tags: opts.tags,
        redact: opts.redact,
    });
    let currentPage = opts.page;

    const run = <T,>(op: TraceOpName, args: unknown, fn: () => Promise<T>) =>
        traceCall(ctx, { op, args }, fn);

    const ensureA11yCache = async () => {
        if (!ctx.cache.a11yTree) {
            await getA11yTree(currentPage, ctx.cache);
        }
    };

    const resolveSelectorLocator = async (selector: string): Promise<Locator> => {
        const locator = currentPage.locator(selector);
        const count = await locator.count();
        if (count === 0) {
            throw { code: 'ERR_NOT_FOUND', message: 'selector not found', phase: 'trace', details: { selector } };
        }
        if (count > 1) {
            // Ambiguous selectors fail fast in the current trace tool.
            throw { code: 'ERR_AMBIGUOUS', message: 'selector matches multiple elements', phase: 'trace', details: { selector, count } };
        }
        return locator;
    };

    const base = {
        opts: {
            pageRegistry: opts.pageRegistry,
            workspaceName: opts.workspaceName,
            dispatchAction: opts.dispatchAction,
        },
        ctx,
        getCurrentPage: () => currentPage,
        setCurrentPage: (page: Page) => {
            currentPage = page;
        },
        run,
        ensureA11yCache,
        resolveSelectorLocator,
    };

    const tools = {
        ...createTabsTools(base),
        ...createPageTools(base),
        ...createLocatorTools(base),
    } as BrowserAutomationTools;

    return { tools, ctx };
};
