import crypto from 'node:crypto';
import path from 'node:path';
import type {SessionManager} from '../../service/session/manager';
import type {AgentExecutionMode} from '../../execution/types';
import type {AgentModelSettings} from '../../model/settings';
import type {AgentModelRuntime} from '../../model/runtime';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import type {KnowledgeSeamDeps} from '../../execution/knowledge';
import {
    MAIN_CHAT_BRANCH_ID,
    createChatService,
    createFileSystemChatStorage,
    normalizeChatAttachments,
    presentToolFinish,
    presentToolOutput,
    presentToolStart,
    type BranchId,
    type ChatService,
    type ToolCallPresentation,
} from '../chat';
import type {AgentConversationStore} from '../../conversation';
import {createProgramDocumentService, createUntitledProgramDraftService, type ProgramDocumentService} from '../program';
import {createAutomationRunCoordinator, type AutomationRunCoordinator} from '../run';
import type {SavedAutomationRunService} from '../run/runtime';
import type {WorkbenchEntityService} from '../entity';
import type {WorkbenchResourceService} from '../resource';
import {createBuildAuthoringService, type BuildAuthoringService} from '../authoring';
import type {BuildProposeInput, BuildProposeResult, WorkbenchFacade, WorkbenchSnapshot, ChatAppendInput, ChatAppendResult, ChatBranchInput, ChatEditInput, ChatRegenerateInput, ChatTurnControlState} from './contracts';

export type WorkbenchFacadeOptions = Readonly<{
    workspace: string;
    manager: SessionManager;
    dataDir?: string;
    defaults?: Readonly<{provider: string; model: string; executionMode?: AgentExecutionMode}>;
    modelConfigured?: () => boolean;
    modelSettings?: AgentModelSettings;
    modelRuntime?: AgentModelRuntime;
    conversationStore?: AgentConversationStore;
    buildReadTools?: readonly AgentTool[];
    buildKnowledge?: KnowledgeSeamDeps;
    activateTaskTab?: (tabName: string) => boolean;
    currentTabName?: () => string | undefined;
    entityService?: WorkbenchEntityService;
    runService?: SavedAutomationRunService;
    programDocuments?: ProgramDocumentService;
    resourceService?: WorkbenchResourceService;
    resolveResourceService?: () => WorkbenchResourceService;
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
    chat.recoverInterruptedUnboundAssistants();
    let programs: ProgramDocumentService | undefined = options.programDocuments;
    const openProgramIds = new Set<string>();
    const programService = (): ProgramDocumentService => {
        if (programs) {return programs;}
        if (!options.resolveProgramServices) {throw new Error('program document service is unavailable');}
        programs = createProgramDocumentService({
            ...options.resolveProgramServices(),
            ...(options.dataDir ? {dataDir: options.dataDir} : {}),
        });
        return programs;
    };
    const programsAvailable = (): boolean => Boolean(options.programDocuments || options.resolveProgramServices);
    const untitledProgramDraft = createUntitledProgramDraftService({
        workspace: options.workspace,
        ...(options.dataDir ? {dataDir: options.dataDir} : {}),
        now,
    });
    let resources: WorkbenchResourceService | undefined = options.resourceService;
    const resourceService = (): WorkbenchResourceService => {
        if (resources) {return resources;}
        if (!options.resolveResourceService) {throw new Error('resource document service is unavailable');}
        resources = options.resolveResourceService();
        return resources;
    };
    let buildAuthoring: BuildAuthoringService | undefined = options.buildAuthoringService;
    const buildService = (): BuildAuthoringService => {
        if (buildAuthoring) {return buildAuthoring;}
        const modelRuntime = options.modelSettings?.runtime ?? options.modelRuntime;
        buildAuthoring = createBuildAuthoringService({
            ...(modelRuntime ? {modelRuntime} : {}),
            ...(options.conversationStore ? {conversationStore: options.conversationStore} : {}),
            readTools: options.buildReadTools,
            knowledge: options.buildKnowledge,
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
    const buildProposals = new Map<string, Readonly<{chatId: string; branchId: BranchId; assistantMessageId: string; programName?: string; summary: string; changed: boolean}>>();
    const fallbackRuns: AutomationRunCoordinator = createAutomationRunCoordinator({now});
    const runGet = (runId: string) => options.runService?.get(runId) ?? fallbackRuns.read(runId);
    const runEvents = (runId: string) => options.runService?.events(runId) ?? fallbackRuns.events(runId);
    const runList = () => options.runService?.list() ?? fallbackRuns.list();
    const sessionChats = new Map<string, {chatId: string; branchId: BranchId; messageId: string; turnId: string}>();
    const actionEntityRefs = new Map<string, ReturnType<NonNullable<WorkbenchFacadeOptions['entityService']>['register']>>();
    const activeThinkingBlocks = new Map<string, string>();
    const sessionToolCalls = new Map<string, ToolCallPresentation>();
    for (const link of chat.sessionLinks()) {
        if (link.assistantStatus === 'streaming') {
            sessionChats.set(link.sessionId, {chatId: link.chatId, branchId: link.branchId, messageId: link.assistantMessageId, turnId: link.turnId});
        }
    }
    options.manager.subscribeActivity((sessionId, event) => {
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
            // Step ids are stable only inside one Agent session. Prefix the
            // session so separate turns never coalesce into one Chat block.
            presentationActionId: actionKey,
        }, now(), linked.branchId);
    });

    /** Reconcile durable Chat turns with the authoritative SessionManager only
     * when the Workbench is observed or controlled. No per-turn polling timer. */
    const reconcileSessions = (): void => {
        for (const [sessionId, linked] of sessionChats) {
            const status = options.manager.status(sessionId);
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

    const controlState = (sessionId: string): ChatTurnControlState | null => {
        const status = options.manager.status(sessionId);
        return status ? {sessionId, state: status.state, resumable: status.resumable} : null;
    };

    const requireChat = (chatId: string) => {
        const value = chat.get(chatId);
        if (!value) {throw new Error(`chat not found: ${chatId}`);}
        return value;
    };
    const conversationIdFor = (chatId: string, branchId: BranchId): string =>
        branchId === MAIN_CHAT_BRANCH_ID ? chatId : `${chatId}:branch:${branchId}`;
    const hasActiveAgentTurn = (chatId: string): boolean =>
        [...sessionChats.entries()].some(([sessionId, linked]) =>
            linked.chatId === chatId && controlState(sessionId) !== null);
    const requireIdleChat = (chatId: string): void => {
        reconcileSessions();
        if (hasActiveAgentTurn(chatId) || activeBuildChats.has(chatId)) {
            const error = new Error('Chat history cannot branch while an execution or Build turn is active') as Error & {code: string};
            error.code = 'ERR_CHAT_BRANCH_ACTIVE';
            throw error;
        }
    };
    const userInputForTurn = (chatId: string, turnId: string) => {
        const document = requireChat(chatId);
        const turn = document.turns.find((candidate) => candidate.turnId === turnId);
        if (!turn) {throw new Error(`chat turn not found: ${turnId}`);}
        const user = document.blocks.find((block) => block.blockId === turn.userMessageId);
        if (user?.kind !== 'user_message') {throw new Error(`chat user message not found for turn: ${turnId}`);}
        return Object.freeze({
            text: user.text,
            attachments: chat.userAttachments(chatId, turn.userMessageId),
        });
    };
    const forkBranch = async (input: ChatBranchInput, keepSelectedTurn: boolean) => {
        requireIdleChat(input.chatId);
        const conversations = options.conversationStore;
        if (!conversations) {throw new Error('agent conversation store is unavailable');}
        const document = requireChat(input.chatId);
        const turnIndex = document.turns.findIndex((turn) => turn.turnId === input.turnId);
        if (turnIndex < 0) {throw new Error(`chat turn not found: ${input.turnId}`);}
        const keepCount = keepSelectedTurn ? turnIndex + 1 : turnIndex;
        const nextTurn = document.turns.at(keepCount);
        const prefixTurns = document.turns.slice(0, keepCount).map((turn) => {
            const user = document.blocks.find((block) => block.blockId === turn.userMessageId);
            if (user?.kind !== 'user_message') {throw new Error(`chat user message not found for turn: ${turn.turnId}`);}
            return Object.freeze({
                turnId: turn.turnId,
                userMessageId: turn.userMessageId,
                assistantMessageId: turn.assistantMessageId,
                createdAt: user.createdAt,
            });
        });
        const blockEnd = nextTurn === undefined
            ? document.blocks.length
            : document.blocks.findIndex((block) => block.blockId === nextTurn.userMessageId);
        if (blockEnd < 0) {throw new Error(`chat branch boundary block not found: ${nextTurn?.userMessageId ?? ''}`);}
        const branchId = crypto.randomUUID();
        await conversations.fork({
            sourceConversationId: conversationIdFor(input.chatId, document.activeBranchId),
            targetConversationId: conversationIdFor(input.chatId, branchId),
            ...(keepSelectedTurn
                ? {throughTurnId: input.turnId}
                : {beforeTurnId: input.turnId}),
        });
        return chat.createBranch(input.chatId, {
            branchId,
            parentBranchId: document.activeBranchId,
            forkedFromTurnId: input.turnId,
            turns: prefixTurns,
            blocks: document.blocks.slice(0, blockEnd),
            createdAt: now(),
        });
    };
    if (chat.list().length === 0) {
        chat.create({chatId: 'default', title: 'Chat'});
    }
    const appendUser = (input: ChatAppendInput): ChatAppendResult => {
        reconcileSessions();
        const text = input.text.trim();
        const attachments = normalizeChatAttachments(input.attachments);
        if (!text && attachments.length === 0) {throw new Error('chat message must include text or an attachment');}
        const document = requireChat(input.chatId);
        if (hasActiveAgentTurn(input.chatId) || activeBuildChats.has(input.chatId)) {
            const error = new Error('this Chat already has an active turn') as Error & {code: string};
            error.code = 'ERR_CHAT_ACTIVE';
            throw error;
        }
        if (input.tabName && options.activateTaskTab && !options.activateTaskTab(input.tabName)) {
            throw new Error('the page that started this chat turn is no longer available');
        }
        const configured = options.modelSettings?.defaults();
        const defaults = configured ?? options.defaults;
        if (!defaults?.provider || !defaults.model) {throw new Error('provider/model defaults are not configured');}
        const turnId = crypto.randomUUID();
        const branchId = document.activeBranchId;
        const session = options.manager.start({
            prompt: text,
            ...(attachments.length ? {attachments: structuredClone(attachments)} : {}),
            conversationId: conversationIdFor(input.chatId, branchId),
            conversationTurnId: turnId,
            provider: defaults.provider,
            model: defaults.model,
            ...(options.defaults?.executionMode ? {executionMode: options.defaults.executionMode} : {}),
        });
        try {
            const turn = chat.appendUserMessage(input.chatId, {
                text,
                ...(attachments.length ? {attachments: structuredClone(attachments)} : {}),
                branchId,
                turnId,
                sessionId: session.sessionId,
            });
            const assistantMessageId = chat.beginAssistant(input.chatId, now(), turn.assistantMessageId, branchId);
            sessionChats.set(session.sessionId, {chatId: input.chatId, branchId, messageId: assistantMessageId, turnId: turn.turnId});
            return {chat: requireChat(input.chatId), turn, assistantMessageId, sessionId: session.sessionId};
        } catch (error) {
            options.manager.cancel(session.sessionId);
            throw error;
        }
    };
    const proposeBuild = async (input: BuildProposeInput): Promise<BuildProposeResult> => {
        reconcileSessions();
        const instruction = input.instruction.trim();
        if (!instruction) {throw new Error('build instruction must not be empty');}
        const document = requireChat(input.chatId);
        if (hasActiveAgentTurn(input.chatId) || activeBuildChats.has(input.chatId)) {
            const error = new Error('this Chat already has an active Build authoring turn') as Error & {code: string};
            error.code = 'ERR_BUILD_CONFLICT';
            throw error;
        }
        const configured = options.modelSettings?.defaults();
        const defaults = configured ?? options.defaults;
        if (!defaults?.provider || !defaults.model) {throw new Error('provider/model defaults are not configured');}

        const branchId = document.activeBranchId;
        const turnId = crypto.randomUUID();
        const turn = chat.appendUserMessage(input.chatId, {text: instruction, branchId, turnId});
        const assistantMessageId = chat.beginAssistant(input.chatId, now(), turn.assistantMessageId, branchId);
        activeBuildChats.add(input.chatId);
        try {
            const authored = await buildService().author({
                currentSource: input.source,
                instruction,
                provider: defaults.provider,
                model: defaults.model,
                conversationId: conversationIdFor(input.chatId, branchId),
                conversationTurnId: turnId,
                ...(input.programName ? {programName: input.programName} : {}),
            });
            const changed = authored.source !== input.source;
            const proposalId = crypto.randomUUID();
            buildProposals.set(proposalId, Object.freeze({
                chatId: input.chatId,
                branchId,
                assistantMessageId,
                ...(input.programName ? {programName: input.programName} : {}),
                summary: authored.semanticChangeSummary,
                changed,
            }));
            return {
                chat: requireChat(input.chatId),
                turn,
                assistantMessageId,
                proposalId,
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
            }, now(), branchId);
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
                runs: runList(),
                connection: 'connected',
            });
        },
        chatOpen: (chatId) => {reconcileSessions(); return requireChat(chatId);},
        chatCreate: (title) => chat.create({title}),
        chatRename: (chatId, title) => chat.rename(chatId, title),
        chatArchive: (chatId) => {
            reconcileSessions();
            if (chat.list().length <= 1) {return false;}
            const active = [...sessionChats.entries()].some(([sessionId, linked]) =>
                linked.chatId === chatId && controlState(sessionId) !== null);
            if (active) {return false;}
            chat.archive(chatId);
            return true;
        },
        chatGet: (chatId) => {reconcileSessions(); return requireChat(chatId);},
        chatAppendUser: appendUser,
        chatAmend: async (input) => {
            reconcileSessions();
            const text = input.text.trim();
            if (!text) {return {ok: false, reason: 'rejected'};}
            const active = [...sessionChats.entries()].find(([sessionId, linked]) =>
                linked.chatId === input.chatId && controlState(sessionId) !== null);
            if (!active) {return {ok: false, reason: 'no_active_turn'};}
            const [sessionId, linked] = active;
            const state = controlState(sessionId);
            if (state?.state !== 'running') {return {ok: false, reason: 'not_running'};}
            const accepted = await options.manager.amend(sessionId, text);
            if (!accepted) {return {ok: false, reason: 'rejected'};}
            chat.appendUserAmendment(input.chatId, {
                turnId: linked.turnId,
                branchId: linked.branchId,
                text,
                createdAt: now(),
            });
            return {ok: true, sessionId, chat: requireChat(input.chatId)};
        },
        chatBranch: async (input) => await forkBranch(input, true),
        chatSelectBranch: (chatId, branchId) => {
            requireIdleChat(chatId);
            return chat.selectBranch(chatId, branchId);
        },
        chatEditUser: async (input: ChatEditInput) => {
            const text = input.text.trim();
            const previous = userInputForTurn(input.chatId, input.turnId);
            if (!text && previous.attachments.length === 0) {throw new Error('chat message must include text or an attachment');}
            await forkBranch({chatId: input.chatId, turnId: input.turnId}, false);
            return appendUser({
                chatId: input.chatId,
                text,
                ...(previous.attachments.length ? {attachments: previous.attachments} : {}),
                ...(input.tabName === undefined ? {} : {tabName: input.tabName}),
            });
        },
        chatRegenerate: async (input: ChatRegenerateInput) => {
            const previous = userInputForTurn(input.chatId, input.turnId);
            await forkBranch({chatId: input.chatId, turnId: input.turnId}, false);
            return appendUser({
                chatId: input.chatId,
                text: previous.text,
                ...(previous.attachments.length ? {attachments: previous.attachments} : {}),
                ...(input.tabName === undefined ? {} : {tabName: input.tabName}),
            });
        },
        buildPropose: proposeBuild,
        buildCommit: (proposalId) => {
            const proposal = buildProposals.get(proposalId);
            if (!proposal) {throw new Error(`Build proposal not found: ${proposalId}`);}
            chat.streamAssistant(proposal.chatId, proposal.assistantMessageId, proposal.summary, proposal.branchId);
            chat.endAssistant(proposal.chatId, proposal.assistantMessageId, now(), proposal.branchId);
            if (proposal.changed) {
                chat.addProgramChange(proposal.chatId, {
                    assetKind: 'automation',
                    ...(proposal.programName ? {assetName: proposal.programName} : {}),
                    summary: proposal.summary,
                    at: now(),
                }, proposal.branchId);
            }
            buildProposals.delete(proposalId);
            return requireChat(proposal.chatId);
        },
        buildDiscard: (proposalId, reason) => {
            const proposal = buildProposals.get(proposalId);
            if (!proposal) {throw new Error(`Build proposal not found: ${proposalId}`);}
            chat.failAssistant(proposal.chatId, proposal.assistantMessageId, {
                code: 'ERR_BUILD_NOT_APPLIED',
                message: reason?.trim() || 'the proposed Automation source change was not applied',
            }, now(), proposal.branchId);
            buildProposals.delete(proposalId);
            return requireChat(proposal.chatId);
        },
        pauseTurn: (sessionId) => {options.manager.pause(sessionId); reconcileSessions(); return controlState(sessionId);},
        resumeTurn: async (sessionId) => {await options.manager.resume(sessionId); reconcileSessions(); return controlState(sessionId);},
        stopTurn: (sessionId) => {options.manager.cancel(sessionId); reconcileSessions(); return controlState(sessionId);},
        runStart: async (input) => {
            if (!options.runService) {throw new Error('saved Automation Run service is unavailable');}
            const result = await options.runService.start(input);
            return result;
        },
        runStartSource: async (input) => {
            if (!options.runService) {throw new Error('Automation Run service is unavailable');}
            const validation = programService().validateSource(input.source, input.automationName);
            if (!validation.valid) {
                throw new Error(validation.diagnostics[0].message);
            }
            const result = await options.runService.startFrozen(input);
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
        runStepInto: async (runId) => {
            if (!options.runService) {return {ok: false, run: runGet(runId), reason: 'run service unavailable'};}
            return await options.runService.stepInto(runId);
        },
        runStepOver: async (runId) => {
            if (!options.runService) {return {ok: false, run: runGet(runId), reason: 'run service unavailable'};}
            return await options.runService.stepOver(runId);
        },
        runStepOut: async (runId) => {
            if (!options.runService) {return {ok: false, run: runGet(runId), reason: 'run service unavailable'};}
            return await options.runService.stepOut(runId);
        },
        runRestart: async (runId) => {
            if (!options.runService) {return {ok: false, run: runGet(runId), reason: 'run service unavailable'};}
            const result = await options.runService.restart(runId);
            return result;
        },
        runStop: async (runId, reason) => {
            if (!options.runService) {return {ok: false, run: runGet(runId), reason: 'run service unavailable'};}
            return await options.runService.stop(runId, reason);
        },
        programDraftGet: () => untitledProgramDraft.read(),
        programDraftUpdate: (source) => untitledProgramDraft.update(source),
        programDraftDiscard: () => untitledProgramDraft.discard(),
        programList: () => programService().list(),
        programOpen: (name) => {const doc = programService().open(name); openProgramIds.add(doc.documentId); return doc;},
        programCreate: (input) => {const doc = programService().create(input); openProgramIds.add(doc.documentId); return doc;},
        programUpdateDraft: (id, source) => programService().updateDraft(id, source),
        programValidate: (id) => programService().validate(id),
        programValidateSource: (source, programName) => programService().validateSource(source, programName),
        programSave: (id, expectedRevision) => programService().save(id, expectedRevision === undefined ? {} : {expectedRevision}),
        programReload: (id) => programService().reload(id),
        programClose: (id, discardChanges) => {const result = programService().close(id, {discardChanges}); if (result.ok) {openProgramIds.delete(id);} return result;},
        resourceList: () => resourceService().list(),
        resourceOpen: (kind, name) => resourceService().open(kind, name),
        resourceRead: (documentId) => resourceService().read(documentId),
        resourceUpdateDraft: (documentId, source) => resourceService().updateDraft(documentId, source),
        resourceValidate: async (documentId) => await resourceService().validate(documentId),
        resourceSave: async (documentId) => await resourceService().save(documentId),
        resourceRename: (documentId, newName) => resourceService().rename(documentId, newName),
        resourceReload: (documentId) => resourceService().reload(documentId),
        resourceClose: (documentId, discardChanges) => resourceService().close(documentId, {discardChanges}),
        entityReveal: async (revealTarget, mode, highlightMs) => {
            if (!options.entityService) {throw new Error('entity reveal service is unavailable');}
            return await options.entityService.reveal(revealTarget, mode, highlightMs);
        },
    };
};
