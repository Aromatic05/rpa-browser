import path from 'node:path';
import type {SessionManager} from '../../service/session/manager';
import type {AgentExecutionMode} from '../../execution/types';
import type {AgentModelSettings} from '../../model/settings';
import type {AgentModelRuntime} from '../../model/runtime';
import {createChatService, createFileSystemChatStorage, type ChatService} from '../chat';
import {createProgramDocumentService, type ProgramDocumentService} from '../program';
import {createAutomationRunCoordinator, type AutomationRunCoordinator} from '../run';
import type {SavedAutomationRunService} from '../run/runtime';
import type {WorkbenchEntityService} from '../entity';
import {createBuildAuthoringService, type BuildAuthoringService} from '../authoring';
import type {BuildApplyInput, BuildApplyResult, WorkbenchFacade, WorkbenchSnapshot, ChatAppendInput, ChatAppendResult, ChatTurnControlState} from './contracts';

export type WorkbenchFacadeOptions = Readonly<{
    workspace: string;
    manager: SessionManager;
    dataDir?: string;
    defaults?: Readonly<{provider: string; model: string; executionMode?: AgentExecutionMode}>;
    modelConfigured?: () => boolean;
    modelSettings?: AgentModelSettings;
    modelRuntime?: AgentModelRuntime;
    activateTaskTab?: (tabName: string) => boolean;
    currentTabName?: () => string | undefined;
    entityService?: WorkbenchEntityService;
    runService?: SavedAutomationRunService;
    programDocuments?: ProgramDocumentService;
    buildAuthoringService?: BuildAuthoringService;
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
    let programs: ProgramDocumentService | undefined = options.programDocuments;
    const openProgramIds = new Set<string>();
    const programService = (): ProgramDocumentService => {
        if (programs) {return programs;}
        if (!options.resolveProgramServices) {throw new Error('program document service is unavailable');}
        programs = createProgramDocumentService(options.resolveProgramServices());
        return programs;
    };
    const programsAvailable = (): boolean => Boolean(options.programDocuments || options.resolveProgramServices);
    let buildAuthoring: BuildAuthoringService | undefined = options.buildAuthoringService;
    const buildService = (): BuildAuthoringService => {
        if (buildAuthoring) {return buildAuthoring;}
        const modelRuntime = options.modelSettings?.runtime ?? options.modelRuntime;
        buildAuthoring = createBuildAuthoringService({
            ...(modelRuntime ? {modelRuntime} : {}),
            validateSource: (source, programName) => {
                const validation = programService().validateSource(source, programName);
                return {
                    valid: validation.valid,
                    diagnostics: validation.diagnostics.map((diagnostic) => ({
                        code: diagnostic.code,
                        message: diagnostic.message,
                    })),
                };
            },
        });
        return buildAuthoring;
    };
    const activeBuildChats = new Set<string>();
    const fallbackRuns: AutomationRunCoordinator = createAutomationRunCoordinator({now});
    const runIds = new Set<string>();
    const runGet = (runId: string) => options.runService?.get(runId) ?? fallbackRuns.read(runId);
    const runEvents = (runId: string) => options.runService?.events(runId) ?? fallbackRuns.events(runId);
    const sessionChats = new Map<string, {chatId: string; messageId: string}>();
    for (const link of chat.sessionLinks()) {
        if (link.assistantStatus === 'streaming') {
            sessionChats.set(link.sessionId, {chatId: link.chatId, messageId: link.assistantMessageId});
        }
    }
    options.manager.subscribeActivity((sessionId, event) => {
        const linked = sessionChats.get(sessionId);
        if (!linked) {return;}
        if (event.kind === 'assistant_output') {
            if (event.text) {chat.streamAssistant(linked.chatId, linked.messageId, event.text);}
            return;
        }
        if (event.kind === 'browser_action') {
            const entityRef = event.action.entityBinding && options.entityService
                ? options.entityService.register({
                    ...event.action.entityBinding,
                    ...(options.currentTabName?.() ? {tabName: options.currentTabName()} : {}),
                })
                : undefined;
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
                // Step ids are stable only inside one Agent session. Prefix the
                // session so separate turns never coalesce into one Chat block.
                presentationActionId: `${sessionId}:${event.action.presentationActionId}`,
            }, now());
        }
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
    const applyBuild = async (input: BuildApplyInput): Promise<BuildApplyResult> => {
        reconcileSessions();
        const instruction = input.instruction.trim();
        if (!instruction) {throw new Error('build instruction must not be empty');}
        requireChat(input.chatId);
        if (activeBuildChats.has(input.chatId)) {
            const error = new Error('this Chat already has an active Build authoring turn') as Error & {code: string};
            error.code = 'ERR_BUILD_CONFLICT';
            throw error;
        }
        const configured = options.modelSettings?.defaults();
        const defaults = configured ?? options.defaults;
        if (!defaults?.provider || !defaults.model) {throw new Error('provider/model defaults are not configured');}

        const turn = chat.appendUserMessage(input.chatId, {text: instruction});
        const assistantMessageId = chat.beginAssistant(input.chatId, now(), turn.assistantMessageId);
        activeBuildChats.add(input.chatId);
        try {
            const authored = await buildService().author({
                currentSource: input.source,
                instruction,
                provider: defaults.provider,
                model: defaults.model,
                ...(input.programName ? {programName: input.programName} : {}),
            });
            const changed = authored.source !== input.source;
            if (changed) {
                chat.addProgramChange(input.chatId, {
                    assetKind: 'automation',
                    ...(input.programName ? {assetName: input.programName} : {}),
                    summary: authored.semanticChangeSummary,
                    at: now(),
                });
            }
            chat.streamAssistant(input.chatId, assistantMessageId, authored.semanticChangeSummary);
            chat.endAssistant(input.chatId, assistantMessageId, now());
            return {
                chat: requireChat(input.chatId),
                turn,
                assistantMessageId,
                source: authored.source,
                semanticChangeSummary: authored.semanticChangeSummary,
                changed,
            };
        } catch (error) {
            chat.failAssistant(input.chatId, assistantMessageId, {
                code: error instanceof Error && typeof (error as Error & {code?: unknown}).code === 'string'
                    ? (error as Error & {code: string}).code
                    : 'ERR_BUILD_FAILED',
                message: error instanceof Error ? error.message : String(error),
            }, now());
            throw error;
        } finally {
            activeBuildChats.delete(input.chatId);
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
                programs: programsAvailable() ? programService().list() : [],
                openPrograms: [...openProgramIds].flatMap((id) => {
                    try {return [programService().read(id)];} catch {return [];}
                }),
                activeTurns: [...sessionChats.entries()].flatMap(([sessionId, linked]) => {
                    const state = controlState(sessionId);
                    return state ? [{...state, chatId: linked.chatId}] : [];
                }),
                runs: [...runIds].flatMap((id) => {
                    const run = runGet(id);
                    return run ? [run] : [];
                }),
                connection: 'connected',
            });
        },
        chatOpen: (chatId) => {reconcileSessions(); return requireChat(chatId);},
        chatCreate: (title) => chat.create({title}),
        chatGet: (chatId) => {reconcileSessions(); return requireChat(chatId);},
        chatAppendUser: appendUser,
        buildApply: applyBuild,
        pauseTurn: (sessionId) => {options.manager.pause(sessionId); reconcileSessions(); return controlState(sessionId);},
        resumeTurn: async (sessionId) => {await options.manager.resume(sessionId); reconcileSessions(); return controlState(sessionId);},
        stopTurn: (sessionId) => {options.manager.cancel(sessionId); reconcileSessions(); return controlState(sessionId);},
        runStart: async (input) => {
            if (!options.runService) {throw new Error('saved Automation Run service is unavailable');}
            const result = await options.runService.start(input);
            if (result.status === 'started') {runIds.add(result.run.runId);}
            return result;
        },
        runGet,
        runEvents,
        runPause: async (runId) => {
            if (!options.runService) {return {ok: false, run: runGet(runId), reason: 'run service unavailable'};}
            return await options.runService.pause(runId);
        },
        runResume: async (runId) => {
            if (!options.runService) {return {ok: false, run: runGet(runId), reason: 'run service unavailable'};}
            return await options.runService.resume(runId);
        },
        runStop: async (runId, reason) => {
            if (!options.runService) {return {ok: false, run: runGet(runId), reason: 'run service unavailable'};}
            return await options.runService.stop(runId, reason);
        },
        programList: () => programService().list(),
        programOpen: (name) => {const doc = programService().open(name); openProgramIds.add(doc.documentId); return doc;},
        programCreate: (input) => {const doc = programService().create(input); openProgramIds.add(doc.documentId); return doc;},
        programUpdateDraft: (id, source) => programService().updateDraft(id, source),
        programValidate: (id) => programService().validate(id),
        programValidateSource: (source, programName) => programService().validateSource(source, programName),
        programSave: (id, expectedRevision) => programService().save(id, expectedRevision === undefined ? {} : {expectedRevision}),
        programReload: (id) => programService().reload(id),
        programClose: (id, discardChanges) => {const result = programService().close(id, {discardChanges}); if (result.ok) {openProgramIds.delete(id);} return result;},
        entityReveal: async (revealTarget, mode, highlightMs) => {
            if (!options.entityService) {throw new Error('entity reveal service is unavailable');}
            return await options.entityService.reveal(revealTarget, mode, highlightMs);
        },
    };
};
