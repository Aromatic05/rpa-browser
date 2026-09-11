import type {WorkbenchResourceState} from './context.js';
import type {ResourceKind} from './documents.js';
import type {
    WorkbenchDocumentService,
    WorkbenchResourceDocument,
} from './workbenchDocuments.js';

export type ResourceRequestOutcome =
    | Readonly<{status: 'applied'; document: WorkbenchResourceDocument}>
    | Readonly<{status: 'stale' | 'error'}>;

export type ResourceRenameOutcome =
    | Readonly<{status: 'renamed'; document: WorkbenchResourceDocument}>
    | Readonly<{status: 'stale' | 'error'}>;

export type ResourceCloseOutcome =
    | Readonly<{status: 'closed'}>
    | Readonly<{status: 'reattached'; document: WorkbenchResourceDocument}>
    | Readonly<{status: 'rejected' | 'stale' | 'error'}>;

export type ResourceDocumentController = Readonly<{
    states(): ReadonlyMap<string, WorkbenchResourceState>;
    get(id: string): WorkbenchResourceState | undefined;
    isClosing(id: string): boolean;
    setError(id: string, message: string): void;
    open(id: string, kind: ResourceKind, name: string): Promise<ResourceRequestOutcome> | null;
    editSource(id: string, source: string): WorkbenchResourceDocument | null;
    validate(id: string, source: string, showBusy: boolean): Promise<WorkbenchResourceDocument | null> | null;
    save(id: string, source: string, showBusy: boolean): Promise<WorkbenchResourceDocument | null> | null;
    reload(id: string): Promise<ResourceRequestOutcome> | null;
    rename(id: string, newName: string): Promise<ResourceRenameOutcome> | null;
    close(
        id: string,
        discardChanges: boolean,
        kind: ResourceKind,
        name: string,
        isStillOpen: () => boolean,
    ): Promise<ResourceCloseOutcome> | null;
    migrateIdentity(id: string, newId: string): void;
    retire(id: string): void;
}>;

const mergeLatestDraft = (
    backend: WorkbenchResourceDocument,
    latest: Extract<WorkbenchResourceState, {status: 'ready'}>,
): WorkbenchResourceDocument => {
    if (backend.edit.kind !== 'dsl_source'
        || latest.document.edit.kind !== 'dsl_source'
        || latest.document.draftSource === undefined) {return backend;}
    return {
        ...backend,
        draftSource: latest.document.draftSource,
        dirty: latest.document.dirty,
        diagnostics: latest.document.diagnostics,
        saveConflict: latest.document.saveConflict,
    };
};

const readyState = (
    document: WorkbenchResourceDocument,
    savedSource = document.draftSource,
    error?: string,
): Extract<WorkbenchResourceState, {status: 'ready'}> => ({
    status: 'ready',
    document,
    ...(savedSource === undefined ? {} : {savedSource}),
    busy: null,
    ...(error === undefined ? {} : {error}),
});

export const createResourceDocumentController = (
    service: WorkbenchDocumentService | null,
): ResourceDocumentController => {
    const states = new Map<string, WorkbenchResourceState>();
    let generationCounter = 0;
    const loadGenerations = new Map<string, number>();
    const mutationGenerations = new Map<string, number>();
    const closingGenerations = new Map<string, number>();

    const nextGeneration = (): number => ++generationCounter;
    const beginLoad = (id: string): number => {
        const generation = nextGeneration();
        loadGenerations.set(id, generation);
        return generation;
    };
    const loadOwned = (id: string, generation: number): boolean => loadGenerations.get(id) === generation;
    const currentMutation = (id: string): number => mutationGenerations.get(id) ?? 0;
    const markMutation = (id: string): number => {
        const generation = nextGeneration();
        mutationGenerations.set(id, generation);
        return generation;
    };
    const beginClose = (id: string): number => {
        const generation = nextGeneration();
        closingGenerations.set(id, generation);
        return generation;
    };
    const closeOwned = (id: string, generation: number): boolean => closingGenerations.get(id) === generation;
    const clearClose = (id: string, generation: number): void => {
        if (closeOwned(id, generation)) {closingGenerations.delete(id);}
    };
    const retire = (id: string): void => {
        loadGenerations.set(id, nextGeneration());
        mutationGenerations.set(id, nextGeneration());
        closingGenerations.delete(id);
        states.delete(id);
    };
    const migrateGeneration = (map: Map<string, number>, id: string, newId: string): void => {
        const generation = map.get(id);
        map.set(id, nextGeneration());
        if (generation !== undefined) {map.set(newId, generation);}
    };
    const migrateIdentity = (id: string, newId: string): void => {
        if (id === newId) {return;}
        const state = states.get(id);
        if (state !== undefined) {
            states.delete(id);
            states.set(newId, state);
        }
        migrateGeneration(loadGenerations, id, newId);
        migrateGeneration(mutationGenerations, id, newId);
        const closeGeneration = closingGenerations.get(id);
        if (closeGeneration !== undefined) {
            closingGenerations.delete(id);
            closingGenerations.set(newId, closeGeneration);
        }
    };

    const open = (id: string, kind: ResourceKind, name: string): Promise<ResourceRequestOutcome> | null => {
        if (!service || (kind !== 'procedure' && kind !== 'recovery' && kind !== 'page_knowledge')) {return null;}
        const generation = beginLoad(id);
        states.set(id, {status: 'loading'});
        return service.openResource(kind, name).then((document) => {
            if (!loadOwned(id, generation)) {return {status: 'stale'} as const;}
            states.set(id, readyState(document));
            return {status: 'applied', document} as const;
        }).catch((cause: unknown) => {
            if (!loadOwned(id, generation)) {return {status: 'stale'} as const;}
            states.set(id, {
                status: 'error',
                message: cause instanceof Error ? cause.message : 'The resource could not be loaded.',
            });
            return {status: 'error'} as const;
        });
    };

    const editSource = (id: string, source: string): WorkbenchResourceDocument | null => {
        const current = states.get(id);
        if (current?.status !== 'ready' || current.document.edit.kind !== 'dsl_source') {return null;}
        if (current.document.draftSource !== source) {markMutation(id);}
        const document: WorkbenchResourceDocument = {
            ...current.document,
            draftSource: source,
            dirty: source !== current.savedSource,
            diagnostics: [],
            saveConflict: null,
        };
        states.set(id, {...current, document, error: undefined});
        return document;
    };

    const validate = (
        id: string,
        source: string,
        showBusy: boolean,
    ): Promise<WorkbenchResourceDocument | null> | null => {
        const current = states.get(id);
        if (!service || current?.status !== 'ready' || current.document.edit.kind !== 'dsl_source') {return null;}
        if (showBusy && current.busy !== null) {return null;}
        if (showBusy) {states.set(id, {...current, busy: 'validating', error: undefined});}
        return (async () => {
            try {
                const updated = await service.updateResourceDraft(current.document.documentId, source);
                const document = await service.validateResource(updated.documentId);
                const latest = states.get(id);
                if (latest?.status === 'ready') {
                    const sameDraft = latest.document.edit.kind === 'dsl_source' && latest.document.draftSource === source;
                    if (sameDraft) {
                        states.set(id, {...latest, document, busy: showBusy ? null : latest.busy, error: undefined});
                    } else if (showBusy && latest.busy === 'validating') {
                        states.set(id, {...latest, busy: null});
                    }
                }
                return document;
            } catch (cause: unknown) {
                const latest = states.get(id);
                if (latest?.status === 'ready') {
                    const sameDraft = latest.document.edit.kind === 'dsl_source' && latest.document.draftSource === source;
                    if (sameDraft) {
                        states.set(id, {
                            ...latest,
                            busy: showBusy ? null : latest.busy,
                            error: cause instanceof Error ? cause.message : 'Validation failed.',
                        });
                    } else if (showBusy && latest.busy === 'validating') {
                        states.set(id, {...latest, busy: null});
                    }
                }
                return null;
            }
        })();
    };

    const save = (
        id: string,
        source: string,
        showBusy: boolean,
    ): Promise<WorkbenchResourceDocument | null> | null => {
        const current = states.get(id);
        if (!service || current?.status !== 'ready' || current.document.edit.kind !== 'dsl_source') {return null;}
        if (showBusy && current.busy !== null) {return null;}
        if (showBusy) {states.set(id, {...current, busy: 'saving', error: undefined});}
        return (async () => {
            try {
                const updated = await service.updateResourceDraft(current.document.documentId, source);
                const result = await service.saveResource(updated.documentId);
                const latest = states.get(id);
                if (latest?.status === 'ready') {
                    const sameDraft = latest.document.edit.kind === 'dsl_source' && latest.document.draftSource === source;
                    const document = sameDraft ? result.document : mergeLatestDraft(result.document, latest);
                    states.set(id, {
                        status: 'ready',
                        document,
                        ...(result.ok && result.document.draftSource !== undefined
                            ? {savedSource: result.document.draftSource}
                            : {savedSource: latest.savedSource}),
                        busy: showBusy ? null : latest.busy,
                        ...(result.ok ? {} : {
                            error: result.code === 'ERR_RESOURCE_CONFLICT'
                                ? 'This resource changed on disk. Reload before saving.'
                                : result.code === 'ERR_RESOURCE_INVALID'
                                    ? 'Fix validation errors before saving.'
                                    : 'The resource could not be saved.',
                        }),
                    });
                }
                return result.document;
            } catch (cause: unknown) {
                const latest = states.get(id);
                if (latest?.status === 'ready') {
                    states.set(id, {
                        ...latest,
                        busy: showBusy ? null : latest.busy,
                        error: cause instanceof Error ? cause.message : 'Saving failed.',
                    });
                }
                return null;
            }
        })();
    };

    const reload = (id: string): Promise<ResourceRequestOutcome> | null => {
        const current = states.get(id);
        if (!service || current?.status !== 'ready' || current.busy !== null) {return null;}
        const loadGeneration = loadGenerations.get(id) ?? 0;
        const mutationGeneration = currentMutation(id);
        states.set(id, {...current, busy: 'reloading', error: undefined});
        return service.reloadResource(current.document.documentId).then((backend) => {
            if (!loadOwned(id, loadGeneration)) {return {status: 'stale'} as const;}
            const latest = states.get(id);
            if (latest?.status !== 'ready') {return {status: 'stale'} as const;}
            const document = currentMutation(id) === mutationGeneration ? backend : mergeLatestDraft(backend, latest);
            states.set(id, readyState(document, backend.draftSource));
            return {status: 'applied', document} as const;
        }).catch((cause: unknown) => {
            if (!loadOwned(id, loadGeneration)) {return {status: 'stale'} as const;}
            const latest = states.get(id);
            if (latest?.status === 'ready') {
                states.set(id, {
                    ...latest,
                    busy: null,
                    error: cause instanceof Error ? cause.message : 'Reload failed.',
                });
            }
            return {status: 'error'} as const;
        });
    };

    const rename = (id: string, newName: string): Promise<ResourceRenameOutcome> | null => {
        const current = states.get(id);
        if (!service || current?.status !== 'ready' || current.busy !== null || closingGenerations.has(id)) {return null;}
        const loadGeneration = loadGenerations.get(id) ?? 0;
        const mutationGeneration = currentMutation(id);
        const refactorMutationGenerations = new Map(
            [...states.entries()].map(([stateId]) => [stateId, currentMutation(stateId)] as const),
        );
        states.set(id, {...current, busy: 'renaming', error: undefined});
        return service.renameResource(current.document.documentId, newName).then((result) => {
            if (!loadOwned(id, loadGeneration)) {return {status: 'stale'} as const;}
            const latest = states.get(id);
            if (latest?.status !== 'ready') {return {status: 'stale'} as const;}
            const mutationChanged = currentMutation(id) !== mutationGeneration;
            if (!result.ok) {
                states.set(id, {
                    ...latest,
                    document: mutationChanged ? latest.document : result.document,
                    busy: null,
                    error: result.code === 'ERR_RESOURCE_DIRTY'
                        ? 'Save or discard changes before renaming.'
                        : result.code === 'ERR_RESOURCE_CONFLICT'
                            ? 'The resource changed or the target name already exists.'
                            : 'The resource name is invalid or its references cannot be rewritten safely.',
                });
                return {status: 'error'} as const;
            }
            const document = mutationChanged ? mergeLatestDraft(result.document, latest) : result.document;
            states.set(id, readyState(document, result.document.draftSource));
            for (const change of result.changes) {
                if (change.change === 'updated') {
                    if (change.document.documentId === result.document.documentId) {continue;}
                    const target = [...states.entries()].find(([, candidate]) =>
                        candidate.status === 'ready' && candidate.document.documentId === change.document.documentId);
                    if (!target) {continue;}
                    const [targetId, targetState] = target;
                    if (targetState.status !== 'ready') {continue;}
                    const changedLocally = currentMutation(targetId) !== (refactorMutationGenerations.get(targetId) ?? 0);
                    if (changedLocally || targetState.document.dirty) {
                        states.set(targetId, {
                            ...targetState,
                            document: {
                                ...targetState.document,
                                saveConflict: {
                                    expectedRevision: targetState.document.persistedRevision,
                                    actualRevision: change.document.persistedRevision,
                                },
                            },
                            error: 'This resource changed because another open resource was renamed. Reload before saving.',
                        });
                        continue;
                    }
                    states.set(targetId, readyState(change.document, change.document.draftSource));
                    continue;
                }
                const target = [...states.entries()].find(([, candidate]) =>
                    candidate.status === 'ready' && candidate.document.documentId === change.documentId);
                if (!target) {continue;}
                const [targetId, targetState] = target;
                if (targetState.status !== 'ready') {continue;}
                states.set(targetId, {
                    ...targetState,
                    document: {
                        ...targetState.document,
                        saveConflict: {
                            expectedRevision: change.previousRevision,
                            actualRevision: change.currentRevision,
                        },
                    },
                    error: 'This resource changed because another open resource was renamed. Reload before saving.',
                });
            }
            return {status: 'renamed', document} as const;
        }).catch((cause: unknown) => {
            if (!loadOwned(id, loadGeneration)) {return {status: 'stale'} as const;}
            const latest = states.get(id);
            if (latest?.status === 'ready') {
                states.set(id, {
                    ...latest,
                    busy: null,
                    error: cause instanceof Error ? cause.message : 'The resource could not be renamed.',
                });
            }
            return {status: 'error'} as const;
        });
    };

    const reattachAfterInterruptedClose = async (
        id: string,
        kind: ResourceKind,
        name: string,
        closeGeneration: number,
        isStillOpen: () => boolean,
    ): Promise<ResourceCloseOutcome> => {
        if (!service || (kind !== 'procedure' && kind !== 'recovery' && kind !== 'page_knowledge')) {
            return {status: 'error'};
        }
        const loadGeneration = beginLoad(id);
        let reopened: WorkbenchResourceDocument;
        try {
            reopened = await service.openResource(kind, name);
        } catch (cause: unknown) {
            if (!closeOwned(id, closeGeneration)) {return {status: 'stale'};}
            const latest = states.get(id);
            clearClose(id, closeGeneration);
            if (latest?.status === 'ready') {
                states.set(id, {
                    ...latest,
                    error: cause instanceof Error
                        ? `The resource was closed but could not be re-opened: ${cause.message}`
                        : 'The resource was closed but could not be re-opened.',
                });
            }
            return {status: 'error'};
        }
        const stillOwned = (): boolean => closeOwned(id, closeGeneration) && loadOwned(id, loadGeneration) && isStillOpen();
        if (!stillOwned()) {
            void service.closeResource(reopened.documentId, true).catch(() => undefined);
            return {status: 'stale'};
        }
        const persistedSource = reopened.draftSource;
        let attached = reopened;
        let attachError: string | undefined;
        const beforeAttach = states.get(id);
        if (beforeAttach?.status === 'ready'
            && beforeAttach.document.edit.kind === 'dsl_source'
            && reopened.edit.kind === 'dsl_source'
            && beforeAttach.document.draftSource !== undefined
            && beforeAttach.document.draftSource !== reopened.draftSource) {
            try {
                attached = await service.updateResourceDraft(reopened.documentId, beforeAttach.document.draftSource);
            } catch (cause: unknown) {
                attachError = cause instanceof Error ? cause.message : 'The newer draft could not be reattached.';
            }
        }
        if (!stillOwned()) {
            void service.closeResource(reopened.documentId, true).catch(() => undefined);
            return {status: 'stale'};
        }
        const latest = states.get(id);
        if (latest?.status !== 'ready') {
            void service.closeResource(reopened.documentId, true).catch(() => undefined);
            clearClose(id, closeGeneration);
            return {status: 'stale'};
        }
        const document = mergeLatestDraft(attached, latest);
        states.set(id, readyState(
            document,
            persistedSource,
            attachError ? `The resource was re-opened, but the newer draft could not be synchronized: ${attachError}` : undefined,
        ));
        clearClose(id, closeGeneration);
        return {status: 'reattached', document};
    };

    const close = (
        id: string,
        discardChanges: boolean,
        kind: ResourceKind,
        name: string,
        isStillOpen: () => boolean,
    ): Promise<ResourceCloseOutcome> | null => {
        const current = states.get(id);
        if (!service || current?.status !== 'ready' || closingGenerations.has(id)) {return null;}
        const loadGeneration = loadGenerations.get(id) ?? 0;
        const mutationGeneration = currentMutation(id);
        const closeGeneration = beginClose(id);
        return service.closeResource(current.document.documentId, discardChanges).then(async (closed) => {
            if (!closeOwned(id, closeGeneration) || !loadOwned(id, loadGeneration)) {return {status: 'stale'} as const;}
            const latest = states.get(id);
            if (!closed.ok) {
                clearClose(id, closeGeneration);
                if (latest?.status === 'ready') {
                    states.set(id, {...latest, error: 'Save or discard the current changes before closing.'});
                }
                return {status: 'rejected'} as const;
            }
            if (currentMutation(id) !== mutationGeneration) {
                return await reattachAfterInterruptedClose(id, kind, name, closeGeneration, isStillOpen);
            }
            clearClose(id, closeGeneration);
            retire(id);
            return {status: 'closed'} as const;
        }).catch((cause: unknown) => {
            if (!closeOwned(id, closeGeneration) || !loadOwned(id, loadGeneration)) {return {status: 'stale'} as const;}
            const latest = states.get(id);
            clearClose(id, closeGeneration);
            if (latest?.status === 'ready') {
                states.set(id, {
                    ...latest,
                    error: cause instanceof Error ? cause.message : 'The resource could not be closed.',
                });
            }
            return {status: 'error'} as const;
        });
    };

    return Object.freeze({
        states: () => states,
        get: (id) => states.get(id),
        isClosing: (id) => closingGenerations.has(id),
        setError: (id, message) => {
            const current = states.get(id);
            if (current?.status === 'ready') {states.set(id, {...current, error: message});}
        },
        open,
        editSource,
        validate,
        save,
        reload,
        rename,
        close,
        migrateIdentity,
        retire,
    });
};
