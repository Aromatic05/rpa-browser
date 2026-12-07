import type {WorkbenchFacade} from '@rpa/workbench/facade';
import {PRODUCT_USER_ACTOR, type ProductController} from '../controller';
import {isWorkbenchProductCommand, parseProductCommand} from './parse';
import {classifyWorkbenchProductError} from './error';
import {productError} from '../fault';

const requireTaskView = <T extends {taskId: string} | null>(view: T, taskId: string): NonNullable<T> => {
    if (view === null) {
        throw productError('ERR_NOT_FOUND', 'The task is no longer available.');
    }
    return view;
};

/** The single pure dispatch entry: parse (fail-closed) then route onto the
 *  injected controller. No transport, no state, no second event log. */
export const dispatchProductCommand = async (
    product: ProductController,
    command: unknown,
    workbench?: WorkbenchFacade,
): Promise<unknown> => {
    const parsed = parseProductCommand(command);
    if (isWorkbenchProductCommand(parsed)) {
        if (!workbench) {throw productError('ERR_UNSUPPORTED', 'Workbench is not available in this product surface.');}
        try {
            switch (parsed.verb) {
            case 'workbenchSnapshot': return workbench.snapshot();
            case 'chatOpen': return workbench.chatOpen(parsed.chatId);
            case 'chatCreate': return workbench.chatCreate(parsed.title);
            case 'chatRename': return workbench.chatRename(parsed.chatId, parsed.title);
            case 'chatArchive': return workbench.chatArchive(parsed.chatId);
            case 'chatGet': return workbench.chatGet(parsed.chatId);
            case 'chatEvents': return workbench.chatEvents(parsed.chatId, parsed.afterSeq);
            case 'chatAppendUser': return workbench.chatAppendUser(parsed);
            case 'chatAmend': return await workbench.chatAmend({chatId: parsed.chatId, text: parsed.text});
            case 'chatBranch': return await workbench.chatBranch(parsed);
            case 'chatSelectBranch': return workbench.chatSelectBranch(parsed.chatId, parsed.branchId);
            case 'chatEditUser': return await workbench.chatEditUser(parsed);
            case 'chatRegenerate': return await workbench.chatRegenerate(parsed);
            case 'chatPause': return workbench.pauseTurn(parsed.sessionId);
            case 'chatResume': return workbench.resumeTurn(parsed.sessionId);
            case 'chatStop': return workbench.stopTurn(parsed.sessionId);
            case 'buildPropose': return await workbench.buildPropose(parsed);
            case 'buildCommit': return workbench.buildCommit(parsed.proposalId);
            case 'buildDiscard': return workbench.buildDiscard(parsed.proposalId, parsed.reason);
            case 'programDraftGet': return workbench.programDraftGet();
            case 'programDraftUpdate': return workbench.programDraftUpdate(parsed.source);
            case 'programDraftDiscard': return workbench.programDraftDiscard();
            case 'programList': return workbench.programList();
            case 'programOpen': return workbench.programOpen(parsed.name);
            case 'programCreate': return workbench.programCreate(parsed);
            case 'programUpdateDraft': return workbench.programUpdateDraft(parsed.documentId, parsed.source);
            case 'programValidate': return workbench.programValidate(parsed.documentId);
            case 'programValidateSource': return workbench.programValidateSource(parsed.source, parsed.programName);
            case 'programSave': return workbench.programSave(parsed.documentId, parsed.expectedRevision);
            case 'programReload': return workbench.programReload(parsed.documentId);
            case 'programClose': return workbench.programClose(parsed.documentId, parsed.discardChanges);
            case 'resourceList': return workbench.resourceList();
            case 'resourceOpen': return workbench.resourceOpen(parsed.kind, parsed.name);
            case 'resourceRead': return workbench.resourceRead(parsed.documentId);
            case 'resourceUpdateDraft': return workbench.resourceUpdateDraft(parsed.documentId, parsed.source);
            case 'resourceValidate': return await workbench.resourceValidate(parsed.documentId);
            case 'resourceSave': return await workbench.resourceSave(parsed.documentId);
            case 'resourceRename': return workbench.resourceRename(parsed.documentId, parsed.newName);
            case 'resourceReload': return workbench.resourceReload(parsed.documentId);
            case 'resourceClose': return workbench.resourceClose(parsed.documentId, parsed.discardChanges);
            case 'entityReveal': return await workbench.entityReveal(parsed.revealTarget, parsed.mode, parsed.highlightMs);
            case 'runStart': return await workbench.runStart(parsed);
            case 'runStartSource': return await workbench.runStartSource(parsed);
            case 'runGet': return workbench.runGet(parsed.runId);
            case 'runHistory': return workbench.runHistory({
                ...(parsed.limit === undefined ? {} : {limit: parsed.limit}),
                ...(parsed.cursor === undefined ? {} : {cursor: parsed.cursor}),
            });
            case 'runEvents': return workbench.runEvents(parsed.runId);
            case 'runPause': return await workbench.runPause(parsed.runId);
            case 'runResume': return await workbench.runResume(parsed.runId);
            case 'runStepInto': return await workbench.runStepInto(parsed.runId);
            case 'runStepOver': return await workbench.runStepOver(parsed.runId);
            case 'runStepOut': return await workbench.runStepOut(parsed.runId);
            case 'runApprove': return await workbench.runApprove(parsed.runId, parsed.interactionId, PRODUCT_USER_ACTOR);
            case 'runDeny': return await workbench.runDeny(parsed.runId, parsed.interactionId, PRODUCT_USER_ACTOR, parsed.reason);
            case 'runRestart': return await workbench.runRestart(parsed.runId);
            case 'runStop': return await workbench.runStop(parsed.runId, parsed.reason);
            }
        } catch (error) {
            const classified = classifyWorkbenchProductError(error);
            if (classified) {throw classified;}
            throw error;
        }
    }
    switch (parsed.verb) {
        case 'workspaceView':
            return product.workspaceView();
        case 'modelStatus':
            return product.modelStatus();
        case 'planExcel':
            return await product.planExcel(parsed.input);
        case 'configureModel':
            return await product.configureModel({
                provider: parsed.provider,
                model: parsed.model,
                baseUrl: parsed.baseUrl,
                ...(parsed.apiKey === undefined ? {} : {apiKey: parsed.apiKey}),
                ...(parsed.thinkingLevel === undefined ? {} : {thinkingLevel: parsed.thinkingLevel}),
            });
        case 'testModel':
            return await product.testModel({
                provider: parsed.provider,
                model: parsed.model,
                baseUrl: parsed.baseUrl,
                ...(parsed.apiKey === undefined ? {} : {apiKey: parsed.apiKey}),
                ...(parsed.thinkingLevel === undefined ? {} : {thinkingLevel: parsed.thinkingLevel}),
            });
        case 'listTasks':
            return product.listTasks();
        case 'startTask':
            return requireTaskView(product.startTask({
                prompt: parsed.prompt,
                ...(parsed.tabName === undefined ? {} : {tabName: parsed.tabName}),
            }), 'new task');
        case 'taskView':
            return requireTaskView(product.taskView(parsed.taskId), parsed.taskId);
        case 'taskDiagnostics':
            return requireTaskView(product.taskDiagnostics(parsed.taskId), parsed.taskId);
        case 'events':
            return product.events(parsed.taskId, parsed.afterSeq);
        case 'pauseTask':
            return requireTaskView(product.pauseTask({taskId: parsed.taskId}), parsed.taskId);
        case 'resumeTask':
            return requireTaskView(await product.resumeTask({taskId: parsed.taskId}), parsed.taskId);
        case 'stopTask':
            return requireTaskView(product.stopTask({taskId: parsed.taskId}), parsed.taskId);
        case 'retryTask':
            return requireTaskView(product.retryTask({taskId: parsed.taskId}), parsed.taskId);
        case 'saveAutomation':
            return await product.saveAutomation({taskId: parsed.taskId, name: parsed.name});
        case 'approve':
            return requireTaskView(
                await product.approveTask({taskId: parsed.taskId, interactionToken: parsed.interactionToken}),
                parsed.taskId,
            );
        case 'deny':
            return requireTaskView(
                await product.denyTask({
                    taskId: parsed.taskId,
                    interactionToken: parsed.interactionToken,
                    reason: parsed.reason,
                    ...(parsed.requestedAlternative === undefined ? {} : {requestedAlternative: parsed.requestedAlternative}),
                }),
                parsed.taskId,
            );
        case 'answer':
            return requireTaskView(
                await product.answerTask({
                    taskId: parsed.taskId,
                    interactionToken: parsed.interactionToken,
                    value: parsed.value,
                }),
                parsed.taskId,
            );
        case 'recovery':
            return requireTaskView(
                await product.chooseRecoveryTask({
                    taskId: parsed.taskId,
                    interactionToken: parsed.interactionToken,
                    optionId: parsed.optionId,
                }),
                parsed.taskId,
            );
        case 'takeover':
            return requireTaskView(
                product.beginGuidanceTask({
                    taskId: parsed.taskId,
                    interactionToken: parsed.interactionToken,
                    mode: parsed.mode,
                }),
                parsed.taskId,
            );
        case 'returnControl':
            return requireTaskView(
                await product.returnControlTask({
                    taskId: parsed.taskId,
                    interactionToken: parsed.interactionToken,
                    mode: parsed.mode,
                    ...(parsed.savedReference === undefined ? {} : {savedReference: parsed.savedReference}),
                }),
                parsed.taskId,
            );
        case 'beginAuthoring':
            return product.beginAuthoring(
                parsed.activity === 'teach'
                    ? {activity: 'teach', teachKind: parsed.teachKind}
                    : {activity: 'annotate'},
            );
        case 'endAuthoring':
            return product.endAuthoring({outcome: parsed.outcome});
        case 'librarySummary': {
            const summary = await product.librarySummary();
            if (summary === null) {
                throw productError(
                    'ERR_LIBRARY_UNAVAILABLE',
                    'Resource index is unavailable in this workspace.',
                    'product',
                    {category: 'unsupported'},
                );
            }
            return summary;
        }
    }
};
