import type {WorkbenchChatMutationOperation, WorkbenchChatState} from './context.js';
import type {
    WorkbenchActiveTurn,
    WorkbenchChatAmendResult,
    WorkbenchChatAppendResult,
    WorkbenchChatAttachmentPayload,
    WorkbenchChatDelta,
    WorkbenchChatDocument,
    WorkbenchChatSummary,
    WorkbenchDocumentService,
} from './workbenchDocuments.js';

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

export type ChatRequestResult =
    | Readonly<{status: 'chat'; chat: WorkbenchChatDocument}>
    | Readonly<{status: 'unchanged' | 'stale'}>
    | Readonly<{status: 'error'; message: string}>;

type ChatMutationCallback<T> = (value: T) => void | Promise<void>;
export type ChatMutationRequest = Promise<void> | null;
export type ChatControlRequest = Promise<boolean> | null;
type SuccessfulChatAmendResult = Extract<WorkbenchChatAmendResult, {ok: true}>;

export type WorkbenchChatController = Readonly<{
    selectedChatId(): string | null;
    view(): WorkbenchChatState;
    setLoading(): void;
    setError(message: string): void;
    accept(chat: WorkbenchChatDocument, forceFollow?: boolean): boolean;
    beginSelectionIntent(): number;
    select(chatId: string | null): number;
    selectionGeneration(): number;
    ownsSelection(generation: number): boolean;
    currentControlOperation(): ChatControlOperation | null;
    confirmControl(activeTurns: readonly WorkbenchActiveTurn[]): boolean;
    mutationPending(operation: WorkbenchChatMutationOperation, targetId?: string): boolean;
    mutationErrors(): readonly string[];
    scrollSlot(chatId: string): ChatScrollSlot;
    retireChat(chatId: string): void;
    requestFull(chatId: string): Promise<ChatRequestResult>;
    requestRefresh(summary: WorkbenchChatSummary): Promise<ChatRequestResult>;
    create(targetId: string, onSuccess: ChatMutationCallback<WorkbenchChatDocument>): ChatMutationRequest;
    rename(chatId: string, title: string, onSuccess: ChatMutationCallback<WorkbenchChatDocument>): ChatMutationRequest;
    archive(chatId: string, onSuccess: ChatMutationCallback<boolean>): ChatMutationRequest;
    branch(chatId: string, turnId: string, onSuccess: ChatMutationCallback<WorkbenchChatDocument>): ChatMutationRequest;
    selectBranch(chatId: string, branchId: string, onSuccess: ChatMutationCallback<WorkbenchChatDocument>): ChatMutationRequest;
    edit(chatId: string, turnId: string, text: string, onSuccess: ChatMutationCallback<WorkbenchChatAppendResult>): ChatMutationRequest;
    regenerate(chatId: string, turnId: string, onSuccess: ChatMutationCallback<WorkbenchChatAppendResult>): ChatMutationRequest;
    pause(turn: WorkbenchActiveTurn): ChatControlRequest;
    resume(turn: WorkbenchActiveTurn): ChatControlRequest;
    stop(turn: WorkbenchActiveTurn): ChatControlRequest;
    sendError(scope: string): string | null;
    setSendError(scope: string, message: string): void;
    clearSendError(scope: string): void;
    clearComposerErrors(scope: string): void;
    append(
        chatId: string,
        text: string,
        attachments: readonly WorkbenchChatAttachmentPayload[],
        scope: string,
    ): Promise<WorkbenchChatAppendResult | null>;
    amendBusy(scope: string): boolean;
    amendError(scope: string): string | null;
    amend(chatId: string, text: string, scope: string): Promise<SuccessfulChatAmendResult | null> | null;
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

const upsertIndexed = <T>(
    source: readonly T[],
    upserts: readonly Readonly<{index: number; value: T}>[],
    identity: (value: T) => string,
): T[] => {
    const next = [...source];
    for (const upsert of upserts) {
        const key = identity(upsert.value);
        const existing = next.findIndex((value) => identity(value) === key);
        if (existing >= 0) {next.splice(existing, 1);}
        const target = Math.max(0, Math.min(upsert.index, next.length));
        next.splice(target, 0, upsert.value);
    }
    return next;
};

const applyChatDelta = (
    current: WorkbenchChatDocument,
    delta: WorkbenchChatDelta,
): WorkbenchChatDocument | null => {
    if (
        delta.status !== 'delta'
        || current.chatId !== delta.chatId
        || current.lastSeq === undefined
        || delta.afterSeq !== current.lastSeq
        || delta.lastSeq <= current.lastSeq
    ) {return null;}
    return {
        ...current,
        title: delta.title,
        updatedAt: delta.updatedAt,
        lastSeq: delta.lastSeq,
        activeBranchId: delta.activeBranchId,
        branches: upsertIndexed(
            current.branches ?? [],
            delta.branchUpserts.map((item) => ({index: item.index, value: item.branch})),
            (branch) => branch.branchId,
        ),
        turns: upsertIndexed(
            current.turns ?? [],
            delta.turnUpserts.map((item) => ({index: item.index, value: item.turn})),
            (turn) => turn.turnId,
        ),
        blocks: upsertIndexed(
            current.blocks,
            delta.blockUpserts.map((item) => ({index: item.index, value: item.block})),
            (block) => block.blockId,
        ),
    };
};

export const createWorkbenchChatController = (
    service?: WorkbenchDocumentService,
): WorkbenchChatController => {
    let selectedChatId: string | null = null;
    let viewState: WorkbenchChatState = service ? {status: 'loading'} : {status: 'disabled'};
    let selectionGeneration = 0;
    let controlPending: ChatControlPending | null = null;
    const loadGenerations = new Map<string, number>();
    const mutations = new Map<string, ChatMutationState>();
    const scroll = new Map<string, ChatScrollSlot>();
    const sendErrors = new Map<string, string>();
    const amendBusyScopes = new Set<string>();
    const amendErrors = new Map<string, string>();

    const beginSelectionIntent = (): number => {
        selectionGeneration += 1;
        return selectionGeneration;
    };
    const select = (chatId: string | null): number => {
        const generation = beginSelectionIntent();
        selectedChatId = chatId;
        return generation;
    };
    const nextLoadGeneration = (chatId: string): number => {
        const generation = (loadGenerations.get(chatId) ?? 0) + 1;
        loadGenerations.set(chatId, generation);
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
    const beginMutation = (
        chatId: string | null,
        operation: WorkbenchChatMutationOperation,
        targetId?: string,
    ): string | null => {
        const key = mutationKey(chatId, operation, targetId);
        if (mutations.get(key)?.pending === true) {return null;}
        mutations.set(key, {pending: true});
        return key;
    };
    const completeMutation = (key: string): void => {mutations.delete(key);};
    const failMutation = (key: string, error: unknown, fallback: string): void => {
        mutations.set(key, {
            pending: false,
            error: error instanceof Error ? error.message : fallback,
        });
    };
    const executeMutation = <T>(
        chatId: string | null,
        operation: WorkbenchChatMutationOperation,
        task: () => Promise<T>,
        onSuccess: ChatMutationCallback<T>,
        fallback: string,
        targetId?: string,
    ): ChatMutationRequest => {
        const key = beginMutation(chatId, operation, targetId);
        if (key === null) {return null;}
        return (async () => {
            try {
                const value = await task();
                await onSuccess(value);
                completeMutation(key);
            } catch (error) {
                failMutation(key, error, fallback);
            }
        })();
    };
    const scrollSlot = (chatId: string): ChatScrollSlot => {
        const existing = scroll.get(chatId);
        if (existing) {return existing;}
        const created: ChatScrollSlot = {scrollTop: 0, follow: true, newActivity: false, fingerprint: ''};
        scroll.set(chatId, created);
        return created;
    };
    const accept = (chat: WorkbenchChatDocument, forceFollow = false): boolean => {
        if (chat.chatId !== selectedChatId) {return false;}
        const slot = scrollSlot(chat.chatId);
        const fingerprint = JSON.stringify(chat.blocks);
        const changed = slot.fingerprint.length > 0 && slot.fingerprint !== fingerprint;
        if (forceFollow) {
            slot.follow = true;
            slot.newActivity = false;
        } else if (changed && !slot.follow) {
            slot.newActivity = true;
        }
        slot.fingerprint = fingerprint;
        viewState = {status: 'ready', chat};
        return true;
    };
    const requestFullInternal = async (chatId: string, suppliedGeneration?: number): Promise<ChatRequestResult> => {
        if (!service) {return {status: 'error', message: 'The conversation service is unavailable.'};}
        const generation = suppliedGeneration ?? nextLoadGeneration(chatId);
        try {
            const chat = await service.getChat(chatId);
            if (loadGenerations.get(chatId) !== generation || selectedChatId !== chatId) {return {status: 'stale'};}
            return {status: 'chat', chat};
        } catch {
            if (loadGenerations.get(chatId) !== generation || selectedChatId !== chatId) {return {status: 'stale'};}
            return {status: 'error', message: 'The conversation could not be loaded.'};
        }
    };
    const requestRefresh = async (summary: WorkbenchChatSummary): Promise<ChatRequestResult> => {
        if (!service || selectedChatId !== summary.chatId) {return {status: 'stale'};}
        const current = viewState.status === 'ready' ? viewState.chat : null;
        if (current?.chatId !== summary.chatId || current.lastSeq === undefined) {
            return await requestFullInternal(summary.chatId);
        }
        if (summary.lastSeq <= current.lastSeq) {return {status: 'unchanged'};}
        const generation = nextLoadGeneration(summary.chatId);
        const fallback = async (): Promise<ChatRequestResult> => await requestFullInternal(summary.chatId, generation);
        try {
            const delta = await service.chatEvents(summary.chatId, current.lastSeq);
            if (loadGenerations.get(summary.chatId) !== generation || selectedChatId !== summary.chatId) {
                return {status: 'stale'};
            }
            if (delta.status !== 'delta') {return await fallback();}
            const latest = viewState.status === 'ready' ? viewState.chat : null;
            if (latest === null) {return await fallback();}
            const next = applyChatDelta(latest, delta);
            if (next?.lastSeq === undefined || next.lastSeq < summary.lastSeq) {return await fallback();}
            return {status: 'chat', chat: next};
        } catch {
            return await fallback();
        }
    };
    const create = (targetId: string, onSuccess: ChatMutationCallback<WorkbenchChatDocument>): ChatMutationRequest =>
        service
            ? executeMutation(null, 'create', () => service.createChat(), onSuccess, 'A new conversation could not be created.', targetId)
            : null;
    const rename = (
        chatId: string,
        title: string,
        onSuccess: ChatMutationCallback<WorkbenchChatDocument>,
    ): ChatMutationRequest => service
        ? executeMutation(chatId, 'rename', () => service.renameChat(chatId, title), onSuccess, 'The conversation could not be renamed.')
        : null;
    const archive = (
        chatId: string,
        onSuccess: ChatMutationCallback<boolean>,
    ): ChatMutationRequest => service
        ? executeMutation(chatId, 'archive', async () => {
              const archived = await service.archiveChat(chatId);
              if (!archived) {throw new Error('The conversation could not be archived.');}
              return archived;
          }, onSuccess, 'The conversation could not be archived.')
        : null;
    const branch = (
        chatId: string,
        turnId: string,
        onSuccess: ChatMutationCallback<WorkbenchChatDocument>,
    ): ChatMutationRequest => {
        const branchChat = service?.branchChat;
        return branchChat
            ? executeMutation(chatId, 'branch', () => branchChat(chatId, turnId), onSuccess, 'The conversation branch could not be created.')
            : null;
    };
    const selectBranch = (
        chatId: string,
        branchId: string,
        onSuccess: ChatMutationCallback<WorkbenchChatDocument>,
    ): ChatMutationRequest => {
        const selectChatBranch = service?.selectChatBranch;
        return selectChatBranch
            ? executeMutation(chatId, 'selectBranch', () => selectChatBranch(chatId, branchId), onSuccess, 'The conversation branch could not be selected.')
            : null;
    };
    const edit = (
        chatId: string,
        turnId: string,
        text: string,
        onSuccess: ChatMutationCallback<WorkbenchChatAppendResult>,
    ): ChatMutationRequest => {
        const editUserMessage = service?.editUserMessage;
        return editUserMessage
            ? executeMutation(chatId, 'edit', () => editUserMessage(chatId, turnId, text), onSuccess, 'The message could not be edited.')
            : null;
    };
    const regenerate = (
        chatId: string,
        turnId: string,
        onSuccess: ChatMutationCallback<WorkbenchChatAppendResult>,
    ): ChatMutationRequest => {
        const regenerateAssistant = service?.regenerateAssistant;
        return regenerateAssistant
            ? executeMutation(chatId, 'regenerate', () => regenerateAssistant(chatId, turnId), onSuccess, 'The response could not be regenerated.')
            : null;
    };
    const clearControl = (pending: ChatControlPending): boolean => {
        if (controlPending !== pending) {return false;}
        controlPending = null;
        return true;
    };
    const executeControl = (
        pending: ChatControlPending,
        task: () => Promise<unknown>,
    ): ChatControlRequest => {
        if (!service || controlPending !== null) {return null;}
        controlPending = pending;
        return (async () => {
            try {
                await task();
                clearControl(pending);
                return true;
            } catch {
                clearControl(pending);
                return false;
            }
        })();
    };
    const pause = (turn: WorkbenchActiveTurn): ChatControlRequest => {
        const owner = service;
        return owner ? executeControl(
            {operation: 'pausing', chatId: turn.chatId, sessionId: turn.sessionId},
            () => owner.pauseChatTurn(turn.sessionId),
        ) : null;
    };
    const resume = (turn: WorkbenchActiveTurn): ChatControlRequest => {
        const owner = service;
        return owner ? executeControl(
            {operation: 'resuming', chatId: turn.chatId, sessionId: turn.sessionId},
            () => owner.resumeChatTurn(turn.sessionId),
        ) : null;
    };
    const stop = (turn: WorkbenchActiveTurn): ChatControlRequest => {
        const owner = service;
        return owner ? executeControl(
            {operation: 'stopping', chatId: turn.chatId, sessionId: turn.sessionId},
            () => owner.stopChatTurn(turn.sessionId),
        ) : null;
    };
    const append = async (
        chatId: string,
        text: string,
        attachments: readonly WorkbenchChatAttachmentPayload[],
        scope: string,
    ): Promise<WorkbenchChatAppendResult | null> => {
        if (!service) {return null;}
        sendErrors.delete(scope);
        try {
            const result = await service.appendUserMessage(chatId, text, attachments);
            sendErrors.delete(scope);
            return result;
        } catch {
            sendErrors.set(scope, 'The message could not be sent.');
            return null;
        }
    };
    const amend = (
        chatId: string,
        text: string,
        scope: string,
    ): Promise<SuccessfulChatAmendResult | null> | null => {
        if (!service || amendBusyScopes.has(scope)) {return null;}
        amendBusyScopes.add(scope);
        amendErrors.delete(scope);
        return (async () => {
            try {
                const result = await service.amendChatTurn(chatId, text);
                if (!result.ok) {
                    amendErrors.set(scope, result.reason === 'no_active_turn'
                        ? 'The current turn has already finished.'
                        : result.reason === 'not_running'
                            ? 'Additional instructions are available only while the Agent is running.'
                            : 'The Agent could not accept this instruction.');
                    return null;
                }
                return result;
            } catch {
                amendErrors.set(scope, 'The instruction could not be added to the current turn.');
                return null;
            } finally {
                amendBusyScopes.delete(scope);
            }
        })();
    };

    return Object.freeze({
        selectedChatId: () => selectedChatId,
        view: () => viewState,
        setLoading: () => {viewState = {status: 'loading'};},
        setError: (message) => {viewState = {status: 'error', message};},
        accept,
        beginSelectionIntent,
        select,
        selectionGeneration: () => selectionGeneration,
        ownsSelection: (generation) => generation === selectionGeneration,
        currentControlOperation: () =>
            controlPending?.chatId === selectedChatId ? controlPending.operation : null,
        confirmControl: (activeTurns) => {
            if (controlPending === null || !controlConfirmed(activeTurns, controlPending)) {return false;}
            controlPending = null;
            return true;
        },
        mutationPending,
        mutationErrors,
        scrollSlot,
        retireChat: (chatId) => {
            const prefix = `${chatId}:`;
            for (const key of [...mutations.keys()]) {
                if (key.startsWith(prefix)) {mutations.delete(key);}
            }
            for (const key of [...sendErrors.keys()]) {
                if (key.startsWith(prefix)) {sendErrors.delete(key);}
            }
            for (const key of [...amendErrors.keys()]) {
                if (key.startsWith(prefix)) {amendErrors.delete(key);}
            }
            for (const key of [...amendBusyScopes]) {
                if (key.startsWith(prefix)) {amendBusyScopes.delete(key);}
            }
            scroll.delete(chatId);
            loadGenerations.delete(chatId);
        },
        requestFull: (chatId) => requestFullInternal(chatId),
        requestRefresh,
        create,
        rename,
        archive,
        branch,
        selectBranch,
        edit,
        regenerate,
        pause,
        resume,
        stop,
        sendError: (scope) => sendErrors.get(scope) ?? null,
        setSendError: (scope, message) => {sendErrors.set(scope, message);},
        clearSendError: (scope) => {sendErrors.delete(scope);},
        clearComposerErrors: (scope) => {
            sendErrors.delete(scope);
            amendErrors.delete(scope);
        },
        append,
        amendBusy: (scope) => amendBusyScopes.has(scope),
        amendError: (scope) => amendErrors.get(scope) ?? null,
        amend,
    });
};
