import path from 'node:path';
import type {SessionManager} from '../../service/session/manager';
import type {AgentExecutionMode} from '../../execution/types';
import type {AgentModelSettings} from '../../model/settings';
import {createChatService, createFileSystemChatStorage, type ChatService} from '../chat';
import {createProgramDocumentService, type ProgramDocumentService} from '../program';
import {createAutomationRunCoordinator, type AutomationRunCoordinator} from '../run';
import type {WorkbenchFacade, WorkbenchSnapshot, ChatAppendInput, ChatAppendResult, ChatTurnControlState} from './contracts';

export type WorkbenchFacadeOptions = Readonly<{
    workspace: string;
    manager: SessionManager;
    dataDir?: string;
    defaults?: Readonly<{provider: string; model: string; executionMode?: AgentExecutionMode}>;
    modelConfigured?: () => boolean;
    modelSettings?: AgentModelSettings;
    activateTaskTab?: (tabName: string) => boolean;
    resolveProgramServices?: () => Readonly<{
        workflow: Parameters<typeof createProgramDocumentService>[0]['workflow'];
        checkpointProvider: Parameters<typeof createProgramDocumentService>[0]['checkpointProvider'];
        entityRulesResolver?: Parameters<typeof createProgramDocumentService>[0]['entityRulesResolver'];
    }>;
    now?: () => number;
}>;

export const createWorkbenchFacade = (options: WorkbenchFacadeOptions): WorkbenchFacade => {
    const now = options.now ?? Date.now;
    const chat: ChatService = createChatService({
        ...(options.dataDir ? {storage: createFileSystemChatStorage({dataDir: path.join(options.dataDir, 'workspaces', encodeURIComponent(options.workspace), 'chat')})} : {}),
        now,
        defaultTitle: 'Chat',
    });
    let programs: ProgramDocumentService | undefined;
    const openProgramIds = new Set<string>();
    const programService = (): ProgramDocumentService => {
        if (programs) {return programs;}
        if (!options.resolveProgramServices) {throw new Error('program document service is unavailable');}
        programs = createProgramDocumentService(options.resolveProgramServices());
        return programs;
    };
    const runs: AutomationRunCoordinator = createAutomationRunCoordinator({now});
    const runIds = new Set<string>();
    const sessionChats = new Map<string, {chatId: string; messageId: string}>();
    for (const link of chat.sessionLinks()) {
        if (link.assistantStatus === 'streaming') {
            sessionChats.set(link.sessionId, {chatId: link.chatId, messageId: link.assistantMessageId});
        }
    }
    options.manager.subscribeActivity((sessionId, event) => {
        const linked = sessionChats.get(sessionId);
        if (!linked || event.kind !== 'assistant_output') {return;}
        if (event.text) {chat.streamAssistant(linked.chatId, linked.messageId, event.text);}
    });

    /** Reconcile durable Chat turns with the authoritative SessionManager only
     * when the Workbench is observed or controlled. No per-turn polling timer. */
    const reconcileSessions = (): void => {
        for (const [sessionId, linked] of sessionChats) {
            const status = options.manager.status(sessionId);
            if (status?.state === 'running' || status?.state === 'paused') {continue;}
            if (status?.state === 'completed') {
                chat.endAssistant(linked.chatId, linked.messageId, now());
            } else {
                chat.failAssistant(linked.chatId, linked.messageId, {
                    code: status?.error?.code ?? 'ERR_SESSION_NOT_FOUND',
                    message: status?.error?.message ?? 'linked Agent session is no longer available',
                }, now());
            }
            sessionChats.delete(sessionId);
        }
    };

    const controlState = (sessionId: string): ChatTurnControlState | null => {
        const status = options.manager.status(sessionId);
        return status ? {sessionId, state: status.state, resumable: status.resumable} : null;
    };

    const requireChat = (chatId: string) => {
        const value = chat.get(chatId);
        if (!value) {throw new Error(`chat not found: ${chatId}`);}
        return value;
    };
    if (chat.list().length === 0) {
        chat.create({chatId: 'default', title: 'Chat'});
    }
    const appendUser = (input: ChatAppendInput): ChatAppendResult => {
        reconcileSessions();
        const text = input.text.trim();
        if (!text) {throw new Error('chat text must not be empty');}
        requireChat(input.chatId);
        if (input.tabName && options.activateTaskTab && !options.activateTaskTab(input.tabName)) {
            throw new Error('the page that started this chat turn is no longer available');
        }
        const configured = options.modelSettings?.defaults();
        const defaults = configured ?? options.defaults;
        if (!defaults?.provider || !defaults.model) {throw new Error('provider/model defaults are not configured');}
        const session = options.manager.start({prompt: text, provider: defaults.provider, model: defaults.model, ...(options.defaults?.executionMode ? {executionMode: options.defaults.executionMode} : {})});
        try {
            const turn = chat.appendUserMessage(input.chatId, {text, sessionId: session.sessionId});
            const assistantMessageId = chat.beginAssistant(input.chatId, now(), turn.assistantMessageId);
            sessionChats.set(session.sessionId, {chatId: input.chatId, messageId: assistantMessageId});
            return {chat: requireChat(input.chatId), turn, assistantMessageId, sessionId: session.sessionId};
        } catch (error) {
            options.manager.cancel(session.sessionId);
            throw error;
        }
    };
    return {
        snapshot: (): WorkbenchSnapshot => {
            reconcileSessions();
            const chats = chat.list();
            return Object.freeze({
                workspace: options.workspace,
                modelConfigured: options.modelConfigured?.() ?? Boolean(options.defaults?.provider && options.defaults.model),
                ...(chats[0] ? {defaultChatId: chats[0]} : {}),
                chats,
                programs: options.resolveProgramServices ? programService().list() : [],
                openPrograms: [...openProgramIds].flatMap((id) => {
                    try {return [programService().read(id)];} catch {return [];}
                }),
                activeTurns: [...sessionChats.entries()].flatMap(([sessionId, linked]) => {
                    const state = controlState(sessionId);
                    return state ? [{...state, chatId: linked.chatId}] : [];
                }),
                runs: [...runIds].flatMap((id) => {
                    const run = runs.read(id);
                    return run ? [run] : [];
                }),
                connection: 'connected',
            });
        },
        chatOpen: (chatId) => {reconcileSessions(); return requireChat(chatId);},
        chatCreate: (title) => chat.create({title}),
        chatGet: (chatId) => {reconcileSessions(); return requireChat(chatId);},
        chatAppendUser: appendUser,
        pauseTurn: (sessionId) => {options.manager.pause(sessionId); reconcileSessions(); return controlState(sessionId);},
        resumeTurn: async (sessionId) => {await options.manager.resume(sessionId); reconcileSessions(); return controlState(sessionId);},
        stopTurn: (sessionId) => {options.manager.cancel(sessionId); reconcileSessions(); return controlState(sessionId);},
        runGet: (runId) => runs.read(runId),
        runEvents: (runId) => runs.events(runId),
        programList: () => programService().list(),
        programOpen: (name) => {const doc = programService().open(name); openProgramIds.add(doc.documentId); return doc;},
        programCreate: (input) => {const doc = programService().create(input); openProgramIds.add(doc.documentId); return doc;},
        programUpdateDraft: (id, source) => programService().updateDraft(id, source),
        programValidate: (id) => programService().validate(id),
        programSave: (id, expectedRevision) => programService().save(id, expectedRevision === undefined ? {} : {expectedRevision}),
        programReload: (id) => programService().reload(id),
        programClose: (id, discardChanges) => {const result = programService().close(id, {discardChanges}); if (result.ok) {openProgramIds.delete(id);} return result;},
    };
};
