import type {WorkbenchChatMutationOperation} from './context.js';
import type {WorkbenchActiveTurn} from './workbenchDocuments.js';

export type ChatControlOperation = 'pausing' | 'resuming' | 'stopping';

export type ChatControlPending = Readonly<{
    operation: ChatControlOperation;
    chatId: string;
    sessionId: string;
}>;

type ChatMutationState = Readonly<{pending: boolean; error?: string}>;

export type ChatScrollSlot = {
    scrollTop: number;
    follow: boolean;
    newActivity: boolean;
    fingerprint: string;
};

export type WorkbenchChatController = Readonly<{
    selectedChatId(): string | null;
    beginSelectionIntent(): number;
    select(chatId: string | null): number;
    selectionGeneration(): number;
    ownsSelection(generation: number): boolean;
    nextLoadGeneration(chatId: string): number;
    ownsLoad(chatId: string, generation: number): boolean;
    currentControlOperation(): ChatControlOperation | null;
    setControl(pending: ChatControlPending): void;
    clearControl(pending: ChatControlPending): boolean;
    confirmControl(activeTurns: readonly WorkbenchActiveTurn[]): boolean;
    mutationPending(operation: WorkbenchChatMutationOperation, targetId?: string): boolean;
    mutationErrors(): readonly string[];
    beginMutation(chatId: string | null, operation: WorkbenchChatMutationOperation, targetId?: string): string | null;
    completeMutation(key: string): void;
    failMutation(key: string, error: unknown, fallback: string): void;
    scrollSlot(chatId: string): ChatScrollSlot;
    retireChat(chatId: string): void;
}>;

const mutationKey = (
    chatId: string | null,
    operation: WorkbenchChatMutationOperation,
    targetId?: string,
): string => operation === 'create'
    ? targetId ? `create:${targetId}` : 'create'
    : `${chatId ?? 'none'}:${operation}${targetId ? `:${targetId}` : ''}`;

const controlConfirmed = (
    activeTurns: readonly WorkbenchActiveTurn[],
    pending: ChatControlPending,
): boolean => {
    const turn = activeTurns.find((candidate) =>
        candidate.chatId === pending.chatId && candidate.sessionId === pending.sessionId,
    );
    if (turn === undefined) {return true;}
    return (pending.operation === 'pausing' && turn.state === 'paused')
        || (pending.operation === 'resuming' && turn.state === 'running')
        || (pending.operation === 'stopping' && turn.state === 'cancelled');
};

export const createWorkbenchChatController = (): WorkbenchChatController => {
    let selectedChatId: string | null = null;
    let selectionGeneration = 0;
    let controlPending: ChatControlPending | null = null;
    const loadGenerations = new Map<string, number>();
    const mutations = new Map<string, ChatMutationState>();
    const scroll = new Map<string, ChatScrollSlot>();

    const beginSelectionIntent = (): number => {
        selectionGeneration += 1;
        return selectionGeneration;
    };
    const select = (chatId: string | null): number => {
        const generation = beginSelectionIntent();
        selectedChatId = chatId;
        return generation;
    };
    const mutationPending = (
        operation: WorkbenchChatMutationOperation,
        targetId?: string,
    ): boolean => {
        if (operation === 'create' && targetId === undefined) {
            return [...mutations.entries()].some(([key, mutation]) =>
                (key === 'create' || key.startsWith('create:')) && mutation.pending,
            );
        }
        return mutations.get(mutationKey(selectedChatId, operation, targetId))?.pending === true;
    };
    const mutationErrors = (): readonly string[] => {
        const prefix = selectedChatId === null ? 'none:' : `${selectedChatId}:`;
        return [...mutations.entries()]
            .filter(([key, mutation]) =>
                (key === 'create' || key.startsWith('create:') || key.startsWith(prefix))
                && !mutation.pending
                && mutation.error,
            )
            .map(([, mutation]) => mutation.error as string);
    };
    const scrollSlot = (chatId: string): ChatScrollSlot => {
        const existing = scroll.get(chatId);
        if (existing) {return existing;}
        const created: ChatScrollSlot = {scrollTop: 0, follow: true, newActivity: false, fingerprint: ''};
        scroll.set(chatId, created);
        return created;
    };

    return Object.freeze({
        selectedChatId: () => selectedChatId,
        beginSelectionIntent,
        select,
        selectionGeneration: () => selectionGeneration,
        ownsSelection: (generation) => generation === selectionGeneration,
        nextLoadGeneration: (chatId) => {
            const generation = (loadGenerations.get(chatId) ?? 0) + 1;
            loadGenerations.set(chatId, generation);
            return generation;
        },
        ownsLoad: (chatId, generation) => loadGenerations.get(chatId) === generation,
        currentControlOperation: () =>
            controlPending?.chatId === selectedChatId ? controlPending.operation : null,
        setControl: (pending) => {controlPending = pending;},
        clearControl: (pending) => {
            if (controlPending !== pending) {return false;}
            controlPending = null;
            return true;
        },
        confirmControl: (activeTurns) => {
            if (controlPending === null || !controlConfirmed(activeTurns, controlPending)) {return false;}
            controlPending = null;
            return true;
        },
        mutationPending,
        mutationErrors,
        beginMutation: (chatId, operation, targetId) => {
            const key = mutationKey(chatId, operation, targetId);
            if (mutations.get(key)?.pending === true) {return null;}
            mutations.set(key, {pending: true});
            return key;
        },
        completeMutation: (key) => {mutations.delete(key);},
        failMutation: (key, error, fallback) => {
            mutations.set(key, {
                pending: false,
                error: error instanceof Error ? error.message : fallback,
            });
        },
        scrollSlot,
        retireChat: (chatId) => {
            const prefix = `${chatId}:`;
            for (const key of [...mutations.keys()]) {
                if (key.startsWith(prefix)) {mutations.delete(key);}
            }
            scroll.delete(chatId);
            loadGenerations.delete(chatId);
        },
    });
};
