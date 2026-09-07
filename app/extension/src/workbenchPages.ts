/**
 * Host-side wiring: collects every Workbench page implementation into the
 * `WorkbenchPageFactories` surface the shell consumes. Used by the content
 * mount and the New Tab entry; the shell itself never imports pages.
 */
import type { WorkbenchPageFactories } from "@rpa/workbench/shell";
import { renderAnnotateOverlay, renderTeachOverlay } from '@rpa/workbench/pages';
import { createChatDocumentView } from '@rpa/workbench/pages';
import { createResourceDocumentView } from '@rpa/workbench/pages';
import { createRunDocumentView, createServiceRunDocumentView } from '@rpa/workbench/pages';
import { createScriptDocumentView } from '@rpa/workbench/editor';

export const workbenchPages: WorkbenchPageFactories = {
    createScriptDocumentView,
    createChatDocumentView,
    createResourceDocumentView,
    createRunDocumentView,
    createServiceRunDocumentView,
    renderTeachOverlay,
    renderAnnotateOverlay,
};
