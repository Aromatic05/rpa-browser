export {
    adoptA11yNode,
} from '../runtime/trace/a11y/adopt';
export {
    getDomTree,
} from '../runtime/trace/dom/getDomTree';
export type {
    DomTreeNode,
} from '../runtime/trace/dom/getDomTree';
export {
    highlightElementFourCorners,
} from '../runtime/trace/highlight/four_corner';
export {
    ConsoleSink,
    FileSink,
    MemorySink,
    createLoggingHooks,
    createNoopHooks,
    createTraceTools,
} from '../runtime/trace/index';
export {
    redactTraceEvent,
} from '../runtime/trace/redact';
export type {
    ToolsBuildContext,
} from '../runtime/trace/tools/context';
export {
    createPageTools,
} from '../runtime/trace/tools/page';
export {
    traceCall,
} from '../runtime/trace/trace_call';
export type {
    ToolError,
    TraceCache,
    TraceContext,
    TraceEvent,
    TraceHooks,
} from '../runtime/trace/types';
