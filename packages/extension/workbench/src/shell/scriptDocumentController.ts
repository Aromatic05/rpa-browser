import {
    applySourceEdit,
    type ProgramDocumentService,
    type ProgramDocumentState,
} from './programDocument.js';

export type ScriptDocumentBusy = 'saving' | 'validating' | 'reloading' | null;

export type ScriptDocumentOutcome = Readonly<{
    status: 'applied' | 'stale' | 'error';
}>;

export type ScriptOpenOptions = Readonly<{
    busy?: boolean;
    errorMessage: string;
}>;

export type ScriptDocumentController = Readonly<{
    document(): ProgramDocumentState | null;
    documentEpoch(): number;
    busy(): ScriptDocumentBusy;
    error(): string | null;
    setError(message: string | null): void;
    initializeDraft(): Promise<ScriptDocumentOutcome> | null;
    createLocalDraft(): ProgramDocumentState;
    createDraft(): Promise<ScriptDocumentOutcome> | null;
    applySource(source: string, persistDraft?: boolean): Promise<ScriptDocumentOutcome> | null;
    open(name: string, options: ScriptOpenOptions): Promise<ScriptDocumentOutcome> | null;
    validate(): Promise<ScriptDocumentOutcome> | null;
    save(name?: string): Promise<ScriptDocumentOutcome> | null;
    reload(): Promise<ScriptDocumentOutcome> | null;
    discard(): Promise<ScriptDocumentOutcome> | null;
}>;

type ScriptRequestToken = Readonly<{
    requestGeneration: number;
    documentEpoch: number;
    sourceGeneration: number;
    requestedAutomation?: string;
}>;

export const createScriptDocumentController = (
    service: ProgramDocumentService,
): ScriptDocumentController => {
    let document: ProgramDocumentState | null = null;
    let documentEpoch = 0;
    let sourceGeneration = 0;
    let requestGeneration = 0;
    let requestedAutomation: string | undefined;
    let busy: ScriptDocumentBusy = null;
    let error: string | null = null;
    let activeValidation: Readonly<{
        sourceGeneration: number;
        promise: Promise<ScriptDocumentOutcome>;
    }> | null = null;

    const replaceDocument = (next: ProgramDocumentState | null): void => {
        documentEpoch += 1;
        sourceGeneration += 1;
        requestGeneration += 1;
        document = next;
    };

    const beginRequest = (automationName?: string): ScriptRequestToken => {
        requestedAutomation = automationName;
        return {
            requestGeneration: ++requestGeneration,
            documentEpoch,
            sourceGeneration,
            ...(automationName === undefined ? {} : {requestedAutomation: automationName}),
        };
    };

    const ownsRequest = (token: ScriptRequestToken): boolean =>
        token.requestGeneration === requestGeneration
        && token.documentEpoch === documentEpoch
        && token.requestedAutomation === requestedAutomation;

    const ownsSource = (token: ScriptRequestToken): boolean =>
        ownsRequest(token) && token.sourceGeneration === sourceGeneration;

    const hydrateDraft = (target: ProgramDocumentState): Promise<ScriptDocumentOutcome> | null => {
        if (!service.available || target.automationName !== undefined) {return null;}
        const hydrationRequestGeneration = requestGeneration;
        return service.loadDraft().then((loaded) => {
            if (document !== target || requestGeneration !== hydrationRequestGeneration) {
                return {status: 'stale'} as const;
            }
            sourceGeneration += 1;
            document = loaded;
            return {status: 'applied'} as const;
        }).catch((cause: unknown) => {
            if (document !== target || requestGeneration !== hydrationRequestGeneration) {
                return {status: 'stale'} as const;
            }
            error = cause instanceof Error ? cause.message : 'The Untitled Script draft could not be restored.';
            return {status: 'error'} as const;
        });
    };

    const createLocalDraft = (): ProgramDocumentState => {
        const local = service.createDraft();
        replaceDocument(local);
        error = null;
        return local;
    };

    const createDraft = (): Promise<ScriptDocumentOutcome> | null => {
        const local = createLocalDraft();
        return hydrateDraft(local);
    };

    const applySource = (source: string, persistDraft = false): Promise<ScriptDocumentOutcome> | null => {
        if (document === null) {return null;}
        const previous = document;
        const next = applySourceEdit(previous, source);
        if (next === previous) {return null;}
        sourceGeneration += 1;
        document = next;
        if (!persistDraft || previous.automationName !== undefined || !service.available) {return null;}
        const generation = sourceGeneration;
        return service.updateDraft(source).then(() => ({status: 'applied'} as const)).catch((cause: unknown) => {
            const current = document;
            if (current?.automationName !== undefined || sourceGeneration !== generation || current?.source !== source) {
                return {status: 'stale'} as const;
            }
            error = cause instanceof Error ? cause.message : 'The Untitled Script draft could not be persisted.';
            return {status: 'error'} as const;
        });
    };

    const open = (name: string, options: ScriptOpenOptions): Promise<ScriptDocumentOutcome> | null => {
        if (!service.available) {return null;}
        const request = beginRequest(name);
        busy = options.busy ? 'reloading' : null;
        error = null;
        return service.openProgram(name).then((loaded) => {
            if (!ownsRequest(request)) {return {status: 'stale'} as const;}
            busy = null;
            if (!ownsSource(request)) {return {status: 'stale'} as const;}
            replaceDocument(loaded);
            return {status: 'applied'} as const;
        }).catch(() => {
            if (!ownsRequest(request)) {return {status: 'stale'} as const;}
            busy = null;
            if (request.sourceGeneration === sourceGeneration) {error = options.errorMessage;}
            return {status: 'error'} as const;
        });
    };

    const validate = (): Promise<ScriptDocumentOutcome> | null => {
        if (document === null || (busy !== null && busy !== 'validating')) {return null;}
        if (busy === 'validating' && activeValidation?.sourceGeneration === sourceGeneration) {
            return activeValidation.promise;
        }
        const request = beginRequest();
        const source = document.source;
        busy = 'validating';
        const promise = service.validateProgram(source).then((analysis) => {
            if (!ownsRequest(request)) {return {status: 'stale'} as const;}
            busy = null;
            if (ownsSource(request) && document !== null) {
                document = {...document, analysis};
            }
            return {status: 'applied'} as const;
        }).catch(() => {
            if (!ownsRequest(request)) {return {status: 'stale'} as const;}
            busy = null;
            if (request.sourceGeneration === sourceGeneration) {error = 'Validation is unavailable.';}
            return {status: 'error'} as const;
        });
        activeValidation = {sourceGeneration: request.sourceGeneration, promise};
        return promise;
    };

    const save = (name?: string): Promise<ScriptDocumentOutcome> | null => {
        if (document === null || busy !== null) {return null;}
        const submitted = document;
        const request = beginRequest();
        busy = 'saving';
        error = null;
        return service.saveProgram(submitted, name).then((saved) => {
            if (!ownsRequest(request) || document === null) {return {status: 'stale'} as const;}
            const current = document;
            busy = null;
            if (request.sourceGeneration === sourceGeneration) {
                document = saved;
            } else {
                document = {
                    ...current,
                    automationName: saved.automationName ?? current.automationName,
                    savedSource: saved.savedSource,
                    revision: saved.revision,
                };
            }
            return {status: 'applied'} as const;
        }).catch((cause: unknown) => {
            if (!ownsRequest(request)) {return {status: 'stale'} as const;}
            busy = null;
            if (request.sourceGeneration === sourceGeneration) {
                error = cause instanceof Error ? cause.message : 'Saving failed.';
            }
            return {status: 'error'} as const;
        });
    };

    const reload = (): Promise<ScriptDocumentOutcome> | null => {
        const name = document?.automationName;
        if (!service.available || busy !== null || name === undefined) {return null;}
        return open(name, {busy: true, errorMessage: 'The automation source could not be loaded.'});
    };

    const discard = (): Promise<ScriptDocumentOutcome> | null => {
        const current = document;
        if (current?.automationName === undefined && service.available) {
            busy = 'reloading';
            const epoch = documentEpoch;
            const generation = sourceGeneration;
            return service.discardDraft().then(() => {
                if (documentEpoch !== epoch || sourceGeneration !== generation || document !== current) {
                    busy = null;
                    return {status: 'stale'} as const;
                }
                replaceDocument(null);
                busy = null;
                error = null;
                return {status: 'applied'} as const;
            }).catch((cause: unknown) => {
                if (documentEpoch !== epoch || sourceGeneration !== generation || document !== current) {
                    busy = null;
                    return {status: 'stale'} as const;
                }
                busy = null;
                error = cause instanceof Error ? cause.message : 'The Untitled Script draft could not be discarded.';
                return {status: 'error'} as const;
            });
        }
        replaceDocument(null);
        error = null;
        return null;
    };

    return Object.freeze({
        document: () => document,
        documentEpoch: () => documentEpoch,
        busy: () => busy,
        error: () => error,
        setError: (message) => {error = message;},
        initializeDraft: () => document === null && service.available ? createDraft() : null,
        createLocalDraft,
        createDraft,
        applySource,
        open,
        validate,
        save,
        reload,
        discard,
    });
};
