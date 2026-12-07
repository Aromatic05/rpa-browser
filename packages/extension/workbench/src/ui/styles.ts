/**
 * Product shell styles: semantic, non-brand design tokens and scoped layout
 * (spec §15). All styles live inside the shadow root; `:host { all: initial }`
 * guarantees no page styles leak in and none leak out.
 */
const baseProductStyles = `
:host {
    all: initial;
}
.rpa-root {
    --rpa-surface: #ffffff;
    --rpa-surface-raised: #f8fafc;
    --rpa-border: #e2e8f0;
    --rpa-text: #0f172a;
    --rpa-text-muted: #64748b;
    --rpa-accent: #2563eb;
    --rpa-danger: #dc2626;
    --rpa-success: #16a34a;
    --rpa-warning: #d97706;
    --rpa-error: #b91c1c;
    --rpa-info: #0284c7;
    --rpa-focus-ring: #2563eb;

    font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    font-size: 13px;
    line-height: 1.45;
    color: var(--rpa-text);
    background: var(--rpa-surface);
    box-sizing: border-box;
}
.rpa-root *,
.rpa-root *::before,
.rpa-root *::after {
    box-sizing: border-box;
}
.rpa-launcher,
.rpa-panel {
    pointer-events: auto;
}

/* ---- Launcher (spec §3) ---- */
.rpa-launcher {
    position: fixed;
    top: 50%;
    right: 12px;
    transform: translateY(-50%);
    min-width: 68px;
    height: 44px;
    padding: 0 16px;
    border-radius: 999px;
    border: none;
    background: var(--rpa-text);
    color: var(--rpa-surface);
    font-size: 13px;
    font-weight: 650;
    cursor: pointer;
    box-shadow: 0 8px 20px rgba(15, 23, 42, 0.22);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1;
}
.rpa-launcher[hidden] { display: none; }
.rpa-launcher:focus-visible {
    outline: 2px solid var(--rpa-focus-ring);
    outline-offset: 2px;
}
.rpa-launcher-dot {
    position: absolute;
    bottom: 2px;
    right: 2px;
    width: 10px;
    height: 10px;
    border-radius: 999px;
    border: 2px solid var(--rpa-surface);
    background: var(--rpa-text-muted);
}
.rpa-launcher-dot--running {
    background: var(--rpa-info);
}
.rpa-launcher-dot--waiting {
    background: var(--rpa-warning);
}
.rpa-launcher-dot--teach {
    background: var(--rpa-danger);
}
.rpa-launcher-dot--disconnected {
    background: var(--rpa-text-muted);
}
.rpa-launcher-badge {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 18px;
    height: 18px;
    border-radius: 999px;
    background: var(--rpa-warning);
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 4px;
}

/* ---- Panel shell (spec §4) ---- */
.rpa-panel {
    position: fixed;
    top: 0;
    right: 0;
    height: 100vh;
    display: flex;
    flex-direction: column;
    background: var(--rpa-surface);
    border-left: 1px solid var(--rpa-border);
    box-shadow: -12px 0 28px rgba(15, 23, 42, 0.18);
    z-index: 1;
}
.rpa-panel[hidden] {
    display: none;
}
.rpa-resize {
    position: absolute;
    top: 0;
    left: -3px;
    width: 6px;
    height: 100%;
    cursor: col-resize;
    touch-action: none;
}
.rpa-header {
    min-height: 48px;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 4px;
    padding: 8px;
    border-bottom: 1px solid var(--rpa-border);
    background: var(--rpa-surface);
}
.rpa-brand {
    font-size: 17px;
    font-weight: 700;
    margin-right: 8px;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.rpa-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    width: 100%;
}
.rpa-nav-btn {
    border: none;
    background: transparent;
    color: var(--rpa-text-muted);
    font-size: 13px;
    padding: 6px 8px;
    border-radius: 8px;
    cursor: pointer;
    flex: 1 1 0;
}
.rpa-nav-btn:hover {
    background: var(--rpa-surface-raised);
    color: var(--rpa-text);
}
.rpa-nav-btn.active {
    color: var(--rpa-accent);
    font-weight: 700;
    background: var(--rpa-surface-raised);
}
.rpa-nav-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}
.rpa-header-tools {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    flex: 0 0 auto;
}
.rpa-header-state {
    color: var(--rpa-text-muted);
    font-size: 12px;
    white-space: nowrap;
}
.rpa-header-action {
    padding: 5px 8px;
    white-space: nowrap;
}
.rpa-icon-btn {
    border: none;
    background: transparent;
    color: var(--rpa-text-muted);
    width: 28px;
    height: 28px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 14px;
    display: flex;
    align-items: center;
    justify-content: center;
}
.rpa-icon-btn:hover {
    background: var(--rpa-surface-raised);
    color: var(--rpa-text);
}
.rpa-icon-btn.active {
    color: var(--rpa-accent);
}
.rpa-dev-btn.active {
    color: var(--rpa-accent);
    font-weight: 700;
}

.rpa-body {
    flex: 1 1 auto;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 16px;
    background: var(--rpa-surface-raised);
}
.rpa-footer {
    flex: 0 0 auto;
    border-top: 1px solid var(--rpa-border);
    padding: 8px;
    background: var(--rpa-surface);
}

/* ---- Surface headers / banners ---- */
.rpa-connection-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--rpa-border);
    background: var(--rpa-surface-raised);
    font-size: 12px;
    color: var(--rpa-text);
}
.rpa-connection-banner[hidden] { display: none; }
.rpa-dev-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--rpa-border);
    background: var(--rpa-surface-raised);
    font-size: 12px;
    color: var(--rpa-text);
}
.rpa-human-control-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid var(--rpa-warning);
    border-radius: 8px;
    background: rgba(217, 119, 6, 0.08);
    color: var(--rpa-text);
    margin-bottom: 12px;
}

/* ---- Cards / typography ---- */
.rpa-section-title {
    font-size: 17px;
    font-weight: 700;
    margin: 0 0 12px;
}
.rpa-card-title {
    font-size: 15px;
    font-weight: 700;
    margin: 0 0 4px;
}
.rpa-card {
    background: var(--rpa-surface);
    border: 1px solid var(--rpa-border);
    border-radius: 12px;
    padding: 12px;
    margin-bottom: 12px;
}
.rpa-card > * + * {
    margin-top: 8px;
}
.rpa-muted {
    color: var(--rpa-text-muted);
    font-size: 12px;
}
.rpa-hint {
    color: var(--rpa-text-muted);
    font-size: 11px;
}
.rpa-empty {
    color: var(--rpa-text-muted);
    font-size: 12px;
    padding: 8px 0;
}
.rpa-field-label {
    display: block;
    font-size: 12px;
    font-weight: 600;
    margin-bottom: 4px;
}
.rpa-input,
.rpa-textarea,
.rpa-select {
    width: 100%;
    box-sizing: border-box;
    padding: 8px;
    font-size: 13px;
    font-family: inherit;
    color: var(--rpa-text);
    background: var(--rpa-surface);
    border: 1px solid var(--rpa-border);
    border-radius: 8px;
}
.rpa-textarea {
    min-height: 96px;
    max-height: 240px;
    resize: vertical;
}
.rpa-input:focus-visible,
.rpa-textarea:focus-visible,
.rpa-select:focus-visible,
.rpa-btn:focus-visible,
.rpa-details summary:focus-visible {
    outline: 2px solid var(--rpa-focus-ring);
    outline-offset: 1px;
}
.rpa-error-strip {
    border: 1px solid var(--rpa-error);
    background: rgba(185, 28, 28, 0.06);
    color: var(--rpa-error);
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 12px;
}

/* ---- Buttons (spec §15 hierarchy) ---- */
.rpa-btn {
    font-family: inherit;
    font-size: 13px;
    padding: 7px 12px;
    border-radius: 8px;
    border: 1px solid var(--rpa-border);
    background: var(--rpa-surface);
    color: var(--rpa-text);
    cursor: pointer;
}
.rpa-btn--primary {
    background: var(--rpa-accent);
    border-color: var(--rpa-accent);
    color: #fff;
    font-weight: 600;
}
.rpa-btn--danger {
    background: transparent;
    border-color: var(--rpa-danger);
    color: var(--rpa-danger);
}
.rpa-btn--danger.rpa-btn--armed {
    background: var(--rpa-danger);
    color: #fff;
}
.rpa-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}
.rpa-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}
.rpa-row--between {
    justify-content: space-between;
}
.rpa-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 12px;
}

/* ---- Status conventions (icon + text, color-independent) ---- */
.rpa-status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
}
.rpa-status-text {
    white-space: nowrap;
}
.rpa-status--running {
    color: var(--rpa-text);
}
.rpa-status--waiting {
    color: var(--rpa-warning);
}
.rpa-status--success {
    color: var(--rpa-success);
}
.rpa-status--error {
    color: var(--rpa-error);
}
.rpa-status--info {
    color: var(--rpa-info);
}
.rpa-status--muted {
    color: var(--rpa-text-muted);
}
.rpa-pulse .rpa-icon {
    animation: rpa-pulse 1.6s ease-in-out infinite;
}

/* ---- Timeline (spec §6) ---- */
.rpa-timeline {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.rpa-timeline-item {
    display: flex;
    gap: 8px;
    align-items: baseline;
    font-size: 13px;
}
.rpa-timeline-item .rpa-icon {
    color: var(--rpa-text-muted);
}
.rpa-timeline-item--effect .rpa-icon {
    color: var(--rpa-info);
}
.rpa-timeline-item--conflict .rpa-icon {
    color: var(--rpa-warning);
}
.rpa-timeline-item--resolved .rpa-icon {
    color: var(--rpa-success);
}
.rpa-timeline-main {
    min-width: 0;
    overflow-wrap: anywhere;
}
.rpa-timeline-time {
    margin-left: auto;
    flex: 0 0 auto;
    color: var(--rpa-text-muted);
    font-size: 11px;
}
.rpa-timeline-item--assistant,
.rpa-timeline-item--tool {
    align-items: flex-start;
}
.rpa-timeline-item--assistant .rpa-icon {
    color: var(--rpa-accent);
}
.rpa-agent-output,
.rpa-tool-call {
    min-width: 0;
    flex: 1 1 auto;
}
.rpa-agent-output-label {
    color: var(--rpa-text-muted);
    font-size: 11px;
    font-weight: 700;
    margin-bottom: 3px;
}
.rpa-agent-output-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 1.5;
}
.rpa-tool-call-heading {
    display: flex;
    align-items: baseline;
    gap: 8px;
}
.rpa-tool-call-name {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    font-weight: 700;
    overflow-wrap: anywhere;
}
.rpa-tool-call-status {
    margin-left: auto;
    flex: 0 0 auto;
    font-size: 11px;
    color: var(--rpa-text-muted);
}
.rpa-tool-call-status--ok {
    color: var(--rpa-success);
}
.rpa-tool-call-status--failed,
.rpa-timeline-item--tool-error .rpa-icon {
    color: var(--rpa-error);
}
.rpa-tool-call-args {
    display: block;
    margin-top: 4px;
    padding: 5px 7px;
    border-radius: 6px;
    background: var(--rpa-surface-soft);
    color: var(--rpa-text-muted);
    font-size: 11px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}

/* ---- Library (spec §9.3) ---- */
.rpa-library-section {
    margin-bottom: 16px;
}
.rpa-library-heading {
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.02em;
    color: var(--rpa-text-muted);
    margin: 0 0 6px;
}
.rpa-library-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border: 1px solid var(--rpa-border);
    border-radius: 8px;
    background: var(--rpa-surface);
    margin-bottom: 6px;
}
.rpa-library-item .rpa-library-main {
    flex: 1;
    min-width: 0;
}
.rpa-library-name {
    font-size: 13px;
    font-weight: 600;
}
.rpa-library-meta {
    font-size: 11px;
    color: var(--rpa-text-muted);
}

/* ---- Developer disclosure (spec §10) ---- */
.rpa-dev-disclosure {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--rpa-text-muted);
}
.rpa-dev-surface {
    padding: 12px;
    border: 1px dashed var(--rpa-border);
    border-radius: 8px;
    background: var(--rpa-surface);
}
.rpa-dev-diagnostics { margin: 12px 0; }
.rpa-dev-diagnostics-content { display: grid; gap: 10px; }
.rpa-dev-section { border: 1px solid #333; background: #1e1e1e; }
.rpa-dev-section-title { margin: 0; padding: 6px 8px; border-bottom: 1px solid #333; color: #cccccc; font-size: 11px; font-weight: 600; }
.rpa-dev-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.rpa-dev-metric { min-width: 0; display: grid; gap: 2px; padding: 6px 8px; border-right: 1px solid #2b2b2b; border-bottom: 1px solid #2b2b2b; }
.rpa-dev-metric-label { color: #858585; font-size: 10px; }
.rpa-dev-metric-value { color: #d4d4d4; font-family: var(--rpa-font-mono); font-size: 11px; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.rpa-dev-turns { max-height: 150px; overflow: auto; border: 1px solid #333; border-top: 0; }
.rpa-dev-turn { display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; gap: 8px; align-items: center; min-height: 24px; padding: 3px 8px; border-top: 1px solid #2b2b2b; color: #b8b8b8; font-family: var(--rpa-font-mono); font-size: 10px; font-variant-numeric: tabular-nums; }
.rpa-dev-turn:first-child { border-top: 0; }
.rpa-dev-turn-index { color: #858585; }
.rpa-dev-turn-warning { color: #f48771; }
.rpa-dev-turn--warning { background: rgba(244, 135, 113, .06); }

/* ---- Details collapsible ---- */
.rpa-details {
    font-size: 12px;
    color: var(--rpa-text-muted);
}
.rpa-details summary {
    cursor: pointer;
    color: var(--rpa-text);
}
.rpa-details-list {
    margin: 6px 0 0;
    padding-left: 16px;
}

.rpa-options {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.rpa-option {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 10px;
    border: 1px solid var(--rpa-border);
    border-radius: 8px;
    background: var(--rpa-surface);
}
.rpa-option--recommended {
    border-color: var(--rpa-accent);
}
.rpa-option--disabled {
    opacity: 0.6;
}

@keyframes rpa-pulse {
    0%,
    100% {
        opacity: 1;
    }
    50% {
        opacity: 0.35;
    }
}

/* ---- Indeterminate progress (spec §6) ---- */
.rpa-indeterminate-wrap {
    margin: 4px 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.rpa-indeterminate {
    height: 4px;
    border-radius: 999px;
    background: var(--rpa-surface-raised);
    overflow: hidden;
    position: relative;
}
.rpa-indeterminate::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    width: 40%;
    left: -40%;
    background: var(--rpa-accent);
    animation: rpa-slide 1.4s ease-in-out infinite;
}
@keyframes rpa-slide {
    0% {
        left: -40%;
    }
    100% {
        left: 100%;
    }
}

/* ---- Teach setup ---- */
.rpa-teach-option {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 6px 0;
}
.rpa-teach-option .rpa-hint {
    display: block;
    width: 100%;
}

/* ---- Workbench document tabs (spec §3) ---- */
.rpa-tabhost {
    flex: 0 0 auto;
    position: relative;
    border-bottom: 1px solid var(--rpa-border);
    background: var(--rpa-surface);
}
.rpa-tabs {
    display: flex;
    align-items: stretch;
    gap: 2px;
    padding: 4px 4px 0;
}
.rpa-tabs-scroll {
    display: flex;
    align-items: stretch;
    gap: 2px;
    overflow-x: auto;
    flex: 1 1 auto;
    min-width: 0;
    scrollbar-width: thin;
}
.rpa-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border: 1px solid transparent;
    border-bottom: none;
    border-radius: 8px 8px 0 0;
    color: var(--rpa-text-muted);
    font-size: 12px;
    white-space: nowrap;
    cursor: pointer;
    user-select: none;
}
.rpa-tab:hover {
    background: var(--rpa-surface-raised);
    color: var(--rpa-text);
}
.rpa-tab--active {
    background: var(--rpa-surface-raised);
    border-color: var(--rpa-border);
    color: var(--rpa-text);
    font-weight: 600;
}
.rpa-tab-activate:focus-visible {
    outline: 2px solid var(--rpa-focus-ring);
    outline-offset: -2px;
}
.rpa-tab-activate {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
}
.rpa-tab-label {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
}
.rpa-tab-discriminator {
    flex: 0 0 auto;
}
.rpa-tab-dirty,
.rpa-tab-run-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex: 0 0 auto;
}
.rpa-tab-dirty {
    background: var(--rpa-warning);
}
.rpa-tab-run-dot {
    background: var(--rpa-info);
}
.rpa-tab-pin {
    border: none;
    background: transparent;
    font-size: 10px;
    color: var(--rpa-text-muted);
    cursor: pointer;
    padding: 2px;
    border-radius: 4px;
    line-height: 1;
}
.rpa-tab-pin:hover {
    background: var(--rpa-border);
    color: var(--rpa-text);
}
.rpa-tab-pin--active {
    color: var(--rpa-accent);
}
.rpa-tab-close {
    border: none;
    background: transparent;
    color: var(--rpa-text-muted);
    cursor: pointer;
    font-size: 12px;
    line-height: 1;
    padding: 2px;
    border-radius: 4px;
}
.rpa-tab-close:hover {
    background: var(--rpa-border);
    color: var(--rpa-text);
}
.rpa-tabs-chrome {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: 0 0 auto;
}
.rpa-chrome-action {
    padding: 4px 8px;
    white-space: nowrap;
}
.rpa-authoring-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px;
}
.rpa-menu {
    position: absolute;
    top: 100%;
    right: 4px;
    z-index: 3;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 180px;
    padding: 8px;
    border: 1px solid var(--rpa-border);
    border-radius: 8px;
    background: var(--rpa-surface);
    box-shadow: 0 8px 20px rgba(15, 23, 42, 0.18);
}

/* ---- Shared composer (spec §4) ---- */
.rpa-composer-host {
    flex: 0 0 auto;
    border-top: 1px solid var(--rpa-border);
    background: var(--rpa-surface);
    padding: 8px;
}
.rpa-composer {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.rpa-composer-input {
    min-height: 56px;
    max-height: 160px;
    resize: vertical;
}
.rpa-composer-controls {
    display: flex;
    align-items: center;
    gap: 8px;
}
.rpa-composer-mode {
    width: auto;
    flex: 0 0 auto;
}
.rpa-composer-primary-actions {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
}
.rpa-composer-send { min-width: 40px; }
.rpa-composer-amend { min-width: 40px; }

/* ---- Open resource palette (spec §3.2) ---- */
.rpa-palette {
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.rpa-palette-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 50vh;
    overflow-y: auto;
}
.rpa-palette-heading {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.02em;
    color: var(--rpa-text-muted);
    margin-top: 8px;
}
.rpa-palette-item {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    text-align: left;
    border: 1px solid var(--rpa-border);
    border-radius: 8px;
    background: var(--rpa-surface);
    padding: 8px 10px;
    cursor: pointer;
    font: inherit;
    color: var(--rpa-text);
}
.rpa-palette-item:hover {
    background: var(--rpa-surface-raised);
}
.rpa-palette-item-title {
    font-weight: 600;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}
.rpa-palette-item-meta {
    margin-left: auto;
    flex: 0 0 auto;
    font-size: 11px;
    color: var(--rpa-text-muted);
}
.rpa-palette-authoring {
    display: flex;
    flex-direction: column;
    gap: 6px;
    border-top: 1px solid var(--rpa-border);
    padding-top: 8px;
}

/* ---- Script document (spec §6) ---- */
.rpa-script-empty {
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.rpa-script-open-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.rpa-script-open-item {
    text-align: left;
}
.rpa-script-editor {
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.rpa-script-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}
.rpa-script-name {
    font-weight: 700;
    font-size: 13px;
}
.rpa-script-source {
    width: 100%;
    min-height: 40vh;
    box-sizing: border-box;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    line-height: 1.5;
    padding: 8px;
    color: var(--rpa-text);
    background: var(--rpa-surface);
    border: 1px solid var(--rpa-border);
    border-radius: 8px;
    resize: vertical;
    white-space: pre;
}
.rpa-diagnostics {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.rpa-diagnostic {
    font-size: 12px;
    padding: 4px 8px;
    border-radius: 6px;
}
.rpa-diagnostic--error {
    color: var(--rpa-error);
    background: rgba(185, 28, 28, 0.06);
}
.rpa-diagnostic--warning {
    color: var(--rpa-warning);
    background: rgba(217, 119, 6, 0.08);
}

/* ---- Chat document (spec §10) ---- */
.rpa-chat-empty {
    padding: 8px 0;
}
.rpa-chat-transcript {
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.rpa-chat-block {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
}
.rpa-chat-block-label {
    font-size: 11px;
    font-weight: 700;
    color: var(--rpa-text-muted);
}
.rpa-chat-block--user .rpa-chat-text {
    background: var(--rpa-surface);
    border: 1px solid var(--rpa-border);
    border-radius: 8px;
    padding: 6px 10px;
}
.rpa-chat-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
.rpa-chat-caret {
    display: inline-block;
    width: 7px;
    height: 14px;
    margin-left: 2px;
    vertical-align: text-bottom;
    background: var(--rpa-accent);
    animation: rpa-pulse 1.2s ease-in-out infinite;
}
.rpa-chat-block--action,
.rpa-chat-block--interaction,
.rpa-chat-block--artifact,
.rpa-chat-block--notice {
    flex-direction: row;
    align-items: baseline;
    gap: 8px;
    color: var(--rpa-text-muted);
}
.rpa-chat-block--failed {
    color: var(--rpa-error);
}
.rpa-chat-block--warning {
    color: var(--rpa-warning);
}
.rpa-chat-interaction {
    margin-top: 12px;
}

/* ---- Run / resource documents ---- */
.rpa-run-stage {
    margin-bottom: 12px;
}
.rpa-run-interaction {
    margin-bottom: 12px;
}
.rpa-run-terminal,
.rpa-run-save {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 12px;
}
.rpa-resource-doc-header {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 12px;
}
.rpa-resource-symbol {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
}
.rpa-resource-fields {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 12px;
}
.rpa-resource-field {
    display: flex;
    gap: 8px;
    font-size: 12px;
}
.rpa-resource-field-label {
    color: var(--rpa-text-muted);
    min-width: 90px;
}
.rpa-resource-field-value {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.rpa-resource-missing {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.rpa-composer-context {
    margin-top: 6px;
}
.rpa-activity-bar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    border: 1px solid var(--rpa-border);
    border-radius: 8px;
    background: var(--rpa-surface);
    padding: 8px 10px;
    margin-bottom: 12px;
}

@media (prefers-reduced-motion: reduce) {
    .rpa-pulse .rpa-icon {
        animation: none;
    }
    .rpa-indeterminate::after {
        animation: none;
        display: none;
    }
    .rpa-chat-caret {
        animation: none;
    }
}
`;
// Second-phase semantic Workbench affordances: Entity ↔ Page anchors and
// compiler/runtime-derived Program structure. These remain compact so the
// webpage keeps the majority of horizontal space.
const workbenchSemanticStyles = `
.rpa-entity-chip {
    appearance: none;
    border: 1px solid var(--rpa-border);
    border-radius: 999px;
    background: var(--rpa-surface-raised);
    color: inherit;
    font: inherit;
    line-height: 1.2;
    padding: 2px 7px;
    margin: 0 2px;
    cursor: pointer;
}
.rpa-entity-chip:hover,
.rpa-entity-chip:focus-visible {
    border-color: var(--rpa-focus-ring);
    outline: none;
}
.rpa-entity-label--stale {
    opacity: .65;
}
.rpa-run-program {
    display: grid;
    gap: 3px;
    padding: 10px 0;
}
.rpa-run-program > .rpa-card-title {
    margin-bottom: 4px;
}
.rpa-run-program-branch {
    display: grid;
    gap: 2px;
}
.rpa-run-program-node {
    display: grid;
    grid-template-columns: 14px 16px minmax(0, 1fr) auto;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 3px 6px 3px calc(6px + (var(--rpa-run-depth) * 14px));
    border-radius: 6px;
}
.rpa-run-program-node--selected {
    outline: 1px solid color-mix(in srgb, var(--rpa-focus-ring) 55%, transparent);
    outline-offset: -1px;
}
.rpa-run-program-toggle {
    width: 14px;
    height: 14px;
    display: inline-grid;
    place-items: center;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--rpa-text-muted);
    cursor: pointer;
}
.rpa-run-program-toggle:disabled {
    visibility: hidden;
}
.rpa-run-program-toggle > .rpa-symbol {
    width: 11px;
    height: 11px;
    transition: transform 80ms linear;
}
.rpa-run-program-toggle--expanded > .rpa-symbol {
    transform: rotate(90deg);
}
.rpa-run-program-node--current {
    background: var(--rpa-surface-raised);
    box-shadow: inset 2px 0 0 var(--rpa-focus-ring);
}
.rpa-chat-message-actions {
    display: flex;
    align-items: center;
    gap: 1px;
    min-height: 18px;
    opacity: 0;
    transition: opacity 80ms linear;
}
.rpa-chat-message-actions--visible { opacity: 1; }
.rpa-chat-block:hover > .rpa-chat-message-actions,
.rpa-chat-block:focus-within > .rpa-chat-message-actions,
.rpa-chat-tool-detail:hover > .rpa-chat-message-actions,
.rpa-chat-tool-detail:focus-within > .rpa-chat-message-actions {
    opacity: 1;
}
.rpa-chat-recovery-action {
    width: max-content;
    min-height: 26px;
    margin-top: 4px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px;
}
.rpa-chat-message-action {
    width: 22px;
    height: 22px;
    min-width: 22px;
    min-height: 22px;
    padding: 2px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 3px;
}
.rpa-chat-message-action > .rpa-symbol,
.rpa-chat-message-action > .rpa-symbol svg {
    width: 14px;
    height: 14px;
}
.rpa-chat-message-editor {
    width: 100%;
    min-height: 54px;
    resize: vertical;
    padding: 7px 8px;
    border: 1px solid #007acc;
    border-radius: 3px;
    outline: 0;
    background: #1e1e1e;
    color: #dcdcaa;
    font: inherit;
    line-height: 1.5;
}
.rpa-run-program-node--skipped .rpa-run-program-label,
.rpa-run-program-node--pending .rpa-run-program-label {
    color: var(--rpa-text-muted);
}
.rpa-run-program-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.rpa-run-program-source {
    appearance: none;
    padding: 1px 3px;
    border: 0;
    border-radius: 2px;
    background: transparent;
    color: var(--rpa-text-muted);
    font: inherit;
    font-size: 11px;
    white-space: nowrap;
    cursor: pointer;
}
.rpa-run-program-source:hover,
.rpa-run-program-source:focus-visible { color: var(--rpa-text); background: var(--rpa-surface-soft); outline: none; }
`;

/* 2026 IDE reset: VS Code Dark+-like shell, dense flat documents, symbol-first
 * chrome. Kept as a final override while legacy document styles are retired. */
const ideWorkbenchStyles = `
.rpa-root {
    --rpa-surface: #1e1e1e;
    --rpa-surface-raised: #252526;
    --rpa-surface-soft: #2a2d2e;
    --rpa-border: #2b2b2b;
    --rpa-text: #cccccc;
    --rpa-text-muted: #9d9d9d;
    --rpa-accent: #007acc;
    --rpa-danger: #f14c4c;
    --rpa-success: #89d185;
    --rpa-warning: #cca700;
    --rpa-error: #f14c4c;
    --rpa-info: #4fc1ff;
    --rpa-focus-ring: #007fd4;
    --rpa-font-sans: ui-sans-serif, system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', 'Segoe UI', Roboto, sans-serif;
    --rpa-font-mono: 'JetBrainsMono Nerd Font Mono', 'CaskaydiaCove Nerd Font Mono', 'FiraCode Nerd Font Mono', 'JetBrains Mono', 'Cascadia Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-family: var(--rpa-font-sans);
    font-size: 13px;
    line-height: 1.5;
    color: var(--rpa-text);
    background: var(--rpa-surface);
}
.rpa-root code,
.rpa-root pre,
.rpa-root kbd {
    font-family: var(--rpa-font-mono);
}
.rpa-panel {
    background: var(--rpa-surface);
    border-left: 1px solid #313131;
    box-shadow: none;
}
.rpa-resize { left: -5px; width: 10px; }
.rpa-resize:hover,
.rpa-resize:active { background: rgba(0, 122, 204, .72); }
.rpa-body {
    padding: 0;
    overflow: auto;
    background: var(--rpa-surface);
    scrollbar-color: rgba(121,121,121,.35) transparent;
    scrollbar-width: thin;
}
.rpa-body[data-rpa-product-document='chat'],
.rpa-body[data-rpa-product-document='run'],
.rpa-body[data-rpa-product-document='resource'],
.rpa-body[data-rpa-product-document='developer'],
.rpa-body[data-rpa-product-document='teach-overlay'],
.rpa-body[data-rpa-product-document='annotate-overlay'] { padding: 12px 14px 18px; }
.rpa-connection-banner,
.rpa-dev-banner {
    background: #252526;
    border-color: #333;
    min-height: 28px;
    padding: 4px 10px;
}
.rpa-card,
.rpa-dev-surface,
.rpa-option,
.rpa-library-item,
.rpa-activity-bar {
    border-radius: 0;
    border: 0;
    background: transparent;
    box-shadow: none;
    padding-left: 0;
    padding-right: 0;
}
.rpa-btn {
    border-radius: 2px;
    border-color: #3c3c3c;
    background: #2d2d30;
    color: var(--rpa-text);
    font: inherit;
    min-height: 28px;
    padding: 4px 9px;
}
.rpa-btn:hover:not(:disabled) { background: #3a3d41; }
.rpa-btn--primary { background: #0e639c; border-color: #0e639c; }
.rpa-btn--primary:hover:not(:disabled) { background: #1177bb; }
.rpa-input,
.rpa-textarea,
.rpa-select {
    border-radius: 2px;
    border-color: #3c3c3c;
    background: #3c3c3c;
    color: #f0f0f0;
    font: inherit;
}
.rpa-input:focus-visible,
.rpa-textarea:focus-visible,
.rpa-select:focus-visible,
.rpa-btn:focus-visible,
.rpa-details summary:focus-visible,
.rpa-symbol-button:focus-visible {
    outline: 1px solid var(--rpa-focus-ring);
    outline-offset: -1px;
}

/* Persistent IDE chrome */
.rpa-tabhost {
    background: #181818;
    border-bottom: 1px solid #2b2b2b;
}
.rpa-tabs {
    height: 36px;
    padding: 0;
    gap: 0;
    background: #181818;
}
.rpa-tabs-scroll { gap: 0; scrollbar-width: none; }
.rpa-tabs-scroll::-webkit-scrollbar { display: none; }
.rpa-tab {
    position: relative;
    flex: 0 0 auto;
    min-width: 44px;
    height: 36px;
    gap: 6px;
    padding: 0 9px;
    border: 0;
    border-right: 1px solid #2b2b2b;
    border-radius: 0;
    background: #181818;
    color: #969696;
    font-size: 12px;
}
.rpa-tab:hover { background: #242424; color: #d4d4d4; }
.rpa-tab--active {
    background: #1e1e1e;
    color: #f0f0f0;
    font-weight: 400;
}
.rpa-tab--active::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 1px;
    background: #007acc;
}
.rpa-tab-label { max-width: 132px; }
.rpa-symbol { width: 16px; height: 16px; display: inline-grid; place-items: center; flex: 0 0 auto; }
.rpa-symbol svg { display: block; }
.rpa-symbol-button,
.rpa-tab-close,
.rpa-tab-pin,
.rpa-editor-action {
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: #a8a8a8;
    cursor: pointer;
}
.rpa-symbol-button:hover:not(:disabled),
.rpa-tab-close:hover,
.rpa-tab-pin:hover,
.rpa-editor-action:hover:not(:disabled) { background: #2a2d2e; color: #f0f0f0; }
.rpa-symbol-button[hidden] { display: none; }
.rpa-editor-action[hidden] { display: none; }
.rpa-editor-action--active { background: #37373d; color: #ffffff; }
.rpa-symbol-button:disabled,
.rpa-editor-action:disabled { opacity: .35; cursor: default; }
.rpa-script-save-as {
    position: absolute;
    z-index: 10;
    top: 34px;
    right: 12px;
    width: min(300px, calc(100% - 72px));
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 5px 7px;
    align-items: center;
    padding: 7px 8px;
    border: 1px solid #555;
    border-radius: 3px;
    background: #252526;
    box-shadow: 0 6px 20px rgba(0,0,0,.4);
}
.rpa-script-save-as[hidden] { display: none; }
.rpa-script-save-as-label { grid-column: 1 / -1; color: #cccccc; font-size: 12px; }
.rpa-script-save-as-input { min-width: 0; height: 26px; box-sizing: border-box; padding: 2px 6px; border: 1px solid #3c3c3c; border-radius: 2px; outline: none; background: #1e1e1e; color: #d4d4d4; font: inherit; }
.rpa-script-save-as-input:focus { border-color: #007acc; }
.rpa-script-save-as-actions { display: flex; gap: 2px; }
.rpa-script-save-as-validation { grid-column: 1 / -1; color: #cca700; font-size: 11px; }
.rpa-script-save-as-validation[hidden] { display: none; }
.rpa-tabs-chrome { height: 36px; gap: 0; padding: 4px 4px 4px 2px; background: #181818; }
.rpa-chrome-action { width: 28px; height: 28px; }
.rpa-tab-end { width: 18px; height: 22px; display: inline-grid; place-items: center; margin-left: 1px; }
.rpa-tab-close { width: 18px; height: 18px; opacity: 0; }
.rpa-tab:hover .rpa-tab-close,
.rpa-tab--active .rpa-tab-close { opacity: 1; }
.rpa-tab-dirty { grid-area: 1/1; width: 8px; height: 8px; background: #c5c5c5; }
.rpa-tab-end .rpa-tab-close { grid-area: 1/1; }
.rpa-tab:not(:hover) .rpa-tab-end:has(.rpa-tab-dirty) .rpa-tab-close { opacity: 0; }
.rpa-tab:hover .rpa-tab-end:has(.rpa-tab-dirty) .rpa-tab-dirty { opacity: 0; }
.rpa-tab-run-dot { width: 7px; height: 7px; background: #89d185; box-shadow: 0 0 0 2px rgba(137,209,133,.12); }
.rpa-tab--dragging { opacity: .45; }
.rpa-tab--drop-before::after,
.rpa-tab--drop-after::after {
    content: '';
    position: absolute;
    top: 4px;
    bottom: 4px;
    width: 2px;
    background: #007acc;
    pointer-events: none;
}
.rpa-tab--drop-before::after { left: 0; }
.rpa-tab--drop-after::after { right: 0; }
.rpa-context-menu {
    position: fixed;
    z-index: 2147483646;
    pointer-events: auto;
    min-width: 170px;
    padding: 4px;
    border: 1px solid #454545;
    border-radius: 4px;
    background: #252526;
    box-shadow: 0 8px 24px rgba(0,0,0,.38);
}
.rpa-context-menu-item {
    display: block;
    width: 100%;
    min-height: 28px;
    padding: 4px 8px;
    border: 0;
    border-radius: 2px;
    background: transparent;
    color: #cccccc;
    text-align: left;
    font-family: var(--rpa-font-sans);
    font-size: 12px;
    line-height: 18px;
    cursor: pointer;
}
.rpa-context-menu-item:hover:not(:disabled),
.rpa-context-menu-item:focus-visible { background: #04395e; color: #ffffff; outline: none; }
.rpa-context-menu-item:disabled { color: #6a6a6a; cursor: default; }

/* Collapsed launcher is a right-edge Workbench handle, not a text pill. */
.rpa-launcher {
    right: 0;
    width: 44px;
    min-width: 44px;
    height: 50px;
    padding: 0;
    border: 1px solid #4a4a4a;
    border-right: 0;
    border-radius: 8px 0 0 8px;
    background: #252526;
    color: #e6e6e6;
    box-shadow: inset 3px 0 0 #007acc, -4px 4px 16px rgba(0,0,0,.42);
    transition: background-color .12s ease, border-color .12s ease, color .12s ease;
}
.rpa-launcher:hover { background: #2d3033; border-color: #666666; color: #ffffff; }
.rpa-launcher-open-icon { transform: translateX(-1px); }

/* Editor */
.rpa-body > .rpa-document-view { min-width: 0; min-height: 0; }
.rpa-body.rpa-resource-editor-document > .rpa-document-view { flex: 1 1 auto; display: flex; flex-direction: column; }
.rpa-editor-document { height: 100%; overflow: hidden; display: flex; flex-direction: column; }
.rpa-editor-shell { position: relative; flex: 1 1 auto; min-height: 260px; background: #1e1e1e; overflow: hidden; }
.rpa-build-review { flex: 0 0 auto; border-bottom: 1px solid #333333; background: #252526; }
.rpa-build-review-header { min-height: 30px; display: flex; align-items: center; gap: 7px; padding: 3px 8px; }
.rpa-build-review-header > .rpa-icon { color: #89d185; }
.rpa-build-review-summary { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #cccccc; font-size: 12px; }
.rpa-build-diff { margin: 0; max-height: 180px; overflow: auto; border-top: 1px solid #333333; background: #1e1e1e; color: #d4d4d4; font: 12px/18px var(--rpa-font-mono); }
.rpa-build-diff-line { display: block; min-height: 18px; padding: 0 10px; white-space: pre; }
.rpa-build-diff-line--add { background: rgba(46,160,67,.14); color: #b4ddb8; }
.rpa-build-diff-line--remove { background: rgba(248,81,73,.12); color: #f0b2ae; }
.rpa-build-diff-line--context { color: #8c8c8c; }
.rpa-editor-codelens {
    position: absolute;
    top: 1px;
    right: 8px;
    z-index: 4;
    display: flex;
    gap: 2px;
    opacity: .72;
}
.rpa-editor-codelens:hover { opacity: 1; }
.rpa-editor-breadcrumb {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 28px;
    min-width: 0;
    padding: 0 84px 0 54px;
    border-bottom: 1px solid #2b2b2b;
    background: #1e1e1e;
    color: #9d9d9d;
    overflow: hidden;
    white-space: nowrap;
}
.rpa-editor-breadcrumb[hidden] { visibility: hidden; }
.rpa-editor-breadcrumb-item {
    appearance: none;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 180px;
    height: 22px;
    padding: 1px 4px;
    border: 0;
    border-radius: 2px;
    background: transparent;
    color: #b7b7b7;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 11px/20px var(--rpa-font-mono);
    cursor: pointer;
}
.rpa-editor-breadcrumb-item:hover,
.rpa-editor-breadcrumb-item:focus-visible { background: #2a2d2e; color: #f0f0f0; outline: none; }
.rpa-editor-breadcrumb-separator { flex: 0 0 auto; color: #666; font-size: 12px; }
.rpa-editor-plane { display: grid; grid-template-columns: 54px minmax(0,1fr); height: 100%; }
.rpa-editor-gutter {
    overflow: hidden;
    padding-top: 8px;
    background: #1e1e1e;
    color: #858585;
    user-select: none;
}
.rpa-editor-gutter-line { height: 20px; display: grid; grid-template-columns: 18px 1fr; align-items: center; }
.rpa-editor-gutter-line--current { background: rgba(0,122,204,.13); }
.rpa-editor-breakpoint-slot { width: 10px; height: 10px; padding: 0; border: 0; background: transparent; justify-self: center; border-radius: 50%; }
.rpa-editor-breakpoint-slot--active { background: #e51400; box-shadow: 0 0 0 1px rgba(255,255,255,.18); }
.rpa-editor-breakpoint-slot--conditional { border-radius: 1px; transform: rotate(45deg) scale(.88); }
.rpa-editor-breakpoint-slot--disabled {
    background: transparent;
    box-shadow: inset 0 0 0 2px rgba(229,20,0,.58);
    opacity: .7;
}
.rpa-editor-gutter-line:hover .rpa-editor-breakpoint-slot { box-shadow: inset 0 0 0 1px rgba(241,76,76,.35); }
.rpa-editor-gutter-line:hover .rpa-editor-breakpoint-slot--active { box-shadow: 0 0 0 1px rgba(255,255,255,.18); }
.rpa-editor-gutter-line:hover .rpa-editor-breakpoint-slot--disabled { box-shadow: inset 0 0 0 2px rgba(241,76,76,.8); }
.rpa-editor-line-number { text-align: right; padding-right: 8px; font-variant-numeric: tabular-nums; }
.rpa-editor-viewport { position: relative; min-width: 0; height: 100%; overflow: hidden; }
.rpa-editor-projection,
.rpa-editor-input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 8px 18px 40px 6px;
    border: 0;
    outline: none;
    resize: none;
    overflow: auto;
    white-space: pre;
    tab-size: 4;
    font: 13px/20px var(--rpa-font-mono);
}
.rpa-editor-projection { pointer-events: none; color: #d4d4d4; background: #1e1e1e; scrollbar-width: none; }
.rpa-editor-input {
    z-index: 2;
    color: transparent;
    caret-color: #aeafad;
    background: transparent;
    -webkit-text-fill-color: transparent;
    scrollbar-color: rgba(121,121,121,.35) transparent;
    scrollbar-width: thin;
}
.rpa-editor-input::selection { background: rgba(0,122,204,.55); }
.rpa-editor-shell--codemirror { display: grid; grid-template-rows: 28px auto minmax(0,1fr); }
.rpa-editor-shell--codemirror .rpa-editor-breadcrumb { grid-row: 1; }
.rpa-editor-shell--codemirror .rpa-build-generating { grid-row: 2; }
.rpa-editor-shell--codemirror .rpa-editor-cm { grid-row: 3; height: auto; min-width: 0; min-height: 0; }
.rpa-build-generating {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 28px;
    padding: 4px 12px;
    border-bottom: 1px solid #2b2b2b;
    background: #232629;
    color: #b8c4d0;
    font-size: 12px;
}
.rpa-build-generating[hidden] { display: none; }
.rpa-build-generating-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.rpa-editor-shell--codemirror .rpa-editor-cm > .cm-editor { height: 100%; }
.rpa-editor-shell--codemirror .rpa-editor-input {
    position: relative;
    inset: auto;
    width: auto;
    height: auto;
    min-width: 0;
    margin: 0;
    border: 0;
    outline: none;
    resize: none;
    overflow: visible;
    white-space: pre-wrap;
    color: inherit;
    caret-color: inherit;
    background: transparent;
    -webkit-text-fill-color: currentColor;
}
.rpa-editor-shell--codemirror .cm-scroller { scrollbar-color: rgba(121,121,121,.35) transparent; scrollbar-width: thin; }
.rpa-editor-shell--codemirror .cm-content:has(.cm-placeholder) {
    white-space: pre-wrap;
    flex-shrink: 1;
    min-width: 0;
}
.rpa-editor-shell--codemirror .cm-line:has(.cm-placeholder) {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
.rpa-editor-shell--codemirror .cm-placeholder {
    color: #6e6e6e;
    font-family: var(--rpa-font-sans);
    font-style: italic;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    display: inline;
}
.rpa-editor-code-line { display: block; height: 20px; }
.rpa-editor-code-line--current { background: rgba(0,122,204,.12); }
.rpa-editor-code-line--error {
    text-decoration-line: underline;
    text-decoration-style: wavy;
    text-decoration-color: #f14c4c;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
}
.rpa-editor-code-line--warning {
    text-decoration-line: underline;
    text-decoration-style: wavy;
    text-decoration-color: #cca700;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
}
.rpa-editor-gutter-line--error .rpa-editor-line-number { color: #f14c4c; }
.rpa-editor-gutter-line--warning .rpa-editor-line-number { color: #cca700; }
.rpa-editor-diagnostic-glyph--error,
.rpa-editor-diagnostic-glyph--warning { position: relative; box-shadow: none !important; }
.rpa-editor-diagnostic-glyph--error::after,
.rpa-editor-diagnostic-glyph--warning::after {
    content: '';
    position: absolute;
    inset: 2px;
    transform: rotate(45deg);
    border: 1px solid currentColor;
}
.rpa-editor-diagnostic-glyph--error { color: #f14c4c; }
.rpa-editor-diagnostic-glyph--warning { color: #cca700; }
.rpa-editor-global-diagnostics {
    position: absolute;
    left: 8px;
    right: 12px;
    bottom: 8px;
    z-index: 4;
    min-height: 28px;
    display: grid;
    grid-template-columns: 16px minmax(0,1fr) auto;
    align-items: center;
    gap: 7px;
    padding: 4px 8px;
    border: 1px solid #4b4b4b;
    border-radius: 3px;
    background: #252526;
    box-shadow: 0 4px 16px rgba(0,0,0,.28);
    color: #cccccc;
    pointer-events: auto;
}
.rpa-editor-global-diagnostics[hidden] { display: none; }
.rpa-editor-global-diagnostics--error { border-left: 2px solid #f14c4c; }
.rpa-editor-global-diagnostics--warning { border-left: 2px solid #cca700; }
.rpa-editor-global-diagnostics--info { border-left: 2px solid #3794ff; }
.rpa-editor-global-diagnostic-message { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rpa-editor-global-diagnostic-count { color: #858585; }
.rpa-editor-rename {
    position: absolute;
    top: 38px;
    right: 18px;
    z-index: 7;
    display: grid;
    grid-template-columns: auto minmax(160px, 240px);
    align-items: center;
    gap: 8px;
    padding: 7px 8px;
    border: 1px solid #555;
    border-radius: 3px;
    background: #252526;
    box-shadow: 0 6px 20px rgba(0,0,0,.4);
}
.rpa-editor-rename[hidden] { display: none; }
.rpa-editor-rename-label { color: #9d9d9d; font-size: 12px; }
.rpa-editor-rename-input {
    min-width: 0;
    padding: 4px 6px;
    border: 1px solid #3c3c3c;
    outline: none;
    background: #1e1e1e;
    color: #d4d4d4;
    font: inherit;
}
.rpa-editor-rename-input:focus { border-color: #007acc; }
.rpa-editor-find {
    position: absolute;
    z-index: 8;
    top: 32px;
    right: 14px;
    width: min(430px, calc(100% - 76px));
    padding: 4px;
    border: 1px solid #3c3c3c;
    border-radius: 3px;
    background: #252526;
    box-shadow: 0 4px 14px rgba(0,0,0,.35);
}
.rpa-editor-find[hidden] { display: none; }
.rpa-editor-find-row { display: flex; align-items: center; gap: 3px; min-height: 24px; }
.rpa-editor-replace-row { margin-top: 3px; }
.rpa-editor-replace-row[hidden] { display: none; }
.rpa-editor-find-input {
    min-width: 0;
    flex: 1 1 auto;
    height: 24px;
    padding: 2px 6px;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    outline: none;
    background: #1e1e1e;
    color: #cccccc;
    font: inherit;
}
.rpa-editor-find-input:focus { border-color: #007acc; }
.rpa-editor-find-status { flex: 0 0 auto; min-width: 52px; color: #858585; text-align: right; font-size: 11px; }
.rpa-editor-find-action {
    flex: 0 0 auto;
    min-width: 22px;
    height: 22px;
    padding: 0 4px;
    border: 0;
    border-radius: 2px;
    background: transparent;
    color: #cccccc;
    font: inherit;
    cursor: pointer;
}
.rpa-editor-find-action:hover { background: #2a2d2e; }
.rpa-editor-find-action--text { min-width: 44px; font-size: 11px; }
.rpa-editor-breakpoint-condition {
    position: absolute;
    z-index: 9;
    top: 32px;
    left: 54px;
    display: grid;
    grid-template-columns: auto minmax(180px, 1fr) 24px 24px;
    align-items: center;
    gap: 4px;
    width: min(520px, calc(100% - 72px));
    padding: 5px 6px;
    border: 1px solid #3c3c3c;
    border-radius: 3px;
    background: #252526;
    box-shadow: 0 4px 14px rgba(0,0,0,.35);
}
.rpa-editor-breakpoint-condition[hidden] { display: none; }
.rpa-editor-breakpoint-condition-label { color: #9d9d9d; font-size: 11px; white-space: nowrap; }
.rpa-editor-breakpoint-condition-input {
    min-width: 0;
    height: 24px;
    padding: 2px 6px;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    outline: none;
    background: #1e1e1e;
    color: #d4d4d4;
    font: inherit;
}
.rpa-editor-breakpoint-condition-input:focus { border-color: #007acc; }
.rpa-editor-auxiliary {
    position: absolute;
    z-index: 6;
    left: 54px;
    right: 0;
    bottom: 0;
    max-height: 38%;
    min-height: 96px;
    border-top: 1px solid #3c3c3c;
    background: #181818;
    box-shadow: 0 -4px 14px rgba(0,0,0,.2);
}
.rpa-editor-auxiliary[hidden] { display: none; }
.rpa-editor-auxiliary-header {
    display: flex;
    align-items: center;
    min-height: 28px;
    padding: 2px 6px 2px 10px;
    border-bottom: 1px solid #2b2b2b;
}
.rpa-editor-auxiliary-title { flex: 1 1 auto; color: #cccccc; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
.rpa-editor-auxiliary-body { max-height: 190px; overflow: auto; }
.rpa-editor-auxiliary-row {
    appearance: none;
    display: grid;
    grid-template-columns: 18px minmax(0,1fr) auto;
    align-items: center;
    width: 100%;
    min-height: 26px;
    gap: 6px;
    padding: 3px 9px;
    border: 0;
    background: transparent;
    color: #cccccc;
    text-align: left;
    font: inherit;
    cursor: pointer;
}
.rpa-editor-auxiliary-row:hover { background: #2a2d2e; }
.rpa-editor-auxiliary-message { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rpa-editor-auxiliary-location { color: #858585; font-size: 11px; white-space: nowrap; }
.rpa-editor-auxiliary-empty { padding: 12px 10px; color: #858585; }
.rpa-editor-symbol-hover {
    display: grid;
    gap: 2px;
    max-width: 360px;
    padding: 6px 8px;
    border: 1px solid #454545;
    border-radius: 3px;
    background: #252526;
    color: #cccccc;
    box-shadow: 0 5px 18px rgba(0,0,0,.35);
    font: 12px/17px var(--rpa-font-mono);
}
.rpa-editor-symbol-hover-name { color: #dcdcaa; font-weight: 600; }
.rpa-editor-symbol-hover-meta { color: #9d9d9d; }
.rpa-token--keyword { color: #c586c0; }
.rpa-token--string { color: #ce9178; }
.rpa-token--number { color: #b5cea8; }
.rpa-token--comment { color: #6a9955; }
.rpa-token--identifier { color: #9cdcfe; }
.rpa-token--operator { color: #d4d4d4; }
.rpa-editor-problems {
    position: absolute;
    left: 54px;
    right: 0;
    bottom: 0;
    z-index: 5;
    max-height: 35%;
    overflow: auto;
    border-top: 1px solid #3c3c3c;
    background: #181818;
}
.rpa-editor-problem { min-height: 28px; display: grid; grid-template-columns: 18px 1fr auto; align-items: center; gap: 6px; padding: 4px 10px; }
.rpa-editor-problem:hover { background: #2a2d2e; }
.rpa-editor-problem--error { color: #f14c4c; }
.rpa-editor-problem--warning { color: #cca700; }
.rpa-editor-problem-message { color: #cccccc; }
.rpa-editor-problem-location { color: #858585; }
.rpa-editor-error { position: absolute; left: 62px; right: 8px; bottom: 8px; z-index: 6; color: #f14c4c; background: #252526; border: 1px solid #5a1d1d; padding: 6px 8px; }

/* Resource documents: Procedure/Recovery are editors; Page Knowledge and
 * non-text assets are inspectors. Normal product UI never shows full hashes. */
.rpa-body.rpa-resource-editor-document { padding: 0; overflow: hidden; display: flex; flex-direction: column; }
.rpa-resource-editor-document > .rpa-editor-shell { flex: 1 1 auto; min-height: 0; }
.rpa-resource-editor-meta {
    position: relative;
    flex: 0 0 auto;
    min-height: 42px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px 3px 58px;
    border-bottom: 1px solid #2b2b2b;
    background: #1e1e1e;
    color: #858585;
}
.rpa-resource-editor-identity { min-width: 120px; max-width: 36%; margin-right: 4px; display: grid; gap: 1px; line-height: 1.2; }
.rpa-resource-editor-kind { color: #858585; font-size: 10px; }
.rpa-resource-editor-title { margin: 0; color: #f0f0f0; font-size: 14px; font-weight: 500; overflow-wrap: anywhere; }
.rpa-resource-chip {
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 1px 5px;
    border-radius: 2px;
    background: #252526;
    color: #cccccc;
    font-size: 11px;
}
.rpa-resource-chip-key { color: #c586c0; }
.rpa-resource-chip-value { color: #9cdcfe; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rpa-resource-revision { margin-left: auto; color: #6f6f6f; font-size: 11px; }
.rpa-resource-empty {
    position: relative;
    min-height: 100%;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 10px;
    max-width: 520px;
    margin: 0 auto;
    padding: 40px 28px;
    color: #858585;
}
.rpa-resource-empty > .rpa-symbol { width: 26px; height: 26px; color: #858585; }
.rpa-resource-empty-title { margin: 0; color: #cccccc; font-size: 16px; font-weight: 500; }
.rpa-resource-empty-copy { margin: 0; color: #858585; line-height: 1.5; }
.rpa-resource-primary-action {
    min-height: 30px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    background: #252526;
    color: #cccccc;
    font: inherit;
    cursor: pointer;
}
.rpa-resource-primary-action:hover:not(:disabled) { background: #2a2d2e; color: #ffffff; }
.rpa-resource-primary-action:disabled { opacity: .42; cursor: default; }
.rpa-resource-inspector-document { min-height: 100%; padding: 16px 18px 28px; }
.rpa-resource-inspector-heading {
    position: relative;
    display: grid;
    grid-template-columns: 22px minmax(0,1fr) repeat(2,28px);
    align-items: start;
    gap: 10px;
    padding: 4px 0 15px;
    border-bottom: 1px solid #333;
}
.rpa-resource-inspector-heading > .rpa-symbol { margin-top: 3px; color: #858585; }
.rpa-resource-inspector-identity { min-width: 0; }
.rpa-resource-inspector-kind { display: block; margin-bottom: 2px; color: #858585; font-size: 11px; }
.rpa-resource-inspector-title { margin: 0; color: #f0f0f0; font-size: 15px; font-weight: 500; overflow-wrap: anywhere; }
.rpa-resource-inspector-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0,1fr));
    gap: 1px;
    margin-top: 16px;
    border: 1px solid #333;
    background: #333;
}
.rpa-resource-inspector-item { min-width: 0; display: grid; gap: 5px; padding: 10px 12px; background: #1e1e1e; }
.rpa-resource-inspector-item--wide { grid-column: 1 / -1; }
.rpa-resource-inspector-label { color: #858585; font-size: 11px; }
.rpa-resource-inspector-value { color: #cccccc; overflow-wrap: anywhere; }
.rpa-resource-inspector-item--wide .rpa-resource-inspector-value { color: #ce9178; font-size: 11px; }
.rpa-resource-inspector-revision { margin-top: 9px; color: #666; font-size: 11px; }
.rpa-resource-rename {
    position: absolute;
    top: calc(100% + 4px);
    right: 4px;
    z-index: 8;
    width: min(280px, calc(100% - 16px));
    padding: 6px;
    border: 1px solid #454545;
    border-radius: 3px;
    background: #252526;
    box-shadow: 0 5px 16px rgba(0,0,0,.35);
}
.rpa-resource-rename-input {
    box-sizing: border-box;
    width: 100%;
    height: 28px;
    padding: 0 7px;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    outline: 0;
    background: #1e1e1e;
    color: #f0f0f0;
    font: 12px/26px var(--rpa-font-mono);
}
.rpa-resource-rename-input:focus { border-color: #007acc; }
.rpa-resource-rename-actions { display: flex; justify-content: flex-end; gap: 2px; margin-top: 4px; }
.rpa-resource-error {
    margin-top: 12px;
    padding: 7px 9px;
    border-left: 2px solid #f14c4c;
    background: #2a1f1f;
    color: #f14c4c;
    font-size: 11px;
}

/* Run document */
.rpa-run-header {
    position: sticky;
    top: -12px;
    z-index: 4;
    min-height: 40px;
    display: grid;
    grid-template-columns: minmax(0,1fr) auto auto;
    align-items: center;
    gap: 10px;
    margin: -12px -14px 10px;
    padding: 7px 10px 7px 14px;
    border-bottom: 1px solid #2b2b2b;
    background: #181818;
}
.rpa-run-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #d4d4d4; }
.rpa-run-header-meta { display: inline-flex; align-items: center; gap: 9px; min-width: 0; }
.rpa-run-revision { color: #666; font-size: 10px; white-space: nowrap; }
.rpa-run-state { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: #858585; }
.rpa-run-state > .rpa-symbol { width: 13px; height: 13px; }
.rpa-run-state--running,
.rpa-run-state--success { color: #89d185; }
.rpa-run-state--waiting { color: #cca700; }
.rpa-run-state--error { color: #f14c4c; }
.rpa-debug-toolbar { display: inline-flex; align-items: center; gap: 1px; padding: 2px; border: 1px solid #3c3c3c; border-radius: 4px; background: #252526; box-shadow: 0 3px 10px rgba(0,0,0,.28); }
.rpa-debug-toolbar .rpa-symbol-button { width: 26px; height: 26px; }
.rpa-debug-toolbar .rpa-symbol-button--active { background: #094771; color: #ffffff; }
.rpa-debug-stop { color: #f14c4c; }
.rpa-run-compare {
    display: grid;
    gap: 0;
    margin: 0 0 12px;
    border: 1px solid #333;
    border-radius: 4px;
    background: #1e1e1e;
    overflow: hidden;
}
.rpa-run-compare-heading {
    min-height: 32px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 5px 9px;
    border-bottom: 1px solid #333;
    background: #252526;
    color: #cccccc;
}
.rpa-run-compare-heading > .rpa-symbol { width: 13px; height: 13px; color: #75beff; }
.rpa-run-compare-title { font-size: 11px; font-weight: 600; }
.rpa-run-compare-column-head,
.rpa-run-compare-row,
.rpa-run-compare-program-row {
    display: grid;
    grid-template-columns: 108px minmax(0,1fr) minmax(0,1fr);
    min-width: 0;
}
.rpa-run-compare-column-head {
    min-height: 25px;
    align-items: center;
    border-bottom: 1px solid #2b2b2b;
    color: #858585;
    font-size: 10px;
}
.rpa-run-compare-column-head > span,
.rpa-run-compare-row > *,
.rpa-run-compare-program-row > * { padding: 5px 8px; min-width: 0; }
.rpa-run-compare-column-head > span + span,
.rpa-run-compare-row > * + *,
.rpa-run-compare-program-row > * + * { border-left: 1px solid #2b2b2b; }
.rpa-run-compare-row { border-bottom: 1px solid #292929; align-items: start; }
.rpa-run-compare-row--changed { background: rgba(0,122,204,.07); }
.rpa-run-compare-key { color: #858585; font-size: 10px; }
.rpa-run-compare-value { color: #cccccc; overflow-wrap: anywhere; }
.rpa-run-compare-value--code {
    margin: 0;
    white-space: pre-wrap;
    font: 11px/1.45 var(--rpa-font-mono);
}
.rpa-run-compare-program { display: grid; border-top: 1px solid #333; }
.rpa-run-compare-subtitle { padding: 7px 8px 5px; color: #9d9d9d; font-size: 10px; font-weight: 600; }
.rpa-run-compare-program-row { border-top: 1px solid #292929; color: #b9b9b9; font-size: 10px; }
.rpa-run-compare-program-row--header { color: #858585; background: #202020; }
.rpa-run-compare-path { color: #9cdcfe; overflow-wrap: anywhere; }
.rpa-run-overview {
    margin: 0 0 12px;
    border: 1px solid #333;
    border-radius: 4px;
    background: #1e1e1e;
    overflow: hidden;
}
.rpa-run-overview-summary {
    min-height: 31px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 4px 8px;
    background: #252526;
    color: #cccccc;
    cursor: pointer;
    list-style: none;
}
.rpa-run-overview-summary::-webkit-details-marker { display: none; }
.rpa-run-overview-summary > .rpa-symbol { width: 13px; height: 13px; color: #75beff; }
.rpa-run-overview-title { font-size: 11px; font-weight: 600; }
.rpa-run-overview-count { margin-left: auto; color: #858585; font-size: 10px; }
.rpa-run-overview-scroller { overflow: auto; max-height: 280px; border-top: 1px solid #333; }
.rpa-run-overview-graph { display: block; min-width: 100%; background: #181818; }
.rpa-run-overview-edge { fill: none; stroke: #4b4b4b; stroke-width: 1.25; }
.rpa-run-overview-node { cursor: pointer; outline: none; }
.rpa-run-overview-node rect { fill: #252526; stroke: #444; stroke-width: 1; }
.rpa-run-overview-node text {
    fill: #cccccc;
    font: 10px var(--rpa-font-mono);
    pointer-events: none;
}
.rpa-run-overview-node circle { fill: #858585; pointer-events: none; }
.rpa-run-overview-node--completed circle { fill: #89d185; }
.rpa-run-overview-node--failed circle { fill: #f14c4c; }
.rpa-run-overview-node--running circle { fill: #3794ff; }
.rpa-run-overview-node--skipped circle { fill: #666; }
.rpa-run-overview-node--current rect { stroke: #3794ff; stroke-width: 2; }
.rpa-run-overview-node--selected rect { fill: #14364a; }
.rpa-run-overview-node:focus rect { stroke: #75beff; stroke-width: 2; }
.rpa-run-program-glyph {
    width: 14px;
    height: 14px;
    display: inline-grid;
    place-items: center;
    color: #858585;
}
.rpa-run-program-glyph > .rpa-symbol { width: 12px; height: 12px; }
.rpa-run-program-glyph--completed { color: #89d185; }
.rpa-run-program-glyph--failed { color: #f14c4c; }
.rpa-run-program-glyph--running { color: #3794ff; }
.rpa-run-program-glyph--pending::before {
    content: '';
    width: 6px;
    height: 6px;
    border: 1px solid #6f6f6f;
    border-radius: 50%;
}
.rpa-run-program-glyph--skipped::before {
    content: '';
    width: 7px;
    height: 1px;
    background: #6f6f6f;
}
.rpa-run-current-action {
    width: max-content;
    max-width: 100%;
    min-height: 28px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 3px 7px;
    border-radius: 3px;
    background: #252526;
    color: #cccccc;
}
.rpa-run-current-action > .rpa-symbol { width: 13px; height: 13px; color: #3794ff; }
.rpa-run-current-action--failed > .rpa-symbol { color: #f14c4c; }
.rpa-run-action-verb { color: #9cdcfe; white-space: nowrap; }
.rpa-run-entity-chip { max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rpa-run-meta { margin-top: 10px; color: #858585; }
.rpa-run-meta summary { width: max-content; cursor: pointer; }
.rpa-run-meta-row { padding: 5px 0 0 14px; overflow-wrap: anywhere; }
.rpa-run-terminal-view { display: grid; gap: 14px; padding: 10px 0 2px; }
.rpa-run-terminal-message {
    display: grid;
    grid-template-columns: 18px minmax(0,1fr);
    align-items: start;
    gap: 8px;
    max-width: 720px;
    color: #cccccc;
    line-height: 1.55;
}
.rpa-run-terminal-message > .rpa-symbol { margin-top: 2px; }
.rpa-run-terminal-message--failed > .rpa-symbol { color: #f14c4c; }
.rpa-run-terminal-message--completed > .rpa-symbol { color: #89d185; }
.rpa-run-facts { display: flex; flex-wrap: wrap; gap: 6px; }
.rpa-run-fact {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 22px;
    padding: 1px 6px;
    border-radius: 2px;
    background: #252526;
    color: #b9b9b9;
    font-size: 11px;
}
.rpa-run-fact-key { color: #858585; }
.rpa-run-inline-action {
    width: max-content;
    min-height: 28px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    background: #252526;
    color: #cccccc;
    font: inherit;
    cursor: pointer;
}
.rpa-run-inline-action:hover:not(:disabled) { background: #2a2d2e; color: #ffffff; }
.rpa-run-inline-action:disabled { opacity: .42; cursor: default; }

/* Composer */
.rpa-composer-host { padding: 0; border-top: 1px solid #2b2b2b; background: #181818; }
.rpa-composer { gap: 0; background: #181818; }
.rpa-composer-input {
    display: block;
    width: 100%;
    min-height: 38px;
    max-height: 128px;
    padding: 9px 12px 5px;
    border: 0;
    outline: 0;
    resize: none;
    background: #181818;
    color: #d4d4d4;
    font: inherit;
    line-height: 20px;
}
.rpa-composer-input[hidden] { display: none; }
.rpa-composer-input::placeholder { color: #6f6f6f; }
.rpa-composer-controls { min-height: 34px; padding: 2px 6px 5px 8px; gap: 6px; }
.rpa-composer-modes { display: inline-flex; align-items: center; gap: 2px; }
.rpa-composer-mode {
    position: relative;
    min-height: 28px;
    height: 28px;
    padding: 0 10px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: #9a9a9a;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
}
.rpa-composer-mode:hover { color: #cccccc; background: #232323; }
.rpa-composer-mode--active { color: #ffffff; }
.rpa-composer-mode--active::after {
    content: '';
    position: absolute;
    left: 7px;
    right: 7px;
    bottom: 0;
    height: 1px;
    background: #007acc;
}
.rpa-composer-primary-actions { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; }
.rpa-composer-send, .rpa-composer-amend { width: 28px; height: 28px; color: #cccccc; }
.rpa-composer-attach { width: 28px; height: 28px; color: #858585; }
.rpa-composer-attach:hover { color: #cccccc; background: #232323; }
.rpa-composer-attachments { display: flex; flex-wrap: wrap; gap: 4px; max-height: 76px; margin: 6px 9px 0; overflow: auto; }
.rpa-composer-attachment {
    min-width: 0;
    max-width: 100%;
    height: 26px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 3px 2px 6px;
    border: 1px solid #333;
    border-radius: 3px;
    background: #252526;
    color: #cccccc;
}
.rpa-composer-attachment > .rpa-symbol { flex: 0 0 auto; color: #858585; }
.rpa-composer-attachment-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rpa-composer-attachment-size { flex: 0 0 auto; color: #6f6f6f; font-size: 10px; }
.rpa-composer-attachment-remove { width: 20px; height: 20px; color: #858585; }
.rpa-composer-attachment-remove:hover { color: #ffffff; background: #333; }
.rpa-composer-attachment-error { margin: 5px 9px 0; color: #f48771; font-size: 11px; line-height: 1.35; }
.rpa-composer-contexts { display: flex; flex-wrap: wrap; gap: 4px; max-height: 52px; margin: 6px 9px 0; overflow: auto; }
.rpa-composer-context { display: inline-block; max-width: 100%; padding: 2px 6px; border-radius: 3px; background: #2a2d2e; color: #9cdcfe; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rpa-composer-notice { width: 100%; min-height: 26px; padding: 3px 10px; border: 0; border-top: 1px solid #2b2b2b; background: #252526; color: #cca700; text-align: left; font: inherit; cursor: pointer; }
.rpa-composer-notice:hover { background: #2a2d2e; }

/* Chat */
.rpa-chat-header { position: sticky; top: -12px; z-index: 5; display: flex; align-items: center; gap: 6px; min-height: 34px; margin-top: -12px; padding: 12px 0 8px; border-bottom: 1px solid #2b2b2b; background: var(--rpa-surface); }
.rpa-chat-select { min-width: 0; max-width: 220px; height: 28px; padding: 2px 24px 2px 8px; border: 1px solid #3c3c3c; border-radius: 3px; background: #252526; color: #cccccc; font: inherit; font-size: 12px; }
.rpa-chat-select:focus-visible { outline: 1px solid #007acc; outline-offset: 0; }
.rpa-chat-rename-input { min-width: 0; max-width: 220px; height: 28px; padding: 2px 8px; border: 1px solid #007acc; border-radius: 3px; background: #1e1e1e; color: #cccccc; font: inherit; font-size: 12px; }
.rpa-chat-new { width: 28px; min-width: 28px; height: 28px; min-height: 28px; padding: 0; font-size: 17px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; }
.rpa-chat-header-action { min-width: 28px; height: 28px; min-height: 28px; padding: 0 6px; display: inline-flex; align-items: center; justify-content: center; }
.rpa-chat-branch-nav { display: inline-flex; align-items: center; gap: 2px; height: 28px; color: #858585; font-size: 11px; }
.rpa-chat-branch-nav .rpa-button { width: 24px; min-width: 24px; height: 24px; padding: 0; }
.rpa-chat-branch-indicator { min-width: 30px; text-align: center; font-variant-numeric: tabular-nums; }
.rpa-chat-header > .rpa-status { margin-left: auto; }
.rpa-chat-turn-control { min-width: 28px; height: 28px; min-height: 28px; padding: 0 6px; }
.rpa-chat-new-activity-row { position: sticky; bottom: 8px; display: flex; justify-content: flex-end; padding: 8px 4px 0; pointer-events: none; }
.rpa-chat-new-activity { pointer-events: auto; border-color: #3c3c3c; background: #252526; box-shadow: 0 2px 8px rgba(0,0,0,.35); }
.rpa-chat-transcript { gap: 4px; }
.rpa-chat-block { padding: 8px 0; border-bottom: 1px solid rgba(255,255,255,.045); gap: 5px; }
.rpa-chat-block-label { color: #858585; font-weight: 500; font-size: 11px; text-transform: none; }
.rpa-chat-block--user .rpa-chat-text { padding: 8px 10px; border: 1px solid #333333; border-radius: 6px; background: #252526; color: #e8e8e8; line-height: 1.55; }
.rpa-chat-block--assistant .rpa-chat-text { color: #d4d4d4; line-height: 1.58; }
.rpa-chat-block--failed {
    margin: 4px 0;
    padding: 10px 12px;
    border: 1px solid rgba(241, 76, 76, 0.32);
    border-left: 3px solid #f14c4c;
    border-radius: 4px;
    background: rgba(241, 76, 76, 0.08);
}
.rpa-chat-block--failed .rpa-chat-text { color: #f2dede; }
.rpa-chat-failure-reason {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
    margin-top: 4px;
    padding: 6px 8px;
    border: 1px solid rgba(241, 76, 76, 0.28);
    border-radius: 4px;
    background: rgba(241, 76, 76, 0.12);
    color: #f6d5d5;
    font-size: 12px;
    line-height: 1.45;
}
.rpa-chat-failure-reason:first-child { margin-top: 0; }
.rpa-chat-failure-reason > .rpa-symbol {
    flex: 0 0 auto;
    align-self: center;
    color: #f48771;
}
.rpa-chat-failure-reason-label {
    flex: 0 0 auto;
    color: #ff9e9e;
    font-weight: 600;
}
.rpa-chat-failure-reason-text {
    min-width: 0;
    overflow-wrap: anywhere;
    color: #f6d5d5;
}
.rpa-chat-failure-reason-code {
    padding: 1px 5px;
    border: 1px solid rgba(241, 76, 76, 0.34);
    border-radius: 3px;
    background: rgba(24, 24, 24, 0.55);
    color: #ffb4a6;
    font-family: var(--rpa-font-mono);
    font-size: 11px;
}
.rpa-chat-recovery-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; }
.rpa-chat-recovery-action { margin-top: 0; }
.rpa-chat-attachments { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
.rpa-chat-attachment { min-width: 0; display: inline-flex; align-items: center; gap: 5px; padding: 3px 6px; border: 1px solid #333; border-radius: 3px; background: #252526; color: #cccccc; }
.rpa-chat-attachment > .rpa-symbol { flex: 0 0 auto; color: #858585; }
.rpa-chat-attachment-name { min-width: 0; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rpa-chat-attachment-size { color: #6f6f6f; font-size: 10px; }
.rpa-chat-text { color: #cccccc; line-height: 1.55; }
.rpa-chat-text--markdown {
    white-space: normal;
    overflow-wrap: anywhere;
}
.rpa-chat-text--markdown > :first-child { margin-top: 0; }
.rpa-chat-text--markdown > :last-child { margin-bottom: 0; }
.rpa-md-h {
    margin: 10px 0 4px;
    color: #e8e8e8;
    font-weight: 600;
    line-height: 1.35;
}
.rpa-md-h--1 { font-size: 15px; }
.rpa-md-h--2 { font-size: 14px; }
.rpa-md-h--3 { font-size: 13px; }
.rpa-md-h--4 { font-size: 12.5px; color: #dcdcdc; }
.rpa-md-p { margin: 0 0 6px; }
.rpa-md-code {
    padding: 1px 4px;
    border-radius: 3px;
    border: 1px solid #353535;
    background: #252526;
    color: #ce9178;
    font-family: var(--rpa-font-mono);
    font-size: 11.5px;
}
.rpa-md-pre {
    margin: 6px 0;
    padding: 8px 10px;
    overflow-x: auto;
    border: 1px solid #333333;
    border-radius: 4px;
    background: #181818;
    color: #d4d4d4;
    font-family: var(--rpa-font-mono);
    font-size: 11.5px;
    line-height: 1.48;
}
.rpa-md-pre > code {
    display: block;
    font-family: inherit;
    white-space: pre;
}
.rpa-md-list {
    margin: 4px 0 6px;
    padding-left: 18px;
}
.rpa-md-list > li { margin: 2px 0; }
.rpa-md-table-wrap {
    margin: 6px 0;
    max-width: 100%;
    overflow-x: auto;
}
.rpa-md-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
    overflow-x: auto;
}
.rpa-md-table th,
.rpa-md-table td {
    padding: 4px 8px;
    border: 1px solid #333333;
    text-align: left;
    vertical-align: top;
}
.rpa-md-table th {
    background: #252526;
    color: #e2e2e2;
    font-weight: 600;
}
.rpa-md-table td {
    background: #1e1e1e;
    color: #d4d4d4;
}
.rpa-chat-tool {
    margin: 1px 0;
    border: 0;
    color: #9d9d9d;
}
.rpa-chat-tool-summary {
    min-height: 28px;
    display: grid;
    grid-template-columns: 16px auto minmax(0,1fr) 18px;
    align-items: center;
    gap: 6px;
    padding: 3px 5px;
    border-radius: 3px;
    cursor: pointer;
    list-style: none;
    user-select: none;
}
.rpa-chat-tool-summary::-webkit-details-marker { display: none; }
.rpa-chat-tool-summary:hover { background: #2a2d2e; }
.rpa-chat-tool[open] > .rpa-chat-tool-summary > .rpa-symbol:first-child { transform: rotate(90deg); }
.rpa-chat-tool-kind { color: #4ec9b0; white-space: nowrap; }
.rpa-chat-tool-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #c8c8c8; }
.rpa-chat-tool--failed .rpa-chat-tool-kind { color: #f14c4c; }
.rpa-chat-tool-detail { margin: 1px 0 6px 21px; padding: 5px 8px 6px; border-left: 1px solid #3c3c3c; color: #9d9d9d; }
.rpa-chat-tool-field { display: grid; grid-template-columns: 64px minmax(0,1fr); gap: 8px; min-height: 20px; align-items: baseline; }
.rpa-chat-tool-field-key { color: #858585; }
.rpa-chat-tool-field-value { color: #c8c8c8; overflow-wrap: anywhere; }
.rpa-chat-tool-spinner { width: 10px; height: 10px; border: 1px solid #858585; border-top-color: #4fc1ff; border-radius: 50%; animation: rpa-tool-spin .8s linear infinite; }
@keyframes rpa-tool-spin { to { transform: rotate(360deg); } }
.rpa-chat-thinking {
    margin: 2px 0;
    color: #9d9d9d;
}
.rpa-chat-thinking-summary {
    min-height: 26px;
    display: grid;
    grid-template-columns: 16px minmax(0,1fr) 18px;
    align-items: center;
    gap: 6px;
    padding: 0 4px;
    border-radius: 3px;
    cursor: pointer;
    list-style: none;
    user-select: none;
}
.rpa-chat-thinking-summary::-webkit-details-marker { display: none; }
.rpa-chat-thinking-summary:hover { background: #2a2d2e; }
.rpa-chat-thinking[open] > .rpa-chat-thinking-summary > .rpa-symbol:first-child { transform: rotate(90deg); }
.rpa-chat-thinking-title { color: #858585; font-style: italic; }
.rpa-chat-thinking--streaming .rpa-chat-thinking-title { color: #c8c8c8; }
.rpa-chat-thinking-text {
    margin: 1px 0 6px 21px;
    padding: 5px 8px 6px;
    border-left: 1px solid #3c3c3c;
    color: #9d9d9d;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
.rpa-chat-tool--typed > .rpa-chat-tool-summary {
    grid-template-columns: 16px 16px minmax(0,1fr) 18px;
}
.rpa-chat-tool-family {
    min-height: 20px;
    color: #858585;
    font-size: 11px;
}
.rpa-chat-tool-output {
    min-height: 24px;
    margin: 0 0 3px 21px;
    display: flex;
    align-items: center;
    gap: 6px;
    color: #9d9d9d;
}
.rpa-chat-tool-output--streaming { color: #c8c8c8; }
.rpa-chat-tool-output--failed { color: #f14c4c; }
.rpa-chat-tool-output-text { overflow-wrap: anywhere; }
.rpa-chat-block--action,
.rpa-chat-block--interaction,
.rpa-chat-block--artifact,
.rpa-chat-block--notice { padding: 5px 0; color: #9d9d9d; }
.rpa-details { border-left: 1px solid #3c3c3c; padding-left: 9px; }
.rpa-details summary { min-height: 24px; display: flex; align-items: center; color: #b9b9b9; cursor: pointer; }
.rpa-details summary:hover { color: #ffffff; }

/* Global Quick Open surface: fixed to browser viewport, not sidebar width. */
.rpa-global-overlay-host { pointer-events: none; }
.rpa-global-overlay-backdrop {
    position: fixed;
    inset: 0;
    z-index: 2147483646;
    pointer-events: auto;
    background: rgba(0,0,0,.18);
}
.rpa-global-overlay-layer { position: fixed; inset: 0; pointer-events: none; }
.rpa-palette {
    position: fixed;
    top: 11vh;
    left: 50vw;
    z-index: 2147483647;
    width: min(760px, calc(100vw - 72px));
    max-height: min(72vh, 680px);
    transform: translateX(-50%);
    gap: 0;
    padding: 8px;
    border: 1px solid #454545;
    border-radius: 6px;
    background: #252526;
    box-shadow: 0 18px 60px rgba(0,0,0,.55);
    pointer-events: auto;
}
.rpa-palette-filter {
    appearance: none;
    width: 100%;
    height: 38px;
    padding: 0 11px;
    border: 1px solid #007fd4;
    border-radius: 2px;
    outline: none;
    background: #3c3c3c;
    color: #f0f0f0;
    font: inherit;
    caret-color: #ffffff;
}
.rpa-palette-filter::placeholder { color: #858585; }
.rpa-palette-notice {
    min-height: 28px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 5px 8px 2px;
    color: #cca700;
    font-size: 11px;
}
.rpa-palette-notice[hidden] { display: none; }
.rpa-palette-notice > .rpa-symbol { width: 13px; height: 13px; }
.rpa-palette-list {
    gap: 0;
    max-height: 60vh;
    margin-top: 6px;
    overflow: auto;
    scrollbar-width: thin;
    scrollbar-color: rgba(121,121,121,.42) transparent;
}
.rpa-palette-heading { margin: 8px 7px 3px; color: #858585; font-weight: 500; }
.rpa-palette-item {
    min-height: 32px;
    display: grid;
    grid-template-columns: 18px minmax(0,1fr) auto;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    border: 0;
    border-radius: 2px;
    background: transparent;
    color: #cccccc;
    text-align: left;
}
.rpa-palette-item:hover,
.rpa-palette-item:focus-visible,
.rpa-palette-item--selected { background: #04395e; outline: none; }
.rpa-palette-item:disabled { opacity: .42; cursor: default; }
.rpa-palette-item-title { font-weight: 400; }
.rpa-palette-item-meta { color: #858585; }
.rpa-palette-empty { padding: 18px 10px; color: #858585; }
.rpa-palette-hint {
    padding: 6px 8px 2px;
    border-top: 1px solid #333;
    color: #858585;
    font-size: 11px;
}

/* Settings/menu temporary surface */
.rpa-menu {
    position: fixed;
    top: 8vh;
    left: 50vw;
    right: auto;
    z-index: 2147483647;
    width: min(920px, calc(100vw - 80px));
    min-width: min(560px, calc(100vw - 40px));
    min-height: 420px;
    max-height: 82vh;
    overflow: auto;
    transform: translateX(-50%);
    gap: 8px;
    padding: 0 0 18px;
    border: 1px solid #454545;
    border-radius: 6px;
    background: #1e1e1e;
    box-shadow: 0 12px 36px rgba(0,0,0,.48);
    color-scheme: dark;
    scrollbar-color: rgba(121,121,121,.42) #1e1e1e;
    scrollbar-width: thin;
}
.rpa-settings-sticky-top {
    position: sticky;
    top: 0;
    z-index: 3;
    background: #181818;
    border-bottom: 1px solid #333;
    padding-bottom: 10px;
}
.rpa-settings-heading {
    min-height: 44px;
    display: grid;
    grid-template-columns: 18px 1fr 28px;
    align-items: center;
    gap: 8px;
    padding: 7px 10px 7px 14px;
    background: #181818;
}
.rpa-settings-title { font-size: 14px; font-weight: 600; color: #f0f0f0; }
.rpa-settings-search {
    width: calc(100% - 36px);
    height: 32px;
    margin: 2px 18px 0;
    padding: 0 10px;
    border: 1px solid #3c3c3c;
    border-radius: 3px;
    outline: none;
    background: #1e1e1e;
    color: #e0e0e0;
    font-family: var(--rpa-font-sans);
    font-size: 12.5px;
    line-height: 30px;
}
.rpa-settings-search:focus { border-color: #007acc; }
.rpa-settings-search::placeholder { color: #8e8e8e; }
.rpa-settings-section { display: grid; gap: 13px; padding: 16px 18px 2px; }
.rpa-settings-section[hidden] { display: none; }
.rpa-settings-section-title { margin: 0 0 8px; color: #e0e0e0; font-size: 13px; font-weight: 600; }
.rpa-settings-onboarding-banner {
    margin: 0 0 10px;
    padding: 9px 12px;
    border: 1px solid rgba(0, 122, 204, 0.35);
    border-left: 3px solid #007acc;
    border-radius: 3px;
    background: rgba(0, 122, 204, 0.1);
    color: #d8ecff;
    font-size: 12px;
    line-height: 1.5;
}
.rpa-settings-onboarding-banner[hidden] { display: none; }
.rpa-settings-readonly-summary {
    margin: 0 0 8px;
    padding: 6px 10px;
    border: 1px solid #333;
    border-radius: 3px;
    background: #252526;
    color: #d4d4d4;
    font-family: var(--rpa-font-mono);
    font-size: 12px;
}
.rpa-settings-readonly-summary[hidden] { display: none; }
.rpa-settings-empty { padding: 28px 18px; color: #858585; font-size: 12px; }
.rpa-settings-empty[hidden] { display: none; }
.rpa-settings-field { display: grid; grid-template-columns: 150px minmax(0,1fr); align-items: center; gap: 14px; min-height: 36px; }
.rpa-settings-preset-row { display: grid; grid-template-columns: 150px minmax(0,1fr); align-items: center; gap: 14px; min-height: 36px; margin-bottom: 6px; }
.rpa-settings-hint { margin: 0 0 8px; color: #9a9a9a; font-size: 12px; line-height: 1.5; }
.rpa-settings-label { color: #c4c4c4; font-size: 12.5px; }
.rpa-settings-input {
    width: 100%;
    height: 32px;
    padding: 0 9px;
    border: 1px solid #3c3c3c;
    border-radius: 3px;
    outline: 0;
    background: #1e1e1e;
    color: #f0f0f0;
    font: inherit;
    font-size: 12.5px;
}
.rpa-settings-input--mono { font-family: var(--rpa-font-mono); font-size: 12px; }
.rpa-settings-input::placeholder { color: #8e8e8e; }
.rpa-settings-input:focus { border-color: #007fd4; }
.rpa-settings-password-wrap {
    position: relative;
    display: flex;
    align-items: center;
    min-width: 0;
}
.rpa-settings-password-wrap > .rpa-settings-input {
    padding-right: 34px;
}
.rpa-settings-password-toggle {
    position: absolute;
    right: 2px;
    width: 28px;
    height: 28px;
    color: #9d9d9d;
}
.rpa-settings-password-toggle:hover { color: #ffffff; background: #2a2d2e; }
.rpa-settings-locale-select { width: 164px; }
.rpa-settings-advanced { margin-top: 6px; padding-left: 164px; }
.rpa-settings-advanced > summary {
    cursor: pointer;
    color: #9a9a9a;
    font-size: 12px;
    line-height: 24px;
    user-select: none;
}
.rpa-settings-advanced > summary:hover { color: #cccccc; }
.rpa-settings-advanced-body { display: grid; gap: 8px; padding-top: 6px; }
.rpa-settings-advanced-body .rpa-settings-field { grid-template-columns: 110px minmax(0,1fr); }
.rpa-settings-inline-state { min-height: 32px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-left: 164px; margin-top: 8px; }
.rpa-settings-credential-state { flex: 1 1 180px; color: #9a9a9a; font-size: 12px; }
.rpa-settings-actions { display: inline-flex; align-items: center; gap: 6px; }
.rpa-settings-btn {
    height: 30px;
    padding: 0 12px;
    border: 1px solid #3c3c3c;
    border-radius: 3px;
    background: #2b2b2b;
    color: #e0e0e0;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
}
.rpa-settings-btn:hover:not(:disabled) { border-color: #555555; background: #343434; }
.rpa-settings-btn--primary { border-color: #0e639c; background: #0e639c; color: #ffffff; }
.rpa-settings-btn--primary:hover:not(:disabled) { border-color: #1177bb; background: #1177bb; }
.rpa-settings-btn:disabled { opacity: 0.45; cursor: default; }
.rpa-settings-apply { color: #89d185; }
.rpa-settings-notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 8px 0 0 164px;
    padding: 7px 10px;
    border-left: 2px solid #89d185;
    border-radius: 2px;
    color: #89d185;
    background: #1c2b1e;
    font-size: 12px;
}
.rpa-settings-notice[hidden] { display: none; }
.rpa-settings-notice-action {
    height: 24px;
    padding: 0 9px;
    border: 1px solid rgba(137, 209, 133, 0.45);
    border-radius: 2px;
    background: rgba(137, 209, 133, 0.12);
    color: #c8f0c5;
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
}
.rpa-settings-notice-action:hover { background: rgba(137, 209, 133, 0.22); color: #ffffff; }
.rpa-settings-error { margin: 8px 0 0 164px; padding: 7px 10px; border-left: 2px solid #f14c4c; border-radius: 2px; color: #f4a8a8; background: #2a1f1f; font-size: 12px; }
.rpa-settings-error[hidden] { display: none; }
.rpa-chat-setup-card { display: grid; gap: 10px; justify-items: start; max-width: 360px; padding: 14px 16px; border: 1px solid #303030; border-radius: 4px; background: #1f1f1f; }
.rpa-chat-setup-title { margin: 0; color: #e8e8e8; font-size: 13px; font-weight: 600; }
.rpa-chat-setup-copy { margin: 0; color: #9a9a9a; font-size: 12px; line-height: 1.5; }
.rpa-settings-toggle-row { min-height: 42px; display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; gap: 18px; }
.rpa-settings-toggle-copy { display: grid; gap: 3px; }
.rpa-settings-description { color: #8c8c8c; font-size: 11.5px; }
.rpa-settings-keybinding-row {
    min-height: 38px;
    display: grid;
    grid-template-columns: minmax(0,1fr) 164px 28px;
    align-items: center;
    gap: 8px;
}
.rpa-settings-keybinding {
    height: 28px;
    min-width: 0;
    padding: 0 8px;
    border: 1px solid #3c3c3c;
    border-radius: 3px;
    background: #252526;
    color: #cccccc;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 11.5px/26px var(--rpa-font-mono);
    cursor: pointer;
}
.rpa-settings-keybinding:hover,
.rpa-settings-keybinding:focus-visible { border-color: #007acc; outline: none; }
.rpa-settings-keybinding--capture { border-color: #007acc; background: #14364a; color: #ffffff; }
.rpa-settings-keybinding-reset { width: 24px; height: 24px; color: #9d9d9d; }
.rpa-settings-toggle {
    position: relative;
    width: 34px;
    height: 18px;
    padding: 0;
    border: 1px solid #555;
    border-radius: 9px;
    background: #3c3c3c;
    cursor: pointer;
}
.rpa-settings-toggle-thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: #cccccc;
}
.rpa-settings-toggle--on { border-color: #007acc; background: #0e639c; }
.rpa-settings-toggle--on .rpa-settings-toggle-thumb { left: 18px; background: #ffffff; }
.rpa-menu > .rpa-btn { width: calc(100% - 36px); margin: 0 18px; text-align: left; border: 0; background: #252526; }
.rpa-menu > .rpa-btn:hover { background: #2a2d2e; }

/* Unsaved-resource close confirmation. This is a modal decision surface,
 * not another sidebar card: it uses the browser viewport and keeps the
 * underlying editor context visible but inactive. */
.rpa-unsaved-dialog {
    position: fixed;
    top: 22vh;
    left: 50vw;
    z-index: 2147483647;
    width: min(520px, calc(100vw - 56px));
    transform: translateX(-50%);
    padding: 16px;
    border: 1px solid #454545;
    border-radius: 5px;
    background: #252526;
    color: #cccccc;
    box-shadow: 0 18px 60px rgba(0,0,0,.56);
    pointer-events: auto;
}
.rpa-unsaved-heading {
    display: grid;
    grid-template-columns: 18px minmax(0,1fr);
    align-items: start;
    gap: 10px;
}
.rpa-unsaved-heading > .rpa-symbol { width: 16px; height: 16px; margin-top: 2px; color: #c586c0; }
.rpa-unsaved-copy { display: grid; gap: 5px; min-width: 0; }
.rpa-unsaved-title { color: #f0f0f0; font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
.rpa-unsaved-description { color: #969696; font-size: 11px; line-height: 1.5; }
.rpa-unsaved-error {
    margin: 12px 0 0 28px;
    padding: 7px 9px;
    border-left: 2px solid #f14c4c;
    background: #2a1f1f;
    color: #f14c4c;
    font-size: 11px;
}
.rpa-unsaved-actions {
    display: flex;
    justify-content: flex-end;
    gap: 7px;
    margin-top: 18px;
}
.rpa-unsaved-actions .rpa-btn {
    min-width: 76px;
    min-height: 28px;
    padding: 4px 12px;
    border-radius: 2px;
}
.rpa-unsaved-actions .rpa-btn-primary { border-color: #0e639c; background: #0e639c; color: #ffffff; }
.rpa-unsaved-actions .rpa-btn-primary:hover,
.rpa-unsaved-actions .rpa-btn-primary:focus-visible { border-color: #1177bb; background: #1177bb; }
.rpa-unsaved-actions .rpa-btn-ghost { border-color: #3c3c3c; background: #333333; color: #cccccc; }
.rpa-unsaved-actions .rpa-btn-ghost:hover,
.rpa-unsaved-actions .rpa-btn-ghost:focus-visible { background: #3c3c3c; color: #ffffff; }

@media (prefers-reduced-motion: reduce) {
    .rpa-root *, .rpa-root *::before, .rpa-root *::after { scroll-behavior: auto !important; transition: none !important; }
}
`;

export const productStyles = `${baseProductStyles}${workbenchSemanticStyles}${ideWorkbenchStyles}`;
