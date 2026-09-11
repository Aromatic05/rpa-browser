import type {
    BackendAutomationRun,
    BackendChatEntityRef,
    BackendRunProgramNode,
    BackendChatBlock,
    BackendChatDelta,
    BackendChatDocument,
    BackendRunHistoryPage,
    BackendResourceDocument,
    BackendWorkbenchSnapshot,
    WorkbenchBackendClient,
} from '../shared/product_transport.js';
import type {
    WorkbenchAutomationRun,
    WorkbenchEntityRef,
    WorkbenchRunProgramNode,
    WorkbenchChatBlock,
    WorkbenchChatAttachmentPayload,
    WorkbenchChatDelta,
    WorkbenchChatDocument,
    WorkbenchChatTurnControl,
    WorkbenchDocumentService,
    WorkbenchRunHistoryPage,
    WorkbenchResourceDocument,
    WorkbenchSnapshot,
} from "@rpa/ex-workbench/shell";

const boundedText = (value: string, max = 240): string =>
    value.length <= max ? value : `${value.slice(0, max - 1)}…`;

const presentScalar = (value: unknown): string | undefined => {
    if (typeof value === 'string') {return boundedText(value);}
    if (typeof value === 'number' || typeof value === 'boolean') {return String(value);}
    if (value === null) {return 'null';}
    if (Array.isArray(value) && value.every((item) =>
        typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' || item === null)) {
        const visible = value.slice(0, 6).map((item) => boundedText(String(item), 60)).join(', ');
        return value.length > 6 ? `${visible}, … (${String(value.length)} items)` : visible;
    }
    return undefined;
};

/** Product output intentionally avoids dumping structured runtime objects/JSON. */
const presentOutput = (output: Readonly<Record<string, unknown>> | undefined): string | undefined => {
    if (!output) {return undefined;}
    const entries = Object.entries(output);
    if (entries.length === 0) {return undefined;}
    const lines = entries.slice(0, 8).map(([key, value]) => {
        const scalar = presentScalar(value);
        return scalar === undefined ? `${key}: structured result` : `${key}: ${scalar}`;
    });
    if (entries.length > 8) {lines.push(`… ${String(entries.length - 8)} more outputs`);}
    return lines.join('\n');
};


const entityRefFrom = (entity: BackendChatEntityRef): WorkbenchEntityRef => ({
    label: entity.label,
    ...(entity.kind === undefined ? {} : {kind: entity.kind}),
    ...(entity.pageOrTab === undefined ? {} : {pageOrTab: entity.pageOrTab}),
    ...(entity.revealTarget === undefined ? {} : {revealTarget: entity.revealTarget}),
    resolvable: entity.resolvable,
});

const runProgramNodeFrom = (node: BackendRunProgramNode): WorkbenchRunProgramNode => ({
    id: node.id,
    path: node.path,
    kind: node.kind,
    label: node.label,
    ...(node.source === undefined ? {} : {source: node.source}),
    ...(node.parentId === undefined ? {} : {parentId: node.parentId}),
    children: [...node.children],
    lifecycle: node.lifecycle,
});

const chatBlockFrom = (block: BackendChatBlock): WorkbenchChatBlock => {
    switch (block.kind) {
        case 'user_message':
        case 'user_amendment':
            return block;
        case 'assistant_message':
            return {
                kind: block.kind,
                blockId: block.blockId,
                text: block.text,
                status: block.status,
                startedAt: block.startedAt,
                ...(block.finishedAt === undefined ? {} : {finishedAt: block.finishedAt}),
                ...(block.error === undefined ? {} : {error: {code: block.error.code, message: block.error.message}}),
            };
        case 'thinking':
            return {...block};
        case 'tool_call':
            return {
                kind: block.kind,
                blockId: block.blockId,
                call: {
                    toolCallId: block.call.toolCallId,
                    toolName: block.call.toolName,
                    classification: block.call.classification,
                    title: block.call.title,
                    status: block.call.status,
                    fields: block.call.fields.map((field) => ({label: field.label, value: field.value})),
                },
                at: block.at,
            };
        case 'tool_output':
            return {...block};
        case 'browser_action':
            return {
                kind: block.kind,
                blockId: block.blockId,
                action: {
                    verb: block.action.verb,
                    ...(block.action.entity === undefined ? {} : {entity: block.action.entity}),
                    ...(block.action.entityRef === undefined ? {} : {entityRef: entityRefFrom(block.action.entityRef)}),
                    ...(block.action.valuePresentation === undefined ? {} : {valuePresentation: block.action.valuePresentation}),
                    state: block.action.state,
                    ...(block.action.status === undefined ? {} : {status: block.action.status}),
                },
                at: block.at,
            };
        case 'program_change':
            return {
                kind: block.kind,
                blockId: block.blockId,
                change: {
                    assetKind: block.change.assetKind,
                    ...(block.change.assetName === undefined ? {} : {assetName: block.change.assetName}),
                    summary: block.change.summary,
                    ...(block.change.revision === undefined ? {} : {revision: block.change.revision}),
                    at: block.change.at,
                },
            };
        case 'interaction':
            return {
                kind: block.kind,
                blockId: block.blockId,
                interaction: {
                    kind: block.interaction.kind,
                    headline: block.interaction.headline,
                    status: block.interaction.status,
                },
            };
        case 'system_notice':
            return block;
    }
};

const chatFrom = (chat: BackendChatDocument): WorkbenchChatDocument => ({
    chatId: chat.chatId,
    title: chat.title,
    updatedAt: chat.updatedAt,
    lastSeq: chat.lastSeq,
    activeBranchId: chat.activeBranchId,
    branches: chat.branches.map((branch) => ({...branch})),
    turns: chat.turns.map((turn) => ({...turn})),
    blocks: chat.blocks.map(chatBlockFrom),
});

const chatTurnControlFrom = (
    turn: Awaited<ReturnType<WorkbenchBackendClient['chatPause']>>,
): WorkbenchChatTurnControl | null => turn === null ? null : {
    sessionId: turn.sessionId,
    state: turn.state,
    resumable: turn.resumable,
};

const resourceFrom = (resource: BackendResourceDocument): WorkbenchResourceDocument => ({
    documentId: resource.documentId,
    kind: resource.kind,
    name: resource.name,
    ...(resource.title === undefined ? {} : {title: resource.title}),
    persistedRevision: resource.persistedRevision,
    edit: resource.edit,
    ...(resource.draftSource === undefined ? {} : {draftSource: resource.draftSource}),
    inputs: [...(resource.inputs ?? [])],
    outputs: [...(resource.outputs ?? [])],
    ...(resource.recovery === undefined ? {} : {recovery: {
        ...(resource.recovery.errorState === undefined ? {} : {errorState: resource.recovery.errorState}),
        ...(resource.recovery.condition === undefined ? {} : {condition: {...resource.recovery.condition}}),
        originalAction: resource.recovery.originalAction,
        retryOriginal: resource.recovery.retryOriginal,
    }}),
    ...(resource.pageKind === undefined ? {} : {pageKind: resource.pageKind}),
    ...(resource.urlPattern === undefined ? {} : {urlPattern: resource.urlPattern}),
    ...(resource.ruleCount === undefined ? {} : {ruleCount: resource.ruleCount}),
    ...(resource.bindingCount === undefined ? {} : {bindingCount: resource.bindingCount}),
    dirty: resource.dirty,
    diagnostics: resource.diagnostics.map((diagnostic) => ({...diagnostic})),
    saveConflict: resource.saveConflict === null ? null : {...resource.saveConflict},
});

const locationLabel = (run: BackendAutomationRun): string | undefined => {
    const location = run.location;
    if (!location) {return undefined;}
    const procedure = location.callStack.at(-1);
    if (location.source) {
        return `${procedure ? `${procedure} · ` : ''}Line ${String(location.source.line)}`;
    }
    return procedure ?? location.kind;
};

const runFrom = (run: BackendAutomationRun): WorkbenchAutomationRun => {
    const location = locationLabel(run);
    const output = presentOutput(run.output);
    const actionEntity = run.action?.entity;
    const entityLabel = actionEntity?.label ?? actionEntity?.businessTag;
    const entityRef = actionEntity && entityLabel ? {
        label: entityLabel,
        ...(actionEntity.kind === undefined ? {} : {kind: actionEntity.kind}),
        ...(actionEntity.pageOrTab === undefined ? {} : {pageOrTab: actionEntity.pageOrTab}),
        ...(actionEntity.revealTarget === undefined ? {} : {revealTarget: actionEntity.revealTarget}),
        resolvable: actionEntity.resolvable === true && actionEntity.revealTarget !== undefined,
    } : undefined;
    return {
        runId: run.runId,
        automation: run.automation,
        status: run.status,
        startedAt: run.startedAt,
        ...(run.endedAt === undefined ? {} : {endedAt: run.endedAt}),
        ...(location === undefined ? {} : {location}),
        ...(run.location?.source === undefined ? {} : {sourceLocation: {...run.location.source}}),
        ...(run.progress === undefined ? {} : {progress: run.progress}),
        ...(run.program === undefined ? {} : {program: {nodes: run.program.nodes.map(runProgramNodeFrom)}}),
        ...(run.currentNode === undefined ? {} : {currentNode: runProgramNodeFrom(run.currentNode)}),
        ...(run.action === undefined ? {} : {
            action: {
                verb: run.action.verb,
                ...(entityLabel === undefined ? {} : {entity: entityLabel}),
                ...(entityRef === undefined ? {} : {entityRef}),
                state: run.action.state,
            },
        }),
        ...(output === undefined ? {} : {output}),
        ...(run.failure === undefined ? {} : {failure: {code: run.failure.code, message: run.failure.message}}),
        ...(run.controlRequest === undefined ? {} : {controlRequest: {...run.controlRequest}}),
        ...(run.hitl.pending === undefined ? {} : {interaction: {...run.hitl.pending}}),
        controls: run.controls,
    };
};

const snapshotFrom = (snapshot: BackendWorkbenchSnapshot): WorkbenchSnapshot => ({
    workspace: snapshot.workspace,
    modelConfigured: snapshot.modelConfigured,
    ...(snapshot.defaultChatId === undefined ? {} : {defaultChatId: snapshot.defaultChatId}),
    chats: snapshot.chats.map((chat) => ({...chat})),
    activeTurns: snapshot.activeTurns,
    runs: snapshot.runs.map(runFrom),
});

export const createWorkbenchDocuments = (
    workbench: WorkbenchBackendClient,
): WorkbenchDocumentService => ({
    snapshot: async () => snapshotFrom(await workbench.snapshot()),
    openChat: async (chatId) => chatFrom(await workbench.chatOpen(chatId)),
    createChat: async (title) => chatFrom(await workbench.chatCreate(title)),
    renameChat: async (chatId, title) => chatFrom(await workbench.chatRename(chatId, title)),
    archiveChat: async (chatId) => await workbench.chatArchive(chatId),
    getChat: async (chatId) => chatFrom(await workbench.chatGet(chatId)),
    chatEvents: async (chatId, afterSeq): Promise<WorkbenchChatDelta> => {
        const delta: BackendChatDelta = await workbench.chatEvents(chatId, afterSeq);
        return {
            chatId: delta.chatId,
            afterSeq: delta.afterSeq,
            lastSeq: delta.lastSeq,
            title: delta.title,
            updatedAt: delta.updatedAt,
            activeBranchId: delta.activeBranchId,
            status: delta.status,
            ...(delta.reason === undefined ? {} : {reason: delta.reason}),
            branchUpserts: delta.branchUpserts.map((item) => ({index: item.index, branch: {...item.branch}})),
            turnUpserts: delta.turnUpserts.map((item) => ({index: item.index, turn: {...item.turn}})),
            blockUpserts: delta.blockUpserts.map((item) => ({index: item.index, block: chatBlockFrom(item.block)})),
        };
    },
    appendUserMessage: async (chatId, text, attachments?: readonly WorkbenchChatAttachmentPayload[]) => {
        const result = await workbench.chatAppendUser(chatId, text, attachments);
        return {chat: chatFrom(result.chat), turnId: result.turn.turnId};
    },
    amendChatTurn: async (chatId, text) => {
        const result = await workbench.chatAmend(chatId, text);
        return result.ok ? {...result, chat: chatFrom(result.chat)} : result;
    },
    branchChat: async (chatId, turnId) => chatFrom(await workbench.chatBranch(chatId, turnId)),
    selectChatBranch: async (chatId, branchId) => chatFrom(await workbench.chatSelectBranch(chatId, branchId)),
    editUserMessage: async (chatId, turnId, text) => {
        const result = await workbench.chatEditUser(chatId, turnId, text);
        return {chat: chatFrom(result.chat), turnId: result.turn.turnId};
    },
    regenerateAssistant: async (chatId, turnId) => {
        const result = await workbench.chatRegenerate(chatId, turnId);
        return {chat: chatFrom(result.chat), turnId: result.turn.turnId};
    },
    pauseChatTurn: async (sessionId) => chatTurnControlFrom(await workbench.chatPause(sessionId)),
    resumeChatTurn: async (sessionId) => chatTurnControlFrom(await workbench.chatResume(sessionId)),
    stopChatTurn: async (sessionId) => chatTurnControlFrom(await workbench.chatStop(sessionId)),
    buildPropose: async (chatId, source, instruction, programName) => {
        const result = await workbench.buildPropose(chatId, source, instruction, programName);
        return {
            proposalId: result.proposalId,
            chat: chatFrom(result.chat),
            source: result.source,
            semanticChangeSummary: result.semanticChangeSummary,
            changed: result.changed,
        };
    },
    buildCommit: async (proposalId) => chatFrom(await workbench.buildCommit(proposalId)),
    buildDiscard: async (proposalId, reason) => chatFrom(await workbench.buildDiscard(proposalId, reason)),
    openResource: async (kind, name) => resourceFrom(await workbench.resourceOpen(kind, name)),
    updateResourceDraft: async (documentId, source) => resourceFrom(await workbench.resourceUpdateDraft(documentId, source)),
    validateResource: async (documentId) => resourceFrom(await workbench.resourceValidate(documentId)),
    saveResource: async (documentId) => {
        const result = await workbench.resourceSave(documentId);
        return {...result, document: resourceFrom(result.document)};
    },
    renameResource: async (documentId, newName) => {
        const result = await workbench.resourceRename(documentId, newName);
        if (!result.ok) {return {...result, document: resourceFrom(result.document)};}
        return {
            ...result,
            document: resourceFrom(result.document),
            changes: result.changes.map((change) => change.change === 'updated'
                ? {change: 'updated' as const, document: resourceFrom(change.document)}
                : {...change}),
        };
    },
    reloadResource: async (documentId) => resourceFrom(await workbench.resourceReload(documentId)),
    closeResource: async (documentId, discardChanges) => await workbench.resourceClose(documentId, discardChanges),
    revealEntity: async (revealTarget, mode) => {
        const result = await workbench.entityReveal(revealTarget, mode);
        return {
            status: result.status,
            entity: entityRefFrom(result.entity),
            ...(result.message === undefined ? {} : {message: result.message}),
        };
    },
    startRun: async (automationName, expectedRevision, breakpoints) => {
        const result = await workbench.runStart(automationName, expectedRevision, undefined, breakpoints);
        return result.status === 'started' ? {status: 'started', run: runFrom(result.run)} : result;
    },
    startRunSource: async (source, sourceHash, automationName, breakpoints) => {
        const result = await workbench.runStartSource(source, sourceHash, automationName, undefined, breakpoints);
        return result.status === 'started' ? {status: 'started', run: runFrom(result.run)} : result;
    },
    getRun: async (runId) => {
        const run = await workbench.runGet(runId);
        return run ? runFrom(run) : null;
    },
    runHistory: async (query = {}): Promise<WorkbenchRunHistoryPage> => {
        const page: BackendRunHistoryPage = await workbench.runHistory(query.limit, query.cursor);
        return {
            items: page.items.map((item) => ({
                runId: item.runId,
                automation: item.automation,
                status: item.status,
                startedAt: item.startedAt,
                ...(item.endedAt === undefined ? {} : {endedAt: item.endedAt}),
            })),
            ...(page.nextCursor === undefined ? {} : {nextCursor: page.nextCursor}),
        };
    },
    runEvents: async (runId) => await workbench.runEvents(runId),
    pauseRun: async (runId) => {
        const result = await workbench.runPause(runId);
        return result.ok ? {ok: true, run: runFrom(result.run)} : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
    resumeRun: async (runId) => {
        const result = await workbench.runResume(runId);
        return result.ok ? {ok: true, run: runFrom(result.run)} : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
    stepIntoRun: async (runId) => {
        const result = await workbench.runStepInto(runId);
        return result.ok ? {ok: true, run: runFrom(result.run)} : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
    stepOverRun: async (runId) => {
        const result = await workbench.runStepOver(runId);
        return result.ok ? {ok: true, run: runFrom(result.run)} : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
    stepOutRun: async (runId) => {
        const result = await workbench.runStepOut(runId);
        return result.ok ? {ok: true, run: runFrom(result.run)} : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
    approveRun: async (runId, interactionId) => {
        const result = await workbench.runApprove(runId, interactionId);
        return result.ok ? {ok: true, run: runFrom(result.run)} : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
    denyRun: async (runId, interactionId, reason) => {
        const result = await workbench.runDeny(runId, interactionId, reason);
        return result.ok ? {ok: true, run: runFrom(result.run)} : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
    restartRun: async (runId) => {
        const result = await workbench.runRestart(runId);
        return result.ok ? {
            ok: true,
            previousRun: runFrom(result.previousRun),
            run: runFrom(result.run),
        } : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
    stopRun: async (runId, reason) => {
        const result = await workbench.runStop(runId, reason);
        return result.ok ? {ok: true, run: runFrom(result.run)} : {
            ok: false,
            run: result.run ? runFrom(result.run) : null,
            fault: structuredClone(result.fault),
        };
    },
});
