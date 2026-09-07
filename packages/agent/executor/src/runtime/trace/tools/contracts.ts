import type {ToolResult, ConsoleEntry, NetworkEntry} from '../types';
import type {A11yCandidate} from '../a11y/find';

export type TraceLocatorTarget = {
    a11yNodeId?: string;
    selector?: string;
    role?: string;
    name?: string;
};

type TraceA11yHint = {
    role?: string;
    name?: string;
    text?: string;
};

export type BrowserAutomationTools = {
    'trace.tabs.create': (args: {workspaceName: string; url?: string; timeout?: number}) => Promise<ToolResult<{tabName: string}>>;
    'trace.tabs.switch': (args: {workspaceName: string; tabName: string}) => Promise<ToolResult>;
    'trace.tabs.close': (args: {workspaceName: string; tabName?: string}) => Promise<ToolResult>;
    'trace.page.goto': (args: {url: string; timeout?: number}) => Promise<ToolResult>;
    'trace.page.goBack': (args: {timeout?: number}) => Promise<ToolResult>;
    'trace.page.reload': (args: {timeout?: number}) => Promise<ToolResult>;
    'trace.page.getInfo': () => Promise<ToolResult<{url: string; title: string; tabName?: string; tabs?: Array<{tabName: string; url?: string; title?: string}>}>>;
    'trace.page.snapshotA11y': (args: {includeA11y: boolean; focusOnly: boolean}) => Promise<ToolResult<{snapshotId: string; a11y?: string}>>;
    'trace.page.readConsole': (args?: {limit?: number}) => Promise<ToolResult<ConsoleEntry[]>>;
    'trace.page.readNetwork': (args?: {limit?: number}) => Promise<ToolResult<NetworkEntry[]>>;
    'trace.page.evaluate': (args: {expression: string; arg?: unknown}) => Promise<ToolResult<unknown>>;
    'trace.page.screenshot': (args: {fullPage?: boolean} & TraceLocatorTarget) => Promise<ToolResult<string>>;
    'trace.page.scrollBy': (args: {direction: 'up' | 'down'; amount: number}) => Promise<ToolResult>;
    'trace.a11y.findByA11yHint': (args: {hint: TraceA11yHint}) => Promise<ToolResult<A11yCandidate[]>>;
    'trace.a11y.resolveByNodeId': (args: {a11yNodeId: string}) => Promise<ToolResult<{a11yNodeId: string}>>;
    'trace.locator.waitForVisible': (args: TraceLocatorTarget & {timeout?: number}) => Promise<ToolResult>;
    'trace.locator.scrollIntoView': (args: TraceLocatorTarget) => Promise<ToolResult>;
    'trace.locator.highlight': (args: TraceLocatorTarget & {highlightMs: number; candidateIndex: number; stepId: string; stepName: string}) => Promise<ToolResult>;
    'trace.locator.click': (args: TraceLocatorTarget & {timeout?: number; button?: 'left' | 'right' | 'middle'; candidateIndex?: number; candidateTimeoutMs?: number; loadStateBeforeClick?: 'domcontentloaded' | 'load'; pageReadyWaitMs?: number}) => Promise<ToolResult>;
    'trace.locator.focus': (args: TraceLocatorTarget) => Promise<ToolResult>;
    'trace.locator.fill': (args: TraceLocatorTarget & {value: string}) => Promise<ToolResult>;
    'trace.locator.type': (args: TraceLocatorTarget & {text: string; delayMs?: number}) => Promise<ToolResult>;
    'trace.locator.selectOption': (args: TraceLocatorTarget & {values: string[]; timeout?: number}) => Promise<ToolResult<{selected: string[]}>>;
    'trace.locator.readSelectState': (args: TraceLocatorTarget) => Promise<ToolResult<{selectedValues: string[]; selectedLabels: string[]}>>;
    'trace.locator.hover': (args: TraceLocatorTarget) => Promise<ToolResult>;
    'trace.locator.dragDrop': (args: {source: TraceLocatorTarget; dest?: TraceLocatorTarget; destCoord?: {x: number; y: number}}) => Promise<ToolResult>;
    'trace.page.scrollTo': (args: {x: number; y: number}) => Promise<ToolResult>;
    'trace.keyboard.press': (args: {key: string}) => Promise<ToolResult>;
    'trace.mouse.action': (args: {action: 'move' | 'down' | 'up' | 'wheel' | 'click' | 'dblclick'; x: number; y: number; deltaY?: number; button?: 'left' | 'right' | 'middle'}) => Promise<ToolResult>;
};
