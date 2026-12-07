/**
 * Bounded typed ProductCommand envelope and its single pure dispatcher.
 *
 * The verbs mirror the extension product request surface exactly. Both the WS
 * `agent.product` Action plane and any future adapter route through
 * `dispatchProductCommand` against ONE ProductController, so event/read
 * cursors stay coherent regardless of which transport issued the command.
 */
import type {GuidanceMode, TeachKind} from '@rpa/harness/interaction';
import type {ThinkingLevel} from '@earendil-works/pi-agent-core';
import type {ChatAttachmentPayload} from '@rpa/workbench/chat';
import type {DslBreakpoint} from '@rpa/executor/debug';
import type {ExcelRequest} from '../excel_plan';

export type ProductCommand =
    | {verb: 'workspaceView'}
    | {verb: 'modelStatus'}
    | {verb: 'planExcel'; input: ExcelRequest}
    | {verb: 'configureModel'; provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: ThinkingLevel}
    | {verb: 'testModel'; provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: ThinkingLevel}
    | {verb: 'listTasks'}
    | {verb: 'startTask'; prompt: string; tabName?: string}
    | {verb: 'taskView'; taskId: string}
    | {verb: 'taskDiagnostics'; taskId: string}
    | {verb: 'events'; taskId: string; afterSeq: number}
    | {verb: 'pauseTask'; taskId: string}
    | {verb: 'resumeTask'; taskId: string}
    | {verb: 'stopTask'; taskId: string}
    | {verb: 'retryTask'; taskId: string}
    | {verb: 'saveAutomation'; taskId: string; name: string}
    | {verb: 'approve'; taskId: string; interactionToken: string}
    | {verb: 'deny'; taskId: string; interactionToken: string; reason: string; requestedAlternative?: string}
    | {verb: 'answer'; taskId: string; interactionToken: string; value: unknown}
    | {verb: 'recovery'; taskId: string; interactionToken: string; optionId: string}
    | {verb: 'takeover'; taskId: string; interactionToken: string; mode: GuidanceMode}
    | {verb: 'returnControl'; taskId: string; interactionToken: string; mode: GuidanceMode; savedReference?: string}
    | {verb: 'beginAuthoring'; activity: 'teach'; teachKind: TeachKind}
    | {verb: 'beginAuthoring'; activity: 'annotate'}
    | {verb: 'endAuthoring'; outcome: 'saved' | 'discarded'}
    | {verb: 'librarySummary'};

export type WorkbenchDocumentCommand =
    | {verb: 'workbenchSnapshot'}
    | {verb: 'chatOpen'; chatId: string}
    | {verb: 'chatCreate'; title?: string}
    | {verb: 'chatRename'; chatId: string; title: string}
    | {verb: 'chatArchive'; chatId: string}
    | {verb: 'chatGet'; chatId: string}
    | {verb: 'chatEvents'; chatId: string; afterSeq: number}
    | {verb: 'chatAppendUser'; chatId: string; text: string; attachments?: readonly ChatAttachmentPayload[]; tabName?: string}
    | {verb: 'chatAmend'; chatId: string; text: string}
    | {verb: 'chatBranch'; chatId: string; turnId: string}
    | {verb: 'chatSelectBranch'; chatId: string; branchId: string}
    | {verb: 'chatEditUser'; chatId: string; turnId: string; text: string; tabName?: string}
    | {verb: 'chatRegenerate'; chatId: string; turnId: string; tabName?: string}
    | {verb: 'chatPause'; sessionId: string}
    | {verb: 'chatResume'; sessionId: string}
    | {verb: 'chatStop'; sessionId: string}
    | {verb: 'buildPropose'; chatId: string; source: string; instruction: string; programName?: string}
    | {verb: 'buildCommit'; proposalId: string}
    | {verb: 'buildDiscard'; proposalId: string; reason?: string}
    | {verb: 'programDraftGet'}
    | {verb: 'programDraftUpdate'; source: string}
    | {verb: 'programDraftDiscard'}
    | {verb: 'programList'}
    | {verb: 'programOpen'; name: string}
    | {verb: 'programCreate'; name: string; source?: string}
    | {verb: 'programUpdateDraft'; documentId: string; source: string}
    | {verb: 'programValidate'; documentId: string}
    | {verb: 'programValidateSource'; source: string; programName?: string}
    | {verb: 'programSave'; documentId: string; expectedRevision?: string | null}
    | {verb: 'programReload'; documentId: string}
    | {verb: 'programClose'; documentId: string; discardChanges?: boolean}
    | {verb: 'resourceList'}
    | {verb: 'resourceOpen'; kind: 'procedure' | 'recovery' | 'page_knowledge'; name: string}
    | {verb: 'resourceRead'; documentId: string}
    | {verb: 'resourceUpdateDraft'; documentId: string; source: string}
    | {verb: 'resourceValidate'; documentId: string}
    | {verb: 'resourceSave'; documentId: string}
    | {verb: 'resourceRename'; documentId: string; newName: string}
    | {verb: 'resourceReload'; documentId: string}
    | {verb: 'resourceClose'; documentId: string; discardChanges?: boolean}
    | {verb: 'entityReveal'; revealTarget: string; mode: 'hover' | 'reveal'; highlightMs?: number};
export type WorkbenchRunCommand =
    | {verb: 'runStart'; automationName: string; expectedRevision?: string; input: Record<string, unknown>; breakpoints?: DslBreakpoint[]}
    | {verb: 'runStartSource'; source: string; sourceHash: `sha256:${string}`; automationName?: string; input: Record<string, unknown>; breakpoints?: DslBreakpoint[]}
    | {verb: 'runGet'; runId: string}
    | {verb: 'runHistory'; limit?: number; cursor?: string}
    | {verb: 'runEvents'; runId: string}
    | {verb: 'runPause'; runId: string}
    | {verb: 'runResume'; runId: string}
    | {verb: 'runStepInto'; runId: string}
    | {verb: 'runStepOver'; runId: string}
    | {verb: 'runStepOut'; runId: string}
    | {verb: 'runApprove'; runId: string; interactionId: string}
    | {verb: 'runDeny'; runId: string; interactionId: string; reason?: string}
    | {verb: 'runRestart'; runId: string}
    | {verb: 'runStop'; runId: string; reason?: string};
export type WorkbenchProductCommand = WorkbenchDocumentCommand | WorkbenchRunCommand;

export type ProductCommandEnvelope = ProductCommand | WorkbenchProductCommand;
