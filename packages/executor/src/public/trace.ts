export {
    adoptA11yNode,
} from '../runner/trace/a11y/adopt';
export {
    getDomTree,
} from '../runner/trace/dom/getDomTree';
export type {
    DomTreeNode,
} from '../runner/trace/dom/getDomTree';
export {
    highlightElementFourCorners,
} from '../runner/trace/highlight/four_corner';
export {
    ConsoleSink,
    FileSink,
    MemorySink,
    createLoggingHooks,
    createNoopHooks,
    createTraceTools,
} from '../runner/trace/index';
export {
    redactTraceEvent,
} from '../runner/trace/redact';
export type {
    ToolsBuildContext,
} from '../runner/trace/tools/context';
export {
    createPageTools,
} from '../runner/trace/tools/page';
export {
    traceCall,
} from '../runner/trace/trace_call';
export type {
    ToolError,
    TraceCache,
    TraceContext,
    TraceEvent,
    TraceHooks,
} from '../runner/trace/types';
