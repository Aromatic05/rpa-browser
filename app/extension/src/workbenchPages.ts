/**
 * Host-side wiring: collects every Workbench page implementation into the
 * `WorkbenchPageFactories` surface the shell consumes. Used by the content
 * mount and the New Tab entry; the shell itself never imports pages.
 */
import type { WorkbenchPageFactories } from "@rpa/workbench-shell/context";
import { renderAnnotateOverlay, renderTeachOverlay } from '@rpa/workbench-pages/authoring';
import { createChatDocumentView } from '@rpa/workbench-pages/chat';
import { createResourceDocumentView } from '@rpa/workbench-pages/resource';
import { createRunDocumentView, createServiceRunDocumentView } from '@rpa/workbench-pages/run';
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
