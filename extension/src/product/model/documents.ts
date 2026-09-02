/**
 * Workbench document model (AgentProductUI §3): the pure, renderer-agnostic
 * document-tab state machine. The shell holds exactly one
 * `WorkbenchDocumentsState`; all transitions go through these functions so tab
 * semantics (pinned core documents, MRU activation, close rules) stay
 * testable and identical everywhere.
 *
 * - Script and Chat are the pinned core documents and always exist (W7).
 * - Run and Resource documents are opened on demand and are closable.
 * - Closing a tab never stops a Run; it only closes the view (spec §3.2).
 * - Closing a dirty Script document is refused; the user must save or
 *   explicitly discard first (spec §3.2).
 */
import type { TaskLifecycleStatus } from './contracts.js';
import type { WorkbenchRunStatus } from './workbenchDocuments.js';

export type ResourceKind = 'procedure' | 'recovery' | 'page_knowledge' | 'demonstration' | 'automation';

export type WorkbenchDocument =
    | { kind: 'script'; id: 'script'; pinned: true; dirty: boolean; automationName?: string }
    | { kind: 'chat'; id: 'chat'; pinned: true }
    | {
          kind: 'run';
          id: string;
          pinned: boolean;
          title: string;
          status: TaskLifecycleStatus | WorkbenchRunStatus;
          /**
           * Live runs follow the legacy active-task projection; history runs
           * are read-only projections; service runs are bound to a real
           * backend AutomationRun via `runId`.
           */
          source: 'live' | 'history' | 'service';
          /** Bound backend run id for service-backed runs. */
          runId?: string;
      }
    | {
          kind: 'resource';
          id: string;
          pinned: boolean;
          resourceKind: ResourceKind;
          name: string;
          title: string;
          dirty?: boolean;
      };

export type WorkbenchDocumentState = WorkbenchDocument;

export type WorkbenchDocumentsState = {
    /** Tab order, left to right. */
    documents: WorkbenchDocument[];
    activeId: string;
    /** Most-recently-used activation order (last = most recent), for close fallback. */
    mru: string[];
};

export const SCRIPT_DOCUMENT_ID = 'script';
export const CHAT_DOCUMENT_ID = 'chat';

export const runDocumentId = (taskId: string): string => `run:${taskId}`;

export const resourceDocumentId = (kind: ResourceKind, name: string): string => `resource:${kind}:${name}`;

export const createDocumentsState = (): WorkbenchDocumentsState => ({
    documents: [
        { kind: 'script', id: SCRIPT_DOCUMENT_ID, pinned: true, dirty: false },
        { kind: 'chat', id: CHAT_DOCUMENT_ID, pinned: true },
    ],
    activeId: CHAT_DOCUMENT_ID,
    mru: [SCRIPT_DOCUMENT_ID, CHAT_DOCUMENT_ID],
});

export const findDocument = (state: WorkbenchDocumentsState, id: string): WorkbenchDocument | undefined =>
    state.documents.find((document) => document.id === id);

const touchMru = (mru: string[], id: string): string[] => [...mru.filter((entry) => entry !== id), id];

export const activateDocument = (state: WorkbenchDocumentsState, id: string): WorkbenchDocumentsState => {
    if (!findDocument(state, id) || state.activeId === id) {
        return state;
    }
    return { ...state, activeId: id, mru: touchMru(state.mru, id) };
};

/** Open a document if missing, then activate it. */
export const openDocument = (state: WorkbenchDocumentsState, document: WorkbenchDocument): WorkbenchDocumentsState => {
    const existing = findDocument(state, document.id);
    if (!existing) {
        const documents = [...state.documents, document];
        return { documents, activeId: document.id, mru: touchMru(state.mru, document.id) };
    }
    return activateDocument(
        { ...state, documents: state.documents.map((entry) => (entry.id === document.id ? document : entry)) },
        document.id,
    );
};

/** Update a document in place without changing activation. */
export const updateDocument = (
    state: WorkbenchDocumentsState,
    id: string,
    update: (document: WorkbenchDocument) => WorkbenchDocument,
): WorkbenchDocumentsState => ({
    ...state,
    documents: state.documents.map((entry) => (entry.id === id ? update(entry) : entry)),
});

export const setScriptDirty = (state: WorkbenchDocumentsState, dirty: boolean, automationName?: string): WorkbenchDocumentsState =>
    updateDocument(state, SCRIPT_DOCUMENT_ID, (document) =>
        document.kind === 'script'
            ? { ...document, dirty, ...(automationName !== undefined ? { automationName } : {}) }
            : document,
    );

export const togglePinned = (state: WorkbenchDocumentsState, id: string): WorkbenchDocumentsState =>
    updateDocument(state, id, (document) =>
        document.kind === 'run' || document.kind === 'resource' ? { ...document, pinned: !document.pinned } : document,
    );

export type CloseResult =
    | { ok: true; state: WorkbenchDocumentsState }
    | { ok: false; reason: 'pinned' | 'dirty' | 'missing' };

/**
 * Close a document. Pinned core documents cannot be closed; a dirty Script
 * document must be saved or discarded first; closing a Run tab only closes the
 * view — the caller must not stop the runtime.
 */
export const closeDocument = (state: WorkbenchDocumentsState, id: string): CloseResult => {
    const document = findDocument(state, id);
    if (!document) {
        return { ok: false, reason: 'missing' };
    }
    if (document.pinned) {
        return { ok: false, reason: 'pinned' };
    }
    const documents = state.documents.filter((entry) => entry.id !== id);
    const mru = state.mru.filter((entry) => entry !== id && documents.some((entry) => entry.id === id));
    const activeId = state.activeId === id ? (mru[mru.length - 1] ?? CHAT_DOCUMENT_ID) : state.activeId;
    return { ok: true, state: { documents, activeId, mru } };
};

/** Remove all documents matching a predicate (e.g. a live run that vanished). */
export const removeDocuments = (
    state: WorkbenchDocumentsState,
    predicate: (document: WorkbenchDocument) => boolean,
): WorkbenchDocumentsState => {
    const documents = state.documents.filter((entry) => !predicate(entry));
    if (documents.length === state.documents.length) {
        return state;
    }
    const mru = state.mru.filter((entry) => documents.some((document) => document.id === entry));
    const activeId = documents.some((document) => document.id === state.activeId)
        ? state.activeId
        : (mru[mru.length - 1] ?? CHAT_DOCUMENT_ID);
    return { documents, activeId, mru };
};
