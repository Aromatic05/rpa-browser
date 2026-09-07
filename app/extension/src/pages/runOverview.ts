import {el, productIcon} from "@rpa/workbench-ui/common";
import type {WorkbenchAutomationRun, WorkbenchRunProgramNode} from "@rpa/workbench-shell/workbenchDocuments";

const SVG_NS = 'http://www.w3.org/2000/svg';

type LayoutNode = Readonly<{
    node: WorkbenchRunProgramNode;
    depth: number;
    x: number;
    y: number;
}>;

export type RunOverviewViewState = {
    open: boolean;
};

export type RunOverviewOptions = Readonly<{
    run: WorkbenchAutomationRun;
    selectedNodeId?: string;
    state: RunOverviewViewState;
    onSelect: (nodeId: string, ancestorIds: readonly string[]) => void;
}>;

const layoutProgram = (nodes: readonly WorkbenchRunProgramNode[]): readonly LayoutNode[] => {
    const byId = new Map(nodes.map((node) => [node.id, node] as const));
    const depths = new Map<string, number>();
    const depthFor = (node: WorkbenchRunProgramNode, visiting = new Set<string>()): number => {
        const cached = depths.get(node.id);
        if (cached !== undefined) {return cached;}
        if (!node.parentId || !byId.has(node.parentId) || visiting.has(node.id)) {
            depths.set(node.id, 0);
            return 0;
        }
        const parent = byId.get(node.parentId);
        if (!parent) {return 0;}
        const next = new Set(visiting);
        next.add(node.id);
        const depth = depthFor(parent, next) + 1;
        depths.set(node.id, depth);
        return depth;
    };
    return nodes.map((node, index) => {
        const depth = depthFor(node);
        return {node, depth, x: 18 + depth * 172, y: 18 + index * 42};
    });
};

const graphLabel = (label: string): string => label.length > 22 ? `${label.slice(0, 21)}…` : label;

const ancestorIds = (
    node: WorkbenchRunProgramNode,
    byId: ReadonlyMap<string, LayoutNode>,
): readonly string[] => {
    const ids: string[] = [];
    let cursor = node.parentId ? byId.get(node.parentId)?.node : undefined;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        ids.push(cursor.id);
        cursor = cursor.parentId ? byId.get(cursor.parentId)?.node : undefined;
    }
    return ids;
};

export const renderRunProgramOverview = (options: RunOverviewOptions): HTMLElement | null => {
    const nodes = options.run.program?.nodes ?? [];
    if (nodes.length === 0) {return null;}
    const layout = layoutProgram(nodes);
    const byId = new Map(layout.map((entry) => [entry.node.id, entry] as const));
    const maxDepth = layout.reduce((depth, entry) => Math.max(depth, entry.depth), 0);
    const width = Math.max(360, 18 + (maxDepth + 1) * 172 + 154);
    const height = Math.max(74, 18 + layout.length * 42);

    const section = document.createElement('details');
    section.className = 'rpa-run-overview';
    section.dataset.rpaProductBlock = 'run-overview';
    section.open = options.state.open;
    const summary = document.createElement('summary');
    summary.className = 'rpa-run-overview-summary';
    const running = nodes.filter((node) => node.lifecycle === 'running').length;
    const failed = nodes.filter((node) => node.lifecycle === 'failed').length;
    const skipped = nodes.filter((node) => node.lifecycle === 'skipped').length;
    summary.append(
        productIcon('branch'),
        el('span', 'rpa-run-overview-title', ['Overview']),
        el('span', 'rpa-run-overview-count', [
            `${String(nodes.length)} nodes · ${String(running)} running · ${String(failed)} failed · ${String(skipped)} skipped`,
        ]),
    );
    section.append(summary);
    section.addEventListener('toggle', () => {options.state.open = section.open;});

    const scroller = el('div', 'rpa-run-overview-scroller');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.classList.add('rpa-run-overview-graph');
    svg.setAttribute('viewBox', `0 0 ${String(width)} ${String(height)}`);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('role', 'group');
    svg.setAttribute('aria-label', 'Program overview graph');

    for (const entry of layout) {
        const parent = entry.node.parentId ? byId.get(entry.node.parentId) : undefined;
        if (!parent) {continue;}
        const edge = document.createElementNS(SVG_NS, 'path');
        edge.classList.add('rpa-run-overview-edge');
        edge.dataset.rpaProductGraphEdge = 'true';
        const x1 = parent.x + 144;
        const y1 = parent.y + 14;
        const x2 = entry.x;
        const y2 = entry.y + 14;
        const mid = Math.max(x1 + 12, x1 + (x2 - x1) / 2);
        edge.setAttribute('d', `M ${String(x1)} ${String(y1)} C ${String(mid)} ${String(y1)}, ${String(mid)} ${String(y2)}, ${String(x2)} ${String(y2)}`);
        svg.append(edge);
    }

    for (const entry of layout) {
        const group = document.createElementNS(SVG_NS, 'g');
        group.classList.add('rpa-run-overview-node', `rpa-run-overview-node--${entry.node.lifecycle}`);
        group.dataset.rpaProductGraphNode = entry.node.id;
        group.dataset.rpaProductLifecycle = entry.node.lifecycle;
        group.setAttribute('role', 'button');
        group.setAttribute('tabindex', '0');
        group.setAttribute('aria-label', `${entry.node.label}, ${entry.node.lifecycle}${entry.node.source ? `, line ${String(entry.node.source.line)}` : ''}`);
        if (entry.node.id === options.run.currentNode?.id) {
            group.classList.add('rpa-run-overview-node--current');
            group.setAttribute('aria-current', 'step');
        }
        if (entry.node.id === options.selectedNodeId) {group.classList.add('rpa-run-overview-node--selected');}

        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', String(entry.x));
        rect.setAttribute('y', String(entry.y));
        rect.setAttribute('width', '144');
        rect.setAttribute('height', '28');
        rect.setAttribute('rx', '3');
        const dot = document.createElementNS(SVG_NS, 'circle');
        dot.setAttribute('cx', String(entry.x + 10));
        dot.setAttribute('cy', String(entry.y + 14));
        dot.setAttribute('r', '3');
        const text = document.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', String(entry.x + 18));
        text.setAttribute('y', String(entry.y + 18));
        text.textContent = graphLabel(entry.node.label);
        const title = document.createElementNS(SVG_NS, 'title');
        title.textContent = `${entry.node.label} · ${entry.node.kind} · ${entry.node.lifecycle}`;
        group.append(rect, dot, text, title);

        const select = (): void => {options.onSelect(entry.node.id, ancestorIds(entry.node, byId));};
        group.addEventListener('click', select);
        group.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.key !== 'Enter' && event.key !== ' ') {return;}
            event.preventDefault();
            select();
        });
        svg.append(group);
    }
    scroller.append(svg);
    section.append(scroller);
    return section;
};
