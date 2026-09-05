import type {ToolCallPresentation, ToolOutputPresentation, ToolPresentationField} from './contracts';

type ToolClassification = ToolCallPresentation['classification'];

const bounded = (value: string, max = 240): string => value.length <= max ? value : `${value.slice(0, max - 1)}…`;

const recordOf = (value: unknown): Readonly<Record<string, unknown>> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Readonly<Record<string, unknown>>
        : {};

const scalar = (value: unknown): string | undefined => {
    if (typeof value === 'string') {return bounded(value);}
    if (typeof value === 'number' || typeof value === 'boolean') {return String(value);}
    return undefined;
};

const safeFields = (toolName: string, args: unknown): readonly ToolPresentationField[] => {
    const input = recordOf(args);
    const allowed = toolName === 'browser.goto'
        ? ['url']
        : toolName === 'browser.switch_tab' || toolName === 'browser.close_tab'
            ? ['tabName']
            : toolName === 'agent.save_program'
                ? ['name']
                : toolName.startsWith('debug.')
                    ? ['programId', 'path', 'name']
                    : [];
    return allowed.flatMap((key) => {
        const value = scalar(input[key]);
        return value === undefined ? [] : [{label: key, value}];
    });
};

const browserActionTitle = (operation: string): string => ({
    click: 'Click',
    fill: 'Fill field',
    type: 'Type text',
    select_option: 'Select option',
    hover: 'Hover',
    scroll: 'Scroll',
    press_key: 'Press key',
    drag_and_drop: 'Drag and drop',
    batch: 'Apply browser actions',
}[operation] ?? 'Use browser');

const browserReadTitle = (operation: string): string => ({
    snapshot: 'Inspect page',
    get_page_info: 'Read page info',
    get_content: 'Read page content',
    list_tabs: 'List tabs',
    capture_resolve: 'Resolve target',
    entity: 'Inspect entity',
    query: 'Query page',
    read_console: 'Read console',
    read_network: 'Read network',
    take_screenshot: 'Capture screenshot',
}[operation] ?? 'Read browser state');

const browserNavigationTitle = (operation: string): string => ({
    goto: 'Navigate',
    go_back: 'Go back',
    reload: 'Reload page',
    create_tab: 'Open tab',
    switch_tab: 'Switch tab',
    close_tab: 'Close tab',
}[operation] ?? 'Navigate');

export const toolTitle = (toolName: string): string => {
    if (toolName.startsWith('browser.')) {
        const operation = toolName.slice('browser.'.length);
        if (['goto', 'go_back', 'reload', 'create_tab', 'switch_tab', 'close_tab'].includes(operation)) {
            return browserNavigationTitle(operation);
        }
        if (['snapshot', 'get_page_info', 'get_content', 'list_tabs', 'capture_resolve', 'entity', 'query', 'read_console', 'read_network', 'take_screenshot'].includes(operation)) {
            return browserReadTitle(operation);
        }
        return browserActionTitle(operation);
    }
    if (toolName === 'agent.execute_program') {return 'Run automation program';}
    if (toolName === 'agent.save_program') {return 'Save automation program';}
    if (toolName.startsWith('debug.')) {return `Debug · ${toolName.slice('debug.'.length).replaceAll('_', ' ')}`;}
    if (toolName.includes('knowledge')) {return 'Inspect knowledge';}
    if (toolName.includes('program')) {return 'Inspect automation program';}
    return toolName.replaceAll('_', ' ');
};

export const presentToolStart = (input: Readonly<{
    toolCallId: string;
    toolName: string;
    classification: ToolClassification;
    args: unknown;
}>): ToolCallPresentation => Object.freeze({
    toolCallId: input.toolCallId,
    toolName: input.toolName,
    classification: input.classification,
    title: toolTitle(input.toolName),
    status: 'running',
    fields: Object.freeze([...safeFields(input.toolName, input.args)]),
});

export const presentToolFinish = (
    call: ToolCallPresentation,
    failed: boolean,
): ToolCallPresentation => Object.freeze({...call, status: failed ? 'failed' : 'succeeded'});

const successSummary = (toolName: string): string => {
    if (toolName === 'browser.goto' || toolName === 'browser.go_back' || toolName === 'browser.reload') {return 'Navigation completed';}
    if (toolName === 'browser.snapshot') {return 'Page inspection completed';}
    if (toolName === 'browser.take_screenshot') {return 'Screenshot captured';}
    if (toolName.startsWith('browser.')) {return 'Browser operation completed';}
    if (toolName === 'agent.execute_program') {return 'Program execution completed';}
    if (toolName === 'agent.save_program') {return 'Program saved';}
    if (toolName.startsWith('debug.')) {return 'Debugger operation completed';}
    return 'Tool completed';
};

export const presentToolOutput = (
    toolCallId: string,
    toolName: string,
    status: ToolOutputPresentation['status'],
): ToolOutputPresentation => Object.freeze({
    toolCallId,
    toolName,
    status,
    summary: status === 'pending'
        ? 'Waiting for result'
        : status === 'streaming'
            ? 'Receiving output'
            : status === 'failed'
                ? 'Tool failed'
                : successSummary(toolName),
});
