import {
    classifyBrowserOperation,
    getBrowserOperationStaticClassification,
    type BrowserOperationClassification,
    type BrowserOperationStaticClassification,
} from '../../automation/runner/steps/effects';

export type AgentToolClassification = BrowserOperationClassification | 'control';
type AgentToolStaticClassification = BrowserOperationStaticClassification;

export type AgentBrowserTool = {
    name: string;
    classification: AgentToolStaticClassification;
};

const agentBrowserToolNames = [
    'browser.list_tabs',
    'browser.get_page_info',
    'browser.snapshot',
    'browser.capture_resolve',
    'browser.get_content',
    'browser.entity',
    'browser.query',
    'browser.read_console',
    'browser.read_network',
    'browser.take_screenshot',
    'browser.create_tab',
    'browser.switch_tab',
    'browser.close_tab',
    'browser.goto',
    'browser.go_back',
    'browser.reload',
    'browser.click',
    'browser.fill',
    'browser.type',
    'browser.select_option',
    'browser.batch',
    'browser.hover',
    'browser.scroll',
    'browser.press_key',
    'browser.drag_and_drop',
] as const;

export const AGENT_BROWSER_TOOLS: readonly AgentBrowserTool[] = agentBrowserToolNames.map((name) => ({
    name,
    classification: getBrowserOperationStaticClassification(name) ?? 'effect',
}));

export const resolveAgentBrowserToolNames = (): Set<string> =>
    new Set(AGENT_BROWSER_TOOLS.map((tool) => tool.name));

export const resolveAgentBrowserReadToolNames = (): Set<string> =>
    new Set(AGENT_BROWSER_TOOLS
        .filter((tool) => tool.classification === 'read')
        .map((tool) => tool.name));

/**
 * Planning controls may change only which already-open World is active; they
 * must not mutate page/business state. `browser.switch_tab` is intentionally
 * the sole member: opening/closing/navigating tabs remains transactional.
 */
export const resolveAgentBrowserPlanningControlToolNames = (): Set<string> =>
    new Set(['browser.switch_tab']);

export const resolveAgentBrowserToolExecutionMode = (name: string): 'parallel' | 'sequential' =>
    getBrowserOperationStaticClassification(name) === 'read' ? 'parallel' : 'sequential';

export const classifyAgentToolCall = (name: string, args: unknown): AgentToolClassification =>
    classifyBrowserOperation(name, args);
