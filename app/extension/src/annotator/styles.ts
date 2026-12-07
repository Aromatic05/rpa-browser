export const ANNOTATOR_CSS = `
:host {
    color-scheme: dark;
    --ann-bg: rgba(30, 30, 30, 0.96);
    --ann-bg-solid: #1e1e1e;
    --ann-bg-elevated: rgba(37, 37, 38, 0.97);
    --ann-bg-subtle: #2d2d30;
    --ann-bg-hover: #3a3d41;
    --ann-border: #333333;
    --ann-border-strong: #454545;
    --ann-text: #e2e8f0;
    --ann-text-secondary: #cccccc;
    --ann-text-muted: #9d9d9d;
    --ann-accent: #0e639c;
    --ann-accent-hover: #1177bb;
    --ann-accent-bright: #3b82f6;
    --ann-accent-soft: rgba(14, 99, 156, 0.24);
    --ann-danger: #f14c4c;
    --ann-danger-bg: rgba(90, 29, 29, 0.94);
    --ann-danger-border: #7f2d2d;
    --ann-success: #4ade80;
    --ann-success-bg: rgba(20, 83, 45, 0.45);
    --ann-success-border: #22543d;
    --ann-warning: #fbbf24;
    --ann-warning-bg: rgba(120, 53, 15, 0.42);
    --ann-warning-border: #854d0e;
    --ann-shadow: 0 12px 32px rgba(0, 0, 0, 0.48), 0 2px 8px rgba(0, 0, 0, 0.30);
    --ann-font: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}
[data-rpa-annotator-app="true"] {
    position: fixed;
    inset: 0;
    z-index: 1;
    pointer-events: none;
}
:host([data-rpa-highlight-only]) .floating-dock,
:host([data-rpa-highlight-only]) .annotator-toast,
:host([data-rpa-highlight-only]) .annotator-edit-anchor,
:host([data-rpa-highlight-only]) .pending-edit-anchor,
:host([data-rpa-highlight-only]) .pick-overlay,
:host([data-rpa-highlight-only]) .pick-guide {
    display: none !important;
}
:host([data-rpa-highlight-only]) .annotator-box,
:host([data-rpa-highlight-only]) .annotator-line,
:host([data-rpa-highlight-only]) .annotator-label,
:host([data-rpa-highlight-only]) .annotator-label-layer,
:host([data-rpa-highlight-only]) .annotator-canvas {
    pointer-events: none !important;
    cursor: default !important;
}
`;
