/**
 * Host-side wiring: collects every Workbench page implementation into the
 * `WorkbenchPageFactories` surface the shell consumes. Used by the content
 * mount and the New Tab entry; the shell itself never imports pages.
 */
import type { WorkbenchPageFactories } from "@rpa/workbench-shell/context";
import { renderAnnotateOverlay, renderTeachOverlay } from './pages/authoring.js';
import { createChatDocumentView } from './pages/chat.js';
import { createResourceDocumentView } from './pages/resource.js';
import { createRunDocumentView, createServiceRunDocumentView } from './pages/run.js';
import { createScriptDocumentView } from '@rpa/workbench-script/script';

export const workbenchPages: WorkbenchPageFactories = {
    createScriptDocumentView,
    createChatDocumentView,
    createResourceDocumentView,
    createRunDocumentView,
    createServiceRunDocumentView,
    renderTeachOverlay,
    renderAnnotateOverlay,
};
