import type { Locator, Page } from 'playwright';
import type {ExecutorPageRegistryPort} from '../../../runtime/context';
import type { Action } from '@rpa/shared/action';
import type { ToolResult, TraceContext, TraceOpName } from '../types';

export type CreateToolsOptions = {
    pageRegistry?: ExecutorPageRegistryPort;
    workspaceName?: string;
    dispatchAction?: (action: Action) => Promise<Action>;
};

export type RunOp = <T>(op: TraceOpName, args: unknown, fn: () => Promise<T>) => Promise<ToolResult<T>>;

export type ToolsBuildContext = {
    opts: CreateToolsOptions;
    ctx: TraceContext;
    getCurrentPage: () => Page;
    setCurrentPage: (page: Page) => void;
    run: RunOp;
    ensureA11yCache: () => Promise<void>;
    resolveSelectorLocator: (selector: string) => Promise<Locator>;
};
