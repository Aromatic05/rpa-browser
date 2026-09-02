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
.rpa-tab:focus-visible {
    outline: 2px solid var(--rpa-focus-ring);
    outline-offset: -2px;
}
.rpa-tab-label {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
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
.rpa-composer-send {
    margin-left: auto;
    min-width: 40px;
}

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
    grid-template-columns: 16px minmax(0, 1fr) auto;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 3px 6px 3px calc(6px + (var(--rpa-run-depth) * 14px));
    border-radius: 6px;
}
.rpa-run-program-node--current {
    background: var(--rpa-surface-raised);
    box-shadow: inset 2px 0 0 var(--rpa-focus-ring);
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
    color: var(--rpa-text-muted);
    font-size: 11px;
    white-space: nowrap;
}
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
    font-family: 'JetBrainsMono Nerd Font Mono', 'CaskaydiaCove Nerd Font Mono', 'FiraCode Nerd Font Mono', 'JetBrains Mono', 'Cascadia Mono', ui-monospace, monospace;
    font-size: 12.5px;
    line-height: 1.48;
    color: var(--rpa-text);
    background: var(--rpa-surface);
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
.rpa-body[data-rpa-product-document='developer'] { padding: 12px 14px 18px; }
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
.rpa-symbol-button:disabled,
.rpa-editor-action:disabled { opacity: .35; cursor: default; }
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

/* Collapsed launcher is a tool glyph, not a pill. */
.rpa-launcher {
    right: 12px;
    width: 36px;
    min-width: 36px;
    height: 36px;
    padding: 0;
    border: 1px solid #3c3c3c;
    border-radius: 4px;
    background: #252526;
    color: #cccccc;
    box-shadow: 0 4px 16px rgba(0,0,0,.35);
}
.rpa-launcher:hover { background: #2a2d2e; color: white; }

/* Editor */
.rpa-editor-document { height: 100%; overflow: hidden; }
.rpa-editor-shell { position: relative; height: 100%; min-height: 260px; background: #1e1e1e; overflow: hidden; }
.rpa-editor-codelens {
    position: absolute;
    top: 7px;
    right: 8px;
    z-index: 4;
    display: flex;
    gap: 2px;
    opacity: .72;
}
.rpa-editor-codelens:hover { opacity: 1; }
.rpa-editor-plane { display: grid; grid-template-columns: 54px minmax(0,1fr); height: 100%; }
.rpa-editor-gutter {
    overflow: hidden;
    padding-top: 8px;
    background: #1e1e1e;
    color: #858585;
    user-select: none;
}
.rpa-editor-gutter-line { height: 20px; display: grid; grid-template-columns: 18px 1fr; align-items: center; }
.rpa-editor-breakpoint-slot { width: 10px; height: 10px; justify-self: center; border-radius: 50%; }
.rpa-editor-gutter-line:hover .rpa-editor-breakpoint-slot { box-shadow: inset 0 0 0 1px rgba(241,76,76,.35); }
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
    font: 13px/20px 'JetBrainsMono Nerd Font Mono', 'CaskaydiaCove Nerd Font Mono', 'JetBrains Mono', 'Cascadia Mono', monospace;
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
.rpa-editor-code-line { display: block; height: 20px; }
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
    flex: 0 0 auto;
    min-height: 30px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px 3px 58px;
    border-bottom: 1px solid #2b2b2b;
    background: #1e1e1e;
    color: #858585;
}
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
    display: grid;
    grid-template-columns: 22px minmax(0,1fr) 28px;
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
.rpa-debug-stop { color: #f14c4c; }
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
.rpa-composer-input::placeholder { color: #6f6f6f; }
.rpa-composer-controls { min-height: 34px; padding: 2px 6px 5px 8px; gap: 6px; }
.rpa-composer-modes { display: inline-flex; align-items: center; gap: 2px; }
.rpa-composer-mode {
    position: relative;
    height: 26px;
    padding: 0 8px;
    border: 0;
    background: transparent;
    color: #858585;
    font: inherit;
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
.rpa-composer-send { margin-left: auto; width: 28px; height: 28px; color: #cccccc; }
.rpa-composer-context { width: max-content; max-width: calc(100% - 18px); margin: 6px 9px 0; padding: 2px 6px; border-radius: 3px; background: #2a2d2e; color: #9cdcfe; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rpa-composer-notice { width: 100%; min-height: 26px; padding: 3px 10px; border: 0; border-top: 1px solid #2b2b2b; background: #252526; color: #cca700; text-align: left; font: inherit; cursor: pointer; }
.rpa-composer-notice:hover { background: #2a2d2e; }

/* Chat */
.rpa-chat-transcript { gap: 0; }
.rpa-chat-block { padding: 8px 0; border-bottom: 1px solid rgba(255,255,255,.045); gap: 4px; }
.rpa-chat-block-label { color: #858585; font-weight: 500; font-size: 11px; text-transform: none; }
.rpa-chat-block--user .rpa-chat-text { padding: 0; border: 0; border-radius: 0; background: transparent; color: #dcdcaa; }
.rpa-chat-text { color: #cccccc; line-height: 1.55; }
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
}
.rpa-settings-heading {
    position: sticky;
    top: 0;
    z-index: 2;
    min-height: 44px;
    display: grid;
    grid-template-columns: 18px 1fr 28px;
    align-items: center;
    gap: 8px;
    padding: 7px 10px 7px 14px;
    border-bottom: 1px solid #333;
    background: #181818;
}
.rpa-settings-title { font-size: 13px; color: #f0f0f0; }
.rpa-settings-section { display: grid; gap: 13px; padding: 16px 18px 2px; }
.rpa-settings-section-title { margin: 0 0 10px; color: #cccccc; font-size: 12px; font-weight: 600; }
.rpa-settings-field { display: grid; grid-template-columns: 150px minmax(0,1fr); align-items: center; gap: 14px; min-height: 34px; }
.rpa-settings-label { color: #b9b9b9; }
.rpa-settings-input {
    width: 100%;
    height: 30px;
    padding: 0 8px;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    outline: 0;
    background: #3c3c3c;
    color: #f0f0f0;
    font: inherit;
}
.rpa-settings-input:focus { border-color: #007fd4; }
.rpa-settings-inline-state { min-height: 30px; display: flex; align-items: center; gap: 10px; padding-left: 164px; }
.rpa-settings-credential-state { flex: 1 1 auto; color: #858585; font-size: 11px; }
.rpa-settings-apply { color: #89d185; }
.rpa-settings-error { margin-left: 164px; padding: 6px 8px; border-left: 2px solid #f14c4c; color: #f14c4c; background: #2a1f1f; }
.rpa-settings-toggle-row { min-height: 42px; display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; gap: 18px; }
.rpa-settings-toggle-copy { display: grid; gap: 3px; }
.rpa-settings-description { color: #858585; font-size: 11px; }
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
