import crypto from 'node:crypto';
import path from 'node:path';
import type {AgentExecutionMode} from '@rpa/harness/execution';
import type {AgentModelSettings} from '@rpa/harness/model';
import type {AgentModelRuntime} from '@rpa/harness/model';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import type {KnowledgeSeamDeps} from '@rpa/harness/knowledge';
import {
    MAIN_CHAT_BRANCH_ID,
    createChatService,
    createFileSystemChatStorage,
    normalizeChatAttachments,
    type BranchId,
    type ChatService,
} from '../chat';
import {createAgentConversationBranchId, type AgentConversationStore} from '@rpa/harness/conversation';
import {createProgramDocumentService, createUntitledProgramDraftService, type ProgramDocumentService} from '../program';
import {createAutomationRunCoordinator, type AutomationRunCoordinator} from '../run';
import type {SavedAutomationRunService} from '../run/runtime';
import type {WorkbenchEntityService} from '../entity';
import {createWorkbenchSessionRelay, type WorkbenchSessionPort} from './session';
import type {WorkbenchResourceService} from '../resource';
import {createBuildAuthoringService, type BuildAuthoringService} from '../authoring';
import {productFault} from '@rpa/shared/product';
import type {BuildProposeInput, BuildProposeResult, WorkbenchFacade, WorkbenchSnapshot, ChatAppendInput, ChatAppendResult, ChatBranchInput, ChatEditInput, ChatRegenerateInput, ChatTurnControlState, WorkbenchRunControlResult, WorkbenchRunHistoryPage, WorkbenchRunHistoryQuery, WorkbenchRunRestartResult, WorkbenchRunSummary} from './contracts';

export type WorkbenchFacadeOptions = Readonly<{
    workspace: string;
    manager: WorkbenchSessionPort;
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

function failDomain(code: string, message: string): never {
    throw Object.assign(new Error(message), {code});
}

export const createWorkbenchFacade = (options: WorkbenchFacadeOptions): WorkbenchFacade => {
    const now = options.now ?? Date.now;
    const unavailableRunControl = (
        run: ReturnType<WorkbenchFacade['runGet']>,
    ): Extract<WorkbenchRunControlResult, {ok: false}> => ({
        ok: false,
        run,
        fault: productFault({
            code: 'ERR_RUN_CONTROL_UNAVAILABLE',
            category: 'internal',
            message: 'Run controls are currently unavailable.',
            owner: 'run',
            retryable: true,
            suggestedActions: ['retry'],
        }),
    });
    const rejectedRunControl = (
        result: Awaited<ReturnType<SavedAutomationRunService['pause']>>,
    ): WorkbenchRunControlResult => result.ok
        ? result
        : {
            ok: false,
            run: result.run,
            fault: result.run === null
                ? productFault({
                    code: 'ERR_RUN_STALE',
                    category: 'stale',
                    message: 'This Run is no longer available. Refresh and try again.',
                    owner: 'run',
                    retryable: true,
                    suggestedActions: ['refresh'],
                })
                : productFault({
                    code: 'ERR_RUN_CONTROL_REJECTED',
                    category: 'precondition',
                    message: 'This Run control is not available in the current state.',
                    owner: 'run',
                    retryable: false,
                    suggestedActions: [],
                }),
        };
    const rejectedRunRestart = (
        result: Awaited<ReturnType<SavedAutomationRunService['restart']>>,
    ): WorkbenchRunRestartResult => result.ok
        ? result
        : {
            ok: false,
            run: result.run,
            fault: result.run === null
                ? productFault({
                    code: 'ERR_RUN_STALE',
                    category: 'stale',
                    message: 'This Run is no longer available. Refresh and try again.',
                    owner: 'run',
                    retryable: true,
                    suggestedActions: ['refresh'],
                })
                : productFault({
                    code: 'ERR_RUN_CONTROL_REJECTED',
                    category: 'precondition',
                    message: 'Restart is not available for this Run in the current state.',
                    owner: 'run',
                    retryable: false,
                    suggestedActions: [],
                }),
        };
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
        if (!options.resolveProgramServices) {failDomain('ERR_BAD_STATE', 'program document service is unavailable');}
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
        if (!options.resolveResourceService) {failDomain('ERR_BAD_STATE', 'resource document service is unavailable');}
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
                    valid: validation.executable,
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
    const isTerminalRun = (run: ReturnType<typeof runList>[number]): boolean =>
        run.status === 'completed' || run.status === 'failed' || run.status === 'stopped';
    const summarizeRun = (run: ReturnType<typeof runList>[number]): WorkbenchRunSummary => Object.freeze({
        runId: run.runId,
        automation: run.automation,
        status: run.status,
        startedAt: run.startedAt,
        ...(run.endedAt === undefined ? {} : {endedAt: run.endedAt}),
    });
    const runHistory = (query: WorkbenchRunHistoryQuery = {}): WorkbenchRunHistoryPage => {
        const limit = query.limit ?? 25;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            failDomain('ERR_BAD_ARGS', 'run history limit must be an integer between 1 and 100');
        }
        let offset = 0;
        if (query.cursor !== undefined) {
            const match = /^run-history:(\d+)$/u.exec(query.cursor);
            if (!match) {failDomain('ERR_BAD_ARGS', 'invalid run history cursor');}
            offset = Number(match[1]);
        }
        const historical = runList()
            .filter(isTerminalRun)
            .slice()
            .sort((a, b) => b.startedAt - a.startedAt || a.runId.localeCompare(b.runId));
        const items = historical.slice(offset, offset + limit).map(summarizeRun);
        const nextOffset = offset + items.length;
        return Object.freeze({
            items: Object.freeze(items),
            ...(nextOffset < historical.length ? {nextCursor: `run-history:${String(nextOffset)}`} : {}),
        });
    };
    const sessionRelay = createWorkbenchSessionRelay({
        manager: options.manager,
        chat,
        ...(options.entityService ? {entityService: options.entityService} : {}),
        ...(options.currentTabName ? {currentTabName: options.currentTabName} : {}),
        now,
    });
    const reconcileSessions = sessionRelay.reconcile;
    const controlState = sessionRelay.controlState;

    const requireChat = (chatId: string) => {
        const value = chat.get(chatId);
        if (!value) {failDomain('ERR_CHAT_NOT_FOUND', `chat not found: ${chatId}`);}
        return value;
    };
    const conversationIdFor = (chatId: string, branchId: BranchId): string =>
        branchId === MAIN_CHAT_BRANCH_ID ? chatId : createAgentConversationBranchId(chatId, branchId);
    const hasActiveAgentTurn = sessionRelay.hasActiveTurn;
    const requireIdleChat = (chatId: string): void => {
        reconcileSessions();
        if (hasActiveAgentTurn(chatId) || activeBuildChats.has(chatId)) {
            failDomain('ERR_CHAT_BRANCH_ACTIVE', 'Chat history cannot branch while an execution or Build turn is active');
        }
    };
    const userInputForTurn = (chatId: string, turnId: string) => {
        const document = requireChat(chatId);
        const turn = document.turns.find((candidate) => candidate.turnId === turnId);
        if (!turn) {failDomain('ERR_CHAT_TURN_NOT_FOUND', `chat turn not found: ${turnId}`);}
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
        if (!conversations) {failDomain('ERR_BAD_STATE', 'agent conversation store is unavailable');}
        const document = requireChat(input.chatId);
        const turnIndex = document.turns.findIndex((turn) => turn.turnId === input.turnId);
        if (turnIndex < 0) {failDomain('ERR_CHAT_TURN_NOT_FOUND', `chat turn not found: ${input.turnId}`);}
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
        if (!text && attachments.length === 0) {failDomain('ERR_CHAT_BAD_ARGS', 'chat message must include text or an attachment');}
        const document = requireChat(input.chatId);
        if (hasActiveAgentTurn(input.chatId) || activeBuildChats.has(input.chatId)) {
            failDomain('ERR_CHAT_ACTIVE', 'this Chat already has an active turn');
        }
        if (input.tabName && options.activateTaskTab && !options.activateTaskTab(input.tabName)) {
            failDomain('ERR_STALE', 'the page that started this chat turn is no longer available');
        }
        const configured = options.modelSettings?.defaults();
        const defaults = configured ?? options.defaults;
        if (!defaults?.provider || !defaults.model) {failDomain('ERR_BAD_STATE', 'provider/model defaults are not configured');}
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
            sessionRelay.bind(session.sessionId, {chatId: input.chatId, branchId, messageId: assistantMessageId, turnId: turn.turnId});
            return {chat: requireChat(input.chatId), turn, assistantMessageId, sessionId: session.sessionId};
        } catch (error) {
            options.manager.cancel(session.sessionId);
            throw error;
        }
    };
    const proposeBuild = async (input: BuildProposeInput): Promise<BuildProposeResult> => {
        reconcileSessions();
        const instruction = input.instruction.trim();
        if (!instruction) {failDomain('ERR_BUILD_BAD_ARGS', 'build instruction must not be empty');}
        const document = requireChat(input.chatId);
        if (hasActiveAgentTurn(input.chatId) || activeBuildChats.has(input.chatId)) {
            failDomain('ERR_BUILD_CONFLICT', 'this Chat already has an active Build authoring turn');
        }
        const configured = options.modelSettings?.defaults();
        const defaults = configured ?? options.defaults;
        if (!defaults?.provider || !defaults.model) {failDomain('ERR_BAD_STATE', 'provider/model defaults are not configured');}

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
            try {
                chat.failAssistant(input.chatId, assistantMessageId, {
                    code: error instanceof Error && typeof (error as Error & {code?: unknown}).code === 'string'
                        ? (error as Error & {code: string}).code
                        : 'ERR_BUILD_FAILED',
                    message: error instanceof Error ? error.message : String(error),
                }, now(), branchId);
            } finally {
                activeBuildChats.delete(input.chatId);
            }
            throw error;
        }
    };

    return {
        snapshot: (): WorkbenchSnapshot => {
            reconcileSessions();
            const chats = chat.list().map((chatId) => {
                const document = requireChat(chatId);
                return Object.freeze({
                    chatId: document.chatId,
                    title: document.title,
                    updatedAt: document.updatedAt,
                    lastSeq: document.lastSeq,
                });
            });
            return Object.freeze({
                workspace: options.workspace,
                modelConfigured: options.modelConfigured?.() ?? Boolean(options.defaults?.provider && options.defaults.model),
                ...(chats[0] ? {defaultChatId: chats[0].chatId} : {}),
                chats,
                programs: programsAvailable() ? programService().list() : [],
                openPrograms: [...openProgramIds].flatMap((id) => {
                    try {return [programService().read(id)];} catch {return [];}
                }),
                activeTurns: sessionRelay.activeTurns(),
                runs: runList().filter((run) => !isTerminalRun(run)),
                connection: 'connected',
            });
        },
        chatOpen: (chatId) => {reconcileSessions(); return requireChat(chatId);},
        chatCreate: (title) => chat.create({title}),
        chatRename: (chatId, title) => chat.rename(chatId, title),
        chatArchive: (chatId) => {
            reconcileSessions();
            if (chat.list().length <= 1) {return false;}
            if (sessionRelay.hasActiveTurn(chatId) || activeBuildChats.has(chatId)) {return false;}
            chat.archive(chatId);
            return true;
        },
        chatGet: (chatId) => {reconcileSessions(); return requireChat(chatId);},
        chatEvents: (chatId, afterSeq) => {reconcileSessions(); return chat.delta(chatId, afterSeq);},
        chatAppendUser: appendUser,
        chatAmend: async (input) => {
            reconcileSessions();
            const text = input.text.trim();
            if (!text) {return {ok: false, reason: 'rejected'};}
            const active = sessionRelay.activeTurnForChat(input.chatId);
            if (!active) {return {ok: false, reason: 'no_active_turn'};}
            const {sessionId, link: linked, state} = active;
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
            const document = requireChat(chatId);
            if (!document.branches.some((branch) => branch.branchId === branchId)) {
                failDomain('ERR_CHAT_BRANCH_NOT_FOUND', `chat branch not found: ${branchId}`);
            }
            return chat.selectBranch(chatId, branchId);
        },
        chatEditUser: async (input: ChatEditInput) => {
            const text = input.text.trim();
            const previous = userInputForTurn(input.chatId, input.turnId);
            if (!text && previous.attachments.length === 0) {failDomain('ERR_CHAT_BAD_ARGS', 'chat message must include text or an attachment');}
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
            if (!proposal) {failDomain('ERR_BUILD_PROPOSAL_NOT_FOUND', `Build proposal not found: ${proposalId}`);}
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
            activeBuildChats.delete(proposal.chatId);
            return requireChat(proposal.chatId);
        },
        buildDiscard: (proposalId, reason) => {
            const proposal = buildProposals.get(proposalId);
            if (!proposal) {failDomain('ERR_BUILD_PROPOSAL_NOT_FOUND', `Build proposal not found: ${proposalId}`);}
            chat.failAssistant(proposal.chatId, proposal.assistantMessageId, {
                code: 'ERR_BUILD_NOT_APPLIED',
                message: reason?.trim() || 'the proposed Automation source change was not applied',
            }, now(), proposal.branchId);
            buildProposals.delete(proposalId);
            activeBuildChats.delete(proposal.chatId);
            return requireChat(proposal.chatId);
        },
        pauseTurn: (sessionId) => {options.manager.pause(sessionId); reconcileSessions(); return controlState(sessionId);},
        resumeTurn: async (sessionId) => {await options.manager.resume(sessionId); reconcileSessions(); return controlState(sessionId);},
        stopTurn: (sessionId) => {options.manager.cancel(sessionId); reconcileSessions(); return controlState(sessionId);},
        runStart: async (input) => {
            if (!options.runService) {failDomain('ERR_BAD_STATE', 'saved Automation Run service is unavailable');}
            const result = await options.runService.start(input);
            return result;
        },
        runStartSource: async (input) => {
            if (!options.runService) {failDomain('ERR_BAD_STATE', 'Automation Run service is unavailable');}
            const validation = programService().validateSource(input.source, input.automationName);
            if (!validation.executable) {
                return {
                    status: 'preflight_rejected',
                    sourceHash: validation.sourceHash,
                    diagnostics: validation.diagnostics,
                };
            }
            if (validation.sourceHash !== input.sourceHash) {
                return {
                    status: 'source_conflict',
                    expectedSourceHash: input.sourceHash,
                    actualSourceHash: validation.sourceHash,
                };
            }
            const result = await options.runService.startFrozen(input);
            return result;
        },
        runGet,
        runHistory,
        runEvents,
        runPause: async (runId) => {
            if (!options.runService) {return unavailableRunControl(runGet(runId));}
            return rejectedRunControl(await options.runService.pause(runId));
        },
        runResume: async (runId) => {
            if (!options.runService) {return unavailableRunControl(runGet(runId));}
            return rejectedRunControl(await options.runService.resume(runId));
        },
        runStepInto: async (runId) => {
            if (!options.runService) {return unavailableRunControl(runGet(runId));}
            return rejectedRunControl(await options.runService.stepInto(runId));
        },
        runStepOver: async (runId) => {
            if (!options.runService) {return unavailableRunControl(runGet(runId));}
            return rejectedRunControl(await options.runService.stepOver(runId));
        },
        runStepOut: async (runId) => {
            if (!options.runService) {return unavailableRunControl(runGet(runId));}
            return rejectedRunControl(await options.runService.stepOut(runId));
        },
        runApprove: async (runId, interactionId, decidedBy) => {
            if (!options.runService) {return unavailableRunControl(runGet(runId));}
            return rejectedRunControl(await options.runService.approve(runId, interactionId, decidedBy));
        },
        runDeny: async (runId, interactionId, decidedBy, reason) => {
            if (!options.runService) {return unavailableRunControl(runGet(runId));}
            return rejectedRunControl(await options.runService.deny(runId, interactionId, decidedBy, reason));
        },
        runRestart: async (runId) => {
            if (!options.runService) {
                const unavailable = unavailableRunControl(runGet(runId));
                return {ok: false, run: unavailable.run, fault: unavailable.fault};
            }
            return rejectedRunRestart(await options.runService.restart(runId));
        },
        runStop: async (runId, reason) => {
            if (!options.runService) {return unavailableRunControl(runGet(runId));}
            return rejectedRunControl(await options.runService.stop(runId, reason));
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
            if (!options.entityService) {failDomain('ERR_BAD_STATE', 'entity reveal service is unavailable');}
            return await options.entityService.reveal(revealTarget, mode, highlightMs);
        },
    };
};
