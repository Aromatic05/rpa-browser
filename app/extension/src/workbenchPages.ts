/**
 * Host-side wiring: collects every Workbench page implementation into the
 * `WorkbenchPageFactories` surface the shell consumes. Used by the content
 * mount and the New Tab entry; the shell itself never imports pages.
 */
import type { WorkbenchPageFactories } from "@rpa/ex-workbench/shell";
import { renderAnnotateOverlay, renderTeachOverlay } from '@rpa/ex-workbench/pages';
import { createChatDocumentView } from '@rpa/ex-workbench/pages';
import { createResourceDocumentView } from '@rpa/ex-workbench/pages';
import { createRunDocumentView, createServiceRunDocumentView } from '@rpa/ex-workbench/pages';
import { createScriptDocumentView } from '@rpa/ex-workbench/editor';

export const workbenchPages: WorkbenchPageFactories = {
    createScriptDocumentView,
    createChatDocumentView,
    createResourceDocumentView,
    createRunDocumentView,
    createServiceRunDocumentView,
    renderTeachOverlay,
    renderAnnotateOverlay,
};
