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
import type { TaskLifecycleStatus } from "@rpa/extension-contracts/product";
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

/** Durable presentation preferences only. They never resurrect a closed Run
 * or Resource; when a document becomes available again, its remembered order
 * and pin state are applied to that live document. */
export type WorkbenchTabPreferences = Readonly<{
    order: readonly string[];
    pinned: readonly string[];
    activeChatId?: string;
}>;

export const SCRIPT_DOCUMENT_ID = 'script';
export const CHAT_DOCUMENT_ID = 'chat';

export const EMPTY_TAB_PREFERENCES: WorkbenchTabPreferences = Object.freeze({
    order: Object.freeze([SCRIPT_DOCUMENT_ID, CHAT_DOCUMENT_ID]),
    pinned: Object.freeze([]),
});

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

const uniqueIds = (ids: readonly string[]): string[] => [...new Set(ids.filter((id) => id.length > 0))];

export const normalizeTabPreferences = (value: unknown): WorkbenchTabPreferences => {
    if (typeof value !== 'object' || value === null) {return EMPTY_TAB_PREFERENCES;}
    const record = value as Record<string, unknown>;
    const order = uniqueIds(Array.isArray(record.order) ? record.order.filter((id): id is string => typeof id === 'string') : []);
    for (const coreId of [CHAT_DOCUMENT_ID, SCRIPT_DOCUMENT_ID]) {
        if (!order.includes(coreId)) {order.unshift(coreId);}
    }
    return Object.freeze({
        order: Object.freeze(order),
        pinned: Object.freeze(uniqueIds(Array.isArray(record.pinned) ? record.pinned.filter((id): id is string => typeof id === 'string') : [])),
        ...(typeof record.activeChatId === 'string' && record.activeChatId.trim().length > 0
            ? {activeChatId: record.activeChatId}
            : {}),
    });
};

export const rememberActiveChat = (
    preferences: WorkbenchTabPreferences,
    activeChatId: string | null,
): WorkbenchTabPreferences => {
    if (activeChatId !== null) {
        return Object.freeze({...preferences, activeChatId});
    }
    const {activeChatId: _activeChatId, ...rest} = preferences;
    return Object.freeze(rest);
};

export const rememberOpenedTab = (preferences: WorkbenchTabPreferences, id: string): WorkbenchTabPreferences =>
    preferences.order.includes(id)
        ? preferences
        : Object.freeze({...preferences, order: Object.freeze([...preferences.order, id])});

export const rememberTabPin = (
    preferences: WorkbenchTabPreferences,
    id: string,
    pinned: boolean,
): WorkbenchTabPreferences => Object.freeze({
    ...preferences,
    pinned: Object.freeze(pinned
        ? uniqueIds([...preferences.pinned, id])
        : preferences.pinned.filter((entry) => entry !== id)),
});

export const rememberTabReorder = (
    preferences: WorkbenchTabPreferences,
    id: string,
    targetId: string,
    placement: 'before' | 'after',
): WorkbenchTabPreferences => {
    if (id === targetId) {return preferences;}
    const order = uniqueIds([...preferences.order, id, targetId]).filter((entry) => entry !== id);
    const targetIndex = order.indexOf(targetId);
    if (targetIndex < 0) {return preferences;}
    order.splice(targetIndex + (placement === 'after' ? 1 : 0), 0, id);
    return Object.freeze({...preferences, order: Object.freeze(order)});
};

export const rememberTabRename = (
    preferences: WorkbenchTabPreferences,
    fromId: string,
    toId: string,
): WorkbenchTabPreferences => normalizeTabPreferences({
    order: preferences.order.map((id) => id === fromId ? toId : id),
    pinned: preferences.pinned.map((id) => id === fromId ? toId : id),
    ...(preferences.activeChatId === undefined ? {} : {activeChatId: preferences.activeChatId}),
});

export const reidentifyResourceDocument = (
    state: WorkbenchDocumentsState,
    id: string,
    input: Readonly<{newId: string; name: string; title: string}>,
): WorkbenchDocumentsState | null => {
    const current = findDocument(state, id);
    if (current?.kind !== 'resource') {return null;}
    if (input.newId !== id && findDocument(state, input.newId)) {return null;}
    return {
        ...state,
        documents: state.documents.map((document) => document.id === id
            ? {...current, id: input.newId, name: input.name, title: input.title}
            : document),
        activeId: state.activeId === id ? input.newId : state.activeId,
        mru: state.mru.map((entry) => entry === id ? input.newId : entry),
    };
};

export const applyTabPreferences = (
    state: WorkbenchDocumentsState,
    preferences: WorkbenchTabPreferences,
): WorkbenchDocumentsState => {
    const rank = new Map(preferences.order.map((id, index) => [id, index] as const));
    const originalRank = new Map(state.documents.map((document, index) => [document.id, index] as const));
    const documents = state.documents
        .map((document) => document.kind === 'run' || document.kind === 'resource'
            ? {...document, pinned: preferences.pinned.includes(document.id)}
            : document)
        .sort((left, right) => {
            const leftRank = rank.get(left.id);
            const rightRank = rank.get(right.id);
            if (leftRank !== undefined && rightRank !== undefined) {return leftRank - rightRank;}
            if (leftRank !== undefined) {return -1;}
            if (rightRank !== undefined) {return 1;}
            return (originalRank.get(left.id) ?? 0) - (originalRank.get(right.id) ?? 0);
        });
    return {...state, documents};
};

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
            ? (automationName === undefined
                ? {kind: 'script', id: SCRIPT_DOCUMENT_ID, pinned: true, dirty}
                : {...document, dirty, automationName})
            : document,
    );

export const togglePinned = (state: WorkbenchDocumentsState, id: string): WorkbenchDocumentsState =>
    updateDocument(state, id, (document) =>
        document.kind === 'run' || document.kind === 'resource' ? { ...document, pinned: !document.pinned } : document,
    );

export const reorderDocument = (
    state: WorkbenchDocumentsState,
    id: string,
    targetId: string,
    placement: 'before' | 'after',
): WorkbenchDocumentsState => {
    if (id === targetId) {return state;}
    const moving = findDocument(state, id);
    const target = findDocument(state, targetId);
    if (!moving || !target) {return state;}
    const documents = state.documents.filter((document) => document.id !== id);
    const targetIndex = documents.findIndex((document) => document.id === targetId);
    const insertAt = targetIndex + (placement === 'after' ? 1 : 0);
    documents.splice(insertAt, 0, moving);
    return {...state, documents};
};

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
    const mru = state.mru.filter((entry) => entry !== id && documents.some((document) => document.id === entry));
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
