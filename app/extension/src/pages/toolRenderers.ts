import {el, productIcon, type ProductIconName} from "@rpa/workbench-ui/common";
import type {WorkbenchChatBlock} from "@rpa/workbench-shell/workbenchDocuments";

type ToolCallBlock = Extract<WorkbenchChatBlock, {kind: 'tool_call'}>;
type ToolOutputBlock = Extract<WorkbenchChatBlock, {kind: 'tool_output'}>;

type ToolBlock = ToolCallBlock | ToolOutputBlock;

export interface ToolRenderer {
    matches(toolName: string): boolean;
    render(block: ToolBlock): HTMLElement;
}

abstract class ProductToolRenderer implements ToolRenderer {
    abstract matches(toolName: string): boolean;
    abstract readonly icon: ProductIconName;
    abstract readonly family: string;

    render(block: ToolBlock): HTMLElement {
        return block.kind === 'tool_call' ? this.renderCall(block) : this.renderOutput(block);
    }

    protected renderCall(block: ToolCallBlock): HTMLElement {
        const failed = block.call.status === 'failed';
        const node = el('details', `rpa-chat-tool rpa-chat-tool--typed${failed ? ' rpa-chat-tool--failed' : ''}`);
        node.dataset.rpaProductTool = block.call.toolName;
        if (block.call.status === 'running') {node.setAttribute('open', '');}
        const summary = el('summary', 'rpa-chat-tool-summary');
        summary.append(
            productIcon('chevron-right'),
            productIcon(this.icon),
            el('span', 'rpa-chat-tool-title', [block.call.title]),
            block.call.status === 'running'
                ? el('span', 'rpa-chat-tool-spinner')
                : productIcon(failed ? 'error' : 'check'),
        );
        const detail = el('div', 'rpa-chat-tool-detail');
        detail.append(el('div', 'rpa-chat-tool-family', [this.family]));
        for (const field of block.call.fields) {
            detail.append(el('div', 'rpa-chat-tool-field', [
                el('span', 'rpa-chat-tool-field-key', [field.label]),
                el('span', 'rpa-chat-tool-field-value', [field.value]),
            ]));
        }
        node.append(summary, detail);
        return node;
    }

    protected renderOutput(block: ToolOutputBlock): HTMLElement {
        const failed = block.output.status === 'failed';
        const active = block.output.status === 'pending' || block.output.status === 'streaming';
        const node = el('div', `rpa-chat-tool-output${active ? ' rpa-chat-tool-output--streaming' : ''}${failed ? ' rpa-chat-tool-output--failed' : ''}`);
        node.dataset.rpaProductToolOutput = block.output.toolName;
        node.append(
            active ? el('span', 'rpa-chat-tool-spinner') : productIcon(failed ? 'error' : 'check'),
            el('span', 'rpa-chat-tool-output-text', [block.output.summary]),
        );
        return node;
    }
}

export class BrowserNavigationToolRenderer extends ProductToolRenderer {
    readonly icon = 'run' as const;
    readonly family = 'browser navigation';
    private readonly names = new Set([
        'browser.goto', 'browser.go_back', 'browser.reload',
        'browser.create_tab', 'browser.switch_tab', 'browser.close_tab',
    ]);
    matches(toolName: string): boolean {return this.names.has(toolName);}
}

export class BrowserInspectionToolRenderer extends ProductToolRenderer {
    readonly icon = 'search' as const;
    readonly family = 'browser inspection';
    private readonly names = new Set([
        'browser.list_tabs', 'browser.get_page_info', 'browser.snapshot',
        'browser.capture_resolve', 'browser.get_content', 'browser.entity',
        'browser.query', 'browser.read_console', 'browser.read_network',
        'browser.take_screenshot',
    ]);
    matches(toolName: string): boolean {return this.names.has(toolName);}
}

export class BrowserActionToolRenderer extends ProductToolRenderer {
    readonly icon = 'edit' as const;
    readonly family = 'browser action';
    matches(toolName: string): boolean {return toolName.startsWith('browser.');}
}

export class DebugToolRenderer extends ProductToolRenderer {
    readonly icon = 'step-over' as const;
    readonly family = 'debugger';
    matches(toolName: string): boolean {return toolName.startsWith('debug.');}
}

export class ProgramToolRenderer extends ProductToolRenderer {
    readonly icon = 'script' as const;
    readonly family = 'automation program';
    matches(toolName: string): boolean {
        return toolName.startsWith('agent.') || toolName.includes('program') || toolName.includes('knowledge');
    }
}

export class GenericToolRenderer extends ProductToolRenderer {
    readonly icon = 'settings' as const;
    readonly family = 'tool';
    matches(_toolName: string): boolean {return true;}
}

export class ToolRendererRegistry {
    constructor(private readonly renderers: readonly ToolRenderer[]) {}

    forTool(toolName: string): ToolRenderer {
        const renderer = this.renderers.find((candidate) => candidate.matches(toolName));
        if (!renderer) {throw new Error(`no renderer registered for ${toolName}`);}
        return renderer;
    }

    render(block: ToolBlock): HTMLElement {
        const toolName = block.kind === 'tool_call' ? block.call.toolName : block.output.toolName;
        return this.forTool(toolName).render(block);
    }
}

export const workbenchToolRenderers = new ToolRendererRegistry([
    new BrowserNavigationToolRenderer(),
    new BrowserInspectionToolRenderer(),
    new BrowserActionToolRenderer(),
    new DebugToolRenderer(),
    new ProgramToolRenderer(),
    new GenericToolRenderer(),
]);
