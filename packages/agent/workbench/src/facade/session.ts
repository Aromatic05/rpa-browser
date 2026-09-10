import crypto from 'node:crypto';
import type {AgentRunRequest} from '@rpa/harness/execution';
import type {SessionActivityListener, SessionId, SessionSnapshot} from '@rpa/harness/session';
import {
    presentToolFinish,
    presentToolOutput,
    presentToolStart,
    type BranchId,
    type ChatId,
    type ChatService,
    type MessageId,
    type ToolCallPresentation,
} from '../chat';
import type {WorkbenchEntityService} from '../entity';
import type {ActiveChatTurn, ChatTurnControlState} from './contracts';

export type WorkbenchSessionLink = Readonly<{
    chatId: ChatId;
    branchId: BranchId;
    messageId: MessageId;
    turnId: string;
}>;

export type WorkbenchActiveSessionTurn = Readonly<{
    sessionId: string;
    link: WorkbenchSessionLink;
    state: ChatTurnControlState;
}>;

export type WorkbenchSessionRelay = Readonly<{
    bind: (sessionId: string, link: WorkbenchSessionLink) => void;
    reconcile: () => void;
    controlState: (sessionId: string) => ChatTurnControlState | null;
    hasActiveTurn: (chatId: ChatId) => boolean;
    activeTurnForChat: (chatId: ChatId) => WorkbenchActiveSessionTurn | undefined;
    activeTurns: () => readonly ActiveChatTurn[];
}>;

export type WorkbenchSessionPort = Readonly<{
    subscribeActivity: (listener: SessionActivityListener) => () => void;
    start: (request: AgentRunRequest) => SessionSnapshot;
    status: (sessionId: SessionId) => SessionSnapshot | null;
    pause: (sessionId: SessionId) => SessionSnapshot | null;
    resume: (sessionId: SessionId) => Promise<SessionSnapshot | null>;
    cancel: (sessionId: SessionId) => SessionSnapshot | null;
    amend: (sessionId: SessionId, text: string) => Promise<boolean>;
}>;

export const createWorkbenchSessionRelay = (options: Readonly<{
    manager: WorkbenchSessionPort;
    chat: ChatService;
    entityService?: WorkbenchEntityService;
    currentTabName?: () => string | undefined;
    now: () => number;
}>): WorkbenchSessionRelay => {
    const {manager, chat, now} = options;
    const sessionChats = new Map<string, WorkbenchSessionLink>();
    const actionEntityRefs = new Map<string, ReturnType<WorkbenchEntityService['register']>>();
    const activeThinkingBlocks = new Map<string, string>();
    const sessionToolCalls = new Map<string, ToolCallPresentation>();

    for (const link of chat.sessionLinks()) {
        if (link.assistantStatus !== 'streaming') {continue;}
        sessionChats.set(link.sessionId, {
            chatId: link.chatId,
            branchId: link.branchId,
            messageId: link.assistantMessageId,
            turnId: link.turnId,
        });
    }

    manager.subscribeActivity((sessionId, event) => {
        const linked = sessionChats.get(sessionId);
        if (!linked) {return;}
        if (event.kind === 'assistant_output') {
            if (event.text) {chat.streamAssistant(linked.chatId, linked.messageId, event.text, linked.branchId);}
            return;
        }
        if (event.kind === 'assistant_thinking_started') {
            const blockId = `thinking:${sessionId}:${crypto.randomUUID()}`;
            activeThinkingBlocks.set(sessionId, blockId);
            chat.beginThinking(linked.chatId, blockId, now(), linked.branchId);
            return;
        }
        if (event.kind === 'assistant_thinking_output') {
            let blockId = activeThinkingBlocks.get(sessionId);
            if (!blockId) {
                blockId = `thinking:${sessionId}:${crypto.randomUUID()}`;
                activeThinkingBlocks.set(sessionId, blockId);
                chat.beginThinking(linked.chatId, blockId, now(), linked.branchId);
            }
            if (event.text) {chat.streamThinking(linked.chatId, blockId, event.text, linked.branchId);}
            return;
        }
        if (event.kind === 'assistant_thinking_end') {
            const blockId = activeThinkingBlocks.get(sessionId);
            if (blockId) {
                chat.endThinking(linked.chatId, blockId, now(), linked.branchId);
                activeThinkingBlocks.delete(sessionId);
            }
            return;
        }
        if (event.kind === 'tool_started') {
            const key = `${sessionId}:${event.toolCallId}`;
            const call = presentToolStart(event);
            sessionToolCalls.set(key, call);
            chat.addToolCall(linked.chatId, `tool:${key}`, call, event.startedAt, linked.branchId);
            chat.addToolOutput(
                linked.chatId,
                `output:${key}`,
                presentToolOutput(event.toolCallId, event.toolName, 'pending'),
                event.startedAt,
                linked.branchId,
            );
            return;
        }
        if (event.kind === 'tool_output_update') {
            const key = `${sessionId}:${event.toolCallId}`;
            chat.updateToolOutput(
                linked.chatId,
                `output:${key}`,
                presentToolOutput(event.toolCallId, event.toolName, 'streaming'),
                now(),
                linked.branchId,
            );
            return;
        }
        if (event.kind === 'tool_finished') {
            const key = `${sessionId}:${event.toolCallId}`;
            const existing = sessionToolCalls.get(key);
            const call = existing ?? presentToolStart({...event, args: undefined});
            const finished = presentToolFinish(call, event.isError);
            if (existing) {
                chat.updateToolCall(linked.chatId, `tool:${key}`, finished, now(), linked.branchId);
            } else {
                chat.addToolCall(linked.chatId, `tool:${key}`, finished, now(), linked.branchId);
            }
            chat.updateToolOutput(
                linked.chatId,
                `output:${key}`,
                presentToolOutput(event.toolCallId, event.toolName, event.isError ? 'failed' : 'complete'),
                now(),
                linked.branchId,
            );
            sessionToolCalls.delete(key);
            return;
        }

        const actionKey = `${sessionId}:${event.action.presentationActionId}`;
        let entityRef = actionEntityRefs.get(actionKey);
        if (!entityRef && event.action.entityBinding && options.entityService) {
            const tabName = options.currentTabName?.();
            entityRef = options.entityService.register({
                ...event.action.entityBinding,
                ...(tabName ? {tabName} : {}),
            });
            actionEntityRefs.set(actionKey, entityRef);
        }
        const {entityBinding: _entityBinding, ...publicAction} = event.action;
        chat.upsertBrowserAction(linked.chatId, {
            ...publicAction,
            ...(entityRef ? {
                entityRef: {
                    entityId: entityRef.entityId,
                    label: entityRef.label,
                    kind: entityRef.kind,
                    ...(entityRef.pageOrTab ? {pageOrTab: entityRef.pageOrTab} : {}),
                    ...(entityRef.revealTarget ? {revealTarget: entityRef.revealTarget} : {}),
                    resolvable: entityRef.resolvable,
                },
            } : {}),
            presentationActionId: actionKey,
        }, now(), linked.branchId);
    });

    const controlState = (sessionId: string): ChatTurnControlState | null => {
        const status = manager.status(sessionId);
        return status ? {sessionId, state: status.state, resumable: status.resumable} : null;
    };

    const reconcile = (): void => {
        for (const [sessionId, linked] of sessionChats) {
            const status = manager.status(sessionId);
            if (status?.state === 'running' || status?.state === 'paused') {continue;}
            activeThinkingBlocks.delete(sessionId);
            for (const key of sessionToolCalls.keys()) {
                if (key.startsWith(`${sessionId}:`)) {sessionToolCalls.delete(key);}
            }
            if (status?.state === 'completed') {
                chat.endAssistant(linked.chatId, linked.messageId, now(), linked.branchId);
            } else {
                chat.failAssistant(linked.chatId, linked.messageId, {
                    code: status?.error?.code ?? 'ERR_SESSION_NOT_FOUND',
                    message: status?.error?.message ?? 'linked Agent session is no longer available',
                }, now(), linked.branchId);
            }
            sessionChats.delete(sessionId);
        }
    };

    const activeTurnForChat = (chatId: ChatId): WorkbenchActiveSessionTurn | undefined => {
        for (const [sessionId, link] of sessionChats) {
            if (link.chatId !== chatId) {continue;}
            const state = controlState(sessionId);
            if (state) {return {sessionId, link, state};}
        }
        return undefined;
    };

    return Object.freeze({
        bind: (sessionId, link) => {sessionChats.set(sessionId, link);},
        reconcile,
        controlState,
        hasActiveTurn: (chatId) => activeTurnForChat(chatId) !== undefined,
        activeTurnForChat,
        activeTurns: () => [...sessionChats.entries()].flatMap(([sessionId, linked]) => {
            const state = controlState(sessionId);
            return state ? [{...state, chatId: linked.chatId}] : [];
        }),
    });
};
