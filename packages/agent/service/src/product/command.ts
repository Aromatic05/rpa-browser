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
import {ProductCommandError, type ProductController} from './controller';
import type {WorkbenchFacade} from '@rpa/harness/workbench';
import {normalizeChatAttachments, type ChatAttachmentPayload} from '@rpa/harness/workbench';
import type {DslBreakpoint} from '@rpa/executor/debug';
import {compileDslBreakpoint} from '@rpa/executor/debug';

export type ProductCommand =
    | {verb: 'workspaceView'}
    | {verb: 'modelStatus'}
    | {verb: 'configureModel'; provider: string; model: string; baseUrl: string; apiKey?: string; thinkingLevel?: ThinkingLevel}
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
    | {verb: 'runStartSource'; source: string; automationName?: string; input: Record<string, unknown>; breakpoints?: DslBreakpoint[]}
    | {verb: 'runGet'; runId: string}
    | {verb: 'runEvents'; runId: string}
    | {verb: 'runPause'; runId: string}
    | {verb: 'runResume'; runId: string}
    | {verb: 'runStepInto'; runId: string}
    | {verb: 'runStepOver'; runId: string}
    | {verb: 'runStepOut'; runId: string}
    | {verb: 'runRestart'; runId: string}
    | {verb: 'runStop'; runId: string; reason?: string};
export type WorkbenchProductCommand = WorkbenchDocumentCommand | WorkbenchRunCommand;

export type ProductCommandEnvelope = ProductCommand | WorkbenchProductCommand;

const GUIDANCE_MODES = new Set<string>(['manual', 'teach', 'annotate']);
const TEACH_KINDS = new Set<string>(['procedure', 'recovery', 'demonstration']);
const AUTHORING_OUTCOMES = new Set<string>(['saved', 'discarded']);
const THINKING_LEVELS = new Set<ThinkingLevel>(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/** additionalProperties:false for the wire envelope: every verb declares its
 *  exact accepted fields; anything else fails closed. */
const PRODUCT_COMMAND_FIELDS: Record<ProductCommand['verb'], ReadonlySet<string>> = {
    workspaceView: new Set(['verb']),
    modelStatus: new Set(['verb']),
    configureModel: new Set(['verb', 'provider', 'model', 'baseUrl', 'apiKey', 'thinkingLevel']),
    listTasks: new Set(['verb']),
    startTask: new Set(['verb', 'prompt', 'tabName']),
    taskView: new Set(['verb', 'taskId']),
    taskDiagnostics: new Set(['verb', 'taskId']),
    events: new Set(['verb', 'taskId', 'afterSeq']),
    pauseTask: new Set(['verb', 'taskId']),
    resumeTask: new Set(['verb', 'taskId']),
    stopTask: new Set(['verb', 'taskId']),
    retryTask: new Set(['verb', 'taskId']),
    saveAutomation: new Set(['verb', 'taskId', 'name']),
    approve: new Set(['verb', 'taskId', 'interactionToken']),
    deny: new Set(['verb', 'taskId', 'interactionToken', 'reason', 'requestedAlternative']),
    answer: new Set(['verb', 'taskId', 'interactionToken', 'value']),
    recovery: new Set(['verb', 'taskId', 'interactionToken', 'optionId']),
    takeover: new Set(['verb', 'taskId', 'interactionToken', 'mode']),
    returnControl: new Set(['verb', 'taskId', 'interactionToken', 'mode', 'savedReference']),
    beginAuthoring: new Set(['verb', 'activity', 'teachKind']),
    endAuthoring: new Set(['verb', 'outcome']),
    librarySummary: new Set(['verb']),
};

const WORKBENCH_FIELDS: Record<WorkbenchProductCommand['verb'], ReadonlySet<string>> = {
    workbenchSnapshot: new Set(['verb']),
    chatOpen: new Set(['verb', 'chatId']),
    chatCreate: new Set(['verb', 'title']),
    chatRename: new Set(['verb', 'chatId', 'title']),
    chatArchive: new Set(['verb', 'chatId']),
    chatGet: new Set(['verb', 'chatId']),
    chatAppendUser: new Set(['verb', 'chatId', 'text', 'attachments', 'tabName']),
    chatAmend: new Set(['verb', 'chatId', 'text']),
    chatBranch: new Set(['verb', 'chatId', 'turnId']),
    chatSelectBranch: new Set(['verb', 'chatId', 'branchId']),
    chatEditUser: new Set(['verb', 'chatId', 'turnId', 'text', 'tabName']),
    chatRegenerate: new Set(['verb', 'chatId', 'turnId', 'tabName']),
    chatPause: new Set(['verb', 'sessionId']),
    chatResume: new Set(['verb', 'sessionId']),
    chatStop: new Set(['verb', 'sessionId']),
    buildPropose: new Set(['verb', 'chatId', 'source', 'instruction', 'programName']),
    buildCommit: new Set(['verb', 'proposalId']),
    buildDiscard: new Set(['verb', 'proposalId', 'reason']),
    programDraftGet: new Set(['verb']),
    programDraftUpdate: new Set(['verb', 'source']),
    programDraftDiscard: new Set(['verb']),
    programList: new Set(['verb']),
    programOpen: new Set(['verb', 'name']),
    programCreate: new Set(['verb', 'name', 'source']),
    programUpdateDraft: new Set(['verb', 'documentId', 'source']),
    programValidate: new Set(['verb', 'documentId']),
    programValidateSource: new Set(['verb', 'source', 'programName']),
    programSave: new Set(['verb', 'documentId', 'expectedRevision']),
    programReload: new Set(['verb', 'documentId']),
    programClose: new Set(['verb', 'documentId', 'discardChanges']),
    resourceList: new Set(['verb']),
    resourceOpen: new Set(['verb', 'kind', 'name']),
    resourceRead: new Set(['verb', 'documentId']),
    resourceUpdateDraft: new Set(['verb', 'documentId', 'source']),
    resourceValidate: new Set(['verb', 'documentId']),
    resourceSave: new Set(['verb', 'documentId']),
    resourceRename: new Set(['verb', 'documentId', 'newName']),
    resourceReload: new Set(['verb', 'documentId']),
    resourceClose: new Set(['verb', 'documentId', 'discardChanges']),
    entityReveal: new Set(['verb', 'revealTarget', 'mode', 'highlightMs']),
    runStart: new Set(['verb', 'automationName', 'expectedRevision', 'input', 'breakpoints']),
    runStartSource: new Set(['verb', 'source', 'automationName', 'input', 'breakpoints']),
    runGet: new Set(['verb', 'runId']),
    runEvents: new Set(['verb', 'runId']),
    runPause: new Set(['verb', 'runId']),
    runResume: new Set(['verb', 'runId']),
    runStepInto: new Set(['verb', 'runId']),
    runStepOver: new Set(['verb', 'runId']),
    runStepOut: new Set(['verb', 'runId']),
    runRestart: new Set(['verb', 'runId']),
    runStop: new Set(['verb', 'runId', 'reason']),
};

const COMMAND_FIELDS = new Map<string, ReadonlySet<string>>([
    ...Object.entries(PRODUCT_COMMAND_FIELDS),
    ...Object.entries(WORKBENCH_FIELDS),
]);
const WORKBENCH_VERBS = new Set<string>(Object.keys(WORKBENCH_FIELDS));

const isWorkbenchProductCommand = (command: ProductCommandEnvelope): command is WorkbenchProductCommand =>
    WORKBENCH_VERBS.has(command.verb);

function reject(message: string): never {
    throw new ProductCommandError('ERR_BAD_ARGS', message);
}

function asRecord(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        reject('product command must be an object with a verb');
    }
    return value as Record<string, unknown>;
}

function requireText(record: Record<string, unknown>, field: string): string {
    const raw = record[field];
    if (typeof raw !== 'string' || raw.trim().length === 0) {
        reject(`${field} must be a non-empty string`);
    }
    return raw.trim();
}

function optionalText(record: Record<string, unknown>, field: string): string | undefined {
    const raw = record[field];
    if (raw === undefined) {return undefined;}
    if (typeof raw !== 'string') {reject(`${field} must be a string`);}
    return raw;
}

function stringField(record: Record<string, unknown>, field: string): string {
    const raw = record[field];
    if (typeof raw !== 'string') {reject(`${field} must be a string`);}
    return raw;
}

function optionalChatAttachments(record: Record<string, unknown>): readonly ChatAttachmentPayload[] | undefined {
    if (record.attachments === undefined) {return undefined;}
    try {
        const attachments = normalizeChatAttachments(record.attachments);
        return attachments.length > 0 ? attachments : undefined;
    } catch (error) {
        reject(error instanceof Error ? error.message : 'attachments are invalid');
    }
}

function optionalThinkingLevel(record: Record<string, unknown>): ThinkingLevel | undefined {
    const raw = record.thinkingLevel;
    if (raw === undefined) {return undefined;}
    if (typeof raw !== 'string' || !THINKING_LEVELS.has(raw as ThinkingLevel)) {
        reject('thinkingLevel must be one of off|minimal|low|medium|high|xhigh|max');
    }
    return raw as ThinkingLevel;
}

function optionalObject(record: Record<string, unknown>, field: string): Record<string, unknown> | undefined {
    const raw = record[field];
    if (raw === undefined) {return undefined;}
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        reject(`${field} must be an object`);
    }
    return structuredClone(raw as Record<string, unknown>);
}

function optionalBreakpoints(record: Record<string, unknown>): DslBreakpoint[] | undefined {
    const raw = record.breakpoints;
    if (raw === undefined) {return undefined;}
    if (!Array.isArray(raw)) {reject('breakpoints must be an array');}
    const seenLines = new Set<number>();
    const breakpoints = raw.map((entry, index): DslBreakpoint => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
            reject(`breakpoints[${String(index)}] must be an object`);
        }
        const candidate = entry as Record<string, unknown>;
        for (const key of Object.keys(candidate)) {
            if (key !== 'line' && key !== 'condition') {
                reject(`breakpoints[${String(index)}] contains unsupported field: ${key}`);
            }
        }
        if (typeof candidate.line !== 'number' || !Number.isInteger(candidate.line) || candidate.line < 1) {
            reject(`breakpoints[${String(index)}].line must be a positive integer`);
        }
        if (seenLines.has(candidate.line)) {reject(`duplicate breakpoint line: ${String(candidate.line)}`);}
        seenLines.add(candidate.line);
        const condition = candidate.condition;
        if (condition !== undefined && (typeof condition !== 'string' || condition.trim().length === 0)) {
            reject(`breakpoints[${String(index)}].condition must be a non-empty string when provided`);
        }
        const breakpoint: DslBreakpoint = condition === undefined
            ? {line: candidate.line}
            : {line: candidate.line, condition: (condition).trim()};
        try {compileDslBreakpoint(breakpoint);}
        catch (error) {
            reject(`breakpoints[${String(index)}] is invalid: ${error instanceof Error ? error.message : String(error)}`);
        }
        return breakpoint;
    });
    return breakpoints.sort((a, b) => a.line - b.line);
}

function requireGuidanceMode(record: Record<string, unknown>): GuidanceMode {
    const mode = requireText(record, 'mode');
    if (!GUIDANCE_MODES.has(mode)) {reject("mode must be 'manual', 'teach' or 'annotate'");}
    return mode as GuidanceMode;
}

const parseWorkbenchCommand = (record: Record<string, unknown>): WorkbenchProductCommand => {
    const verb = record.verb as WorkbenchProductCommand['verb'];
    const text = (field: string) => requireText(record, field);
    switch (verb) {
        case 'workbenchSnapshot': return {verb};
        case 'chatOpen': return {verb, chatId: text('chatId')};
        case 'chatGet': return {verb, chatId: text('chatId')};
        case 'chatCreate': return {verb, ...(record.title === undefined ? {} : {title: text('title')})};
        case 'chatRename': return {verb, chatId: text('chatId'), title: text('title')};
        case 'chatArchive': return {verb, chatId: text('chatId')};
        case 'chatAppendUser': {
            const attachments = optionalChatAttachments(record);
            const message = stringField(record, 'text');
            if (message.trim().length === 0 && attachments === undefined) {reject('chat message must include text or an attachment');}
            return {
                verb,
                chatId: text('chatId'),
                text: message,
                ...(attachments === undefined ? {} : {attachments}),
                ...(record.tabName === undefined ? {} : {tabName: text('tabName')}),
            };
        }
        case 'chatAmend': return {verb, chatId: text('chatId'), text: text('text')};
        case 'chatBranch': return {verb, chatId: text('chatId'), turnId: text('turnId')};
        case 'chatSelectBranch': return {verb, chatId: text('chatId'), branchId: text('branchId')};
        case 'chatEditUser': return {verb, chatId: text('chatId'), turnId: text('turnId'), text: text('text'), ...(record.tabName === undefined ? {} : {tabName: text('tabName')})};
        case 'chatRegenerate': return {verb, chatId: text('chatId'), turnId: text('turnId'), ...(record.tabName === undefined ? {} : {tabName: text('tabName')})};
        case 'chatPause': return {verb, sessionId: text('sessionId')};
        case 'chatResume': return {verb, sessionId: text('sessionId')};
        case 'chatStop': return {verb, sessionId: text('sessionId')};
        case 'buildPropose': return {verb, chatId: text('chatId'), source: typeof record.source === 'string' ? record.source : reject('source must be a string'), instruction: text('instruction'), ...(record.programName === undefined ? {} : {programName: text('programName')})};
        case 'buildCommit': return {verb, proposalId: text('proposalId')};
        case 'buildDiscard': return {verb, proposalId: text('proposalId'), ...(record.reason === undefined ? {} : {reason: text('reason')})};
        case 'programDraftGet': return {verb};
        case 'programDraftUpdate':
            return {verb, source: typeof record.source === 'string' ? record.source : reject('source must be a string')};
        case 'programDraftDiscard': return {verb};
        case 'programList': return {verb};
        case 'programOpen': return {verb, name: text('name')};
        case 'programCreate':
            return {verb, name: text('name'), ...(record.source === undefined ? {} : {source: typeof record.source === 'string' ? record.source : reject('source must be a string')})};
        case 'programUpdateDraft':
            return {verb, documentId: text('documentId'), source: typeof record.source === 'string' ? record.source : reject('source must be a string')};
        case 'programValidate': return {verb, documentId: text('documentId')};
        case 'programValidateSource':
            return {verb, source: typeof record.source === 'string' ? record.source : reject('source must be a string'), ...(record.programName === undefined ? {} : {programName: text('programName')})};
        case 'programSave': {
            const expectedRevision = record.expectedRevision;
            if (expectedRevision !== undefined && expectedRevision !== null
                && (typeof expectedRevision !== 'string' || expectedRevision.length === 0)) {
                reject('expectedRevision must be a non-empty string or null');
            }
            return {verb, documentId: text('documentId'), ...(expectedRevision === undefined ? {} : {expectedRevision})};
        }
        case 'programReload': return {verb, documentId: text('documentId')};
        case 'programClose': {
            if (record.discardChanges !== undefined && typeof record.discardChanges !== 'boolean') {
                reject('discardChanges must be a boolean when provided');
            }
            return {verb, documentId: text('documentId'), ...(record.discardChanges === undefined ? {} : {discardChanges: record.discardChanges})};
        }
        case 'resourceList': return {verb};
        case 'resourceOpen': {
            const kind = text('kind');
            if (kind !== 'procedure' && kind !== 'recovery' && kind !== 'page_knowledge') {reject('invalid resource kind');}
            return {verb, kind, name: text('name')};
        }
        case 'resourceRead': return {verb, documentId: text('documentId')};
        case 'resourceUpdateDraft': return {verb, documentId: text('documentId'), source: typeof record.source === 'string' ? record.source : reject('source must be a string')};
        case 'resourceValidate': return {verb, documentId: text('documentId')};
        case 'resourceSave': return {verb, documentId: text('documentId')};
        case 'resourceRename': return {verb, documentId: text('documentId'), newName: text('newName')};
        case 'resourceReload': return {verb, documentId: text('documentId')};
        case 'resourceClose': {
            if (record.discardChanges !== undefined && typeof record.discardChanges !== 'boolean') {reject('discardChanges must be a boolean when provided');}
            return {verb, documentId: text('documentId'), ...(record.discardChanges === undefined ? {} : {discardChanges: record.discardChanges})};
        }
        case 'entityReveal': {
            const mode = text('mode');
            if (mode !== 'hover' && mode !== 'reveal') {reject("mode must be 'hover' or 'reveal'");}
            const highlightMs = record.highlightMs;
            if (highlightMs !== undefined && (typeof highlightMs !== 'number' || !Number.isFinite(highlightMs))) {
                reject('highlightMs must be a finite number when provided');
            }
            return {
                verb,
                revealTarget: text('revealTarget'),
                mode,
                ...(highlightMs === undefined ? {} : {highlightMs}),
            };
        }
        case 'runStart': {
            const expectedRevision = optionalText(record, 'expectedRevision')?.trim();
            if (expectedRevision?.length === 0) {reject('expectedRevision must be a non-empty string when provided');}
            const breakpoints = optionalBreakpoints(record);
            return {
                verb,
                automationName: text('automationName'),
                ...(expectedRevision === undefined ? {} : {expectedRevision}),
                input: optionalObject(record, 'input') ?? {},
                ...(breakpoints === undefined ? {} : {breakpoints}),
            };
        }
        case 'runStartSource': {
            const breakpoints = optionalBreakpoints(record);
            return {
                verb,
                source: typeof record.source === 'string' ? record.source : reject('source must be a string'),
                ...(record.automationName === undefined ? {} : {automationName: text('automationName')}),
                input: optionalObject(record, 'input') ?? {},
                ...(breakpoints === undefined ? {} : {breakpoints}),
            };
        }
        case 'runGet': return {verb, runId: text('runId')};
        case 'runEvents': return {verb, runId: text('runId')};
        case 'runPause': return {verb, runId: text('runId')};
        case 'runResume': return {verb, runId: text('runId')};
        case 'runStepInto': return {verb, runId: text('runId')};
        case 'runStepOver': return {verb, runId: text('runId')};
        case 'runStepOut': return {verb, runId: text('runId')};
        case 'runRestart': return {verb, runId: text('runId')};
        case 'runStop': return {verb, runId: text('runId'), ...(record.reason === undefined ? {} : {reason: text('reason')})};
    }
};

/** Strictly parses an untrusted payload into the bounded ProductCommand union.
 *  Malformed verbs/fields fail closed with a product/action bad-args error. */
export const parseProductCommand = (value: unknown): ProductCommandEnvelope => {
    const record = asRecord(value);
    if (typeof record.verb !== 'string' || record.verb.trim().length === 0) {
        reject('product command verb is required');
    }
    const allowedFields = COMMAND_FIELDS.get(record.verb);
    if (!allowedFields) {reject(`unsupported product command verb: ${record.verb}`);}
    for (const key of Object.keys(record)) {
        if (!allowedFields.has(key)) {
            reject(`unexpected field '${key}' for product command '${record.verb}'`);
        }
    }
    if (WORKBENCH_VERBS.has(record.verb)) {return parseWorkbenchCommand(record);}
    switch (record.verb) {
        case 'workspaceView':
            return {verb: 'workspaceView'};
        case 'modelStatus':
            return {verb: 'modelStatus'};
        case 'configureModel': {
            const apiKey = optionalText(record, 'apiKey');
            const thinkingLevel = optionalThinkingLevel(record);
            return {
                verb: 'configureModel',
                provider: requireText(record, 'provider'),
                model: requireText(record, 'model'),
                baseUrl: requireText(record, 'baseUrl'),
                ...(apiKey === undefined ? {} : {apiKey}),
                ...(thinkingLevel === undefined ? {} : {thinkingLevel}),
            };
        }
        case 'listTasks':
            return {verb: 'listTasks'};
        case 'librarySummary':
            return {verb: 'librarySummary'};
        case 'startTask': {
            if ('provider' in record || 'model' in record) {
                reject('startTask must not carry provider/model; the product surface resolves them from workspace defaults');
            }
            const tabName = optionalText(record, 'tabName')?.trim();
            if (tabName?.length === 0) {reject('tabName must be a non-empty string when provided');}
            return {
                verb: 'startTask',
                prompt: requireText(record, 'prompt'),
                ...(tabName === undefined ? {} : {tabName}),
            };
        }
        case 'taskView':
            return {verb: 'taskView', taskId: requireText(record, 'taskId')};
        case 'taskDiagnostics':
            return {verb: 'taskDiagnostics', taskId: requireText(record, 'taskId')};
        case 'pauseTask':
            return {verb: 'pauseTask', taskId: requireText(record, 'taskId')};
        case 'resumeTask':
            return {verb: 'resumeTask', taskId: requireText(record, 'taskId')};
        case 'stopTask':
            return {verb: 'stopTask', taskId: requireText(record, 'taskId')};
        case 'retryTask':
            return {verb: 'retryTask', taskId: requireText(record, 'taskId')};
        case 'saveAutomation':
            return {verb: 'saveAutomation', taskId: requireText(record, 'taskId'), name: requireText(record, 'name')};
        case 'events': {
            const afterSeq = record.afterSeq ?? 0;
            if (typeof afterSeq !== 'number' || !Number.isInteger(afterSeq) || afterSeq < 0) {
                reject('afterSeq must be a non-negative integer');
            }
            return {verb: 'events', taskId: requireText(record, 'taskId'), afterSeq};
        }
        case 'approve':
            return {verb: 'approve', taskId: requireText(record, 'taskId'), interactionToken: requireText(record, 'interactionToken')};
        case 'deny': {
            const requestedAlternative = optionalText(record, 'requestedAlternative');
            return {
                verb: 'deny',
                taskId: requireText(record, 'taskId'),
                interactionToken: requireText(record, 'interactionToken'),
                reason: requireText(record, 'reason'),
                ...(requestedAlternative === undefined ? {} : {requestedAlternative}),
            };
        }
        case 'answer':
            return {verb: 'answer', taskId: requireText(record, 'taskId'), interactionToken: requireText(record, 'interactionToken'), value: record.value};
        case 'recovery':
            return {
                verb: 'recovery',
                taskId: requireText(record, 'taskId'),
                interactionToken: requireText(record, 'interactionToken'),
                optionId: requireText(record, 'optionId'),
            };
        case 'takeover':
            return {
                verb: 'takeover',
                taskId: requireText(record, 'taskId'),
                interactionToken: requireText(record, 'interactionToken'),
                mode: requireGuidanceMode(record),
            };
        case 'returnControl': {
            const savedReference = optionalText(record, 'savedReference');
            return {
                verb: 'returnControl',
                taskId: requireText(record, 'taskId'),
                interactionToken: requireText(record, 'interactionToken'),
                mode: requireGuidanceMode(record),
                ...(savedReference === undefined ? {} : {savedReference}),
            };
        }
        case 'beginAuthoring': {
            const activity = requireText(record, 'activity');
            if (activity === 'annotate') {
                if (record.teachKind !== undefined) {reject('annotate authoring must not carry teachKind');}
                return {verb: 'beginAuthoring', activity: 'annotate'};
            }
            if (activity === 'teach') {
                const teachKind = requireText(record, 'teachKind');
                if (!TEACH_KINDS.has(teachKind)) {
                    reject("teachKind must be 'procedure', 'recovery' or 'demonstration'");
                }
                return {verb: 'beginAuthoring', activity: 'teach', teachKind: teachKind as TeachKind};
            }
            return reject("activity must be 'teach' or 'annotate'");
        }
        case 'endAuthoring': {
            const outcome = requireText(record, 'outcome');
            if (!AUTHORING_OUTCOMES.has(outcome)) {reject("outcome must be 'saved' or 'discarded'");}
            return {verb: 'endAuthoring', outcome: outcome as 'saved' | 'discarded'};
        }
        default:
            return reject(`unsupported product command verb: ${record.verb}`);
    }
};

const requireTaskView = <T extends {taskId: string} | null>(view: T, taskId: string): NonNullable<T> => {
    if (view === null) {
        throw new ProductCommandError('ERR_NOT_FOUND', `task not found: ${taskId}`);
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
        if (!workbench) {throw new ProductCommandError('ERR_BAD_STATE', 'workbench facade is unavailable');}
        try {
            switch (parsed.verb) {
            case 'workbenchSnapshot': return workbench.snapshot();
            case 'chatOpen': return workbench.chatOpen(parsed.chatId);
            case 'chatCreate': return workbench.chatCreate(parsed.title);
            case 'chatRename': return workbench.chatRename(parsed.chatId, parsed.title);
            case 'chatArchive': return workbench.chatArchive(parsed.chatId);
            case 'chatGet': return workbench.chatGet(parsed.chatId);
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
            case 'runEvents': return workbench.runEvents(parsed.runId);
            case 'runPause': return await workbench.runPause(parsed.runId);
            case 'runResume': return await workbench.runResume(parsed.runId);
            case 'runStepInto': return await workbench.runStepInto(parsed.runId);
            case 'runStepOver': return await workbench.runStepOver(parsed.runId);
            case 'runStepOut': return await workbench.runStepOut(parsed.runId);
            case 'runRestart': return await workbench.runRestart(parsed.runId);
            case 'runStop': return await workbench.runStop(parsed.runId, parsed.reason);
            }
        } catch (error) {
            const code = error instanceof Error && typeof (error as Error & {code?: unknown}).code === 'string'
                ? (error as Error & {code: string}).code
                : '';
            const message = error instanceof Error ? error.message : String(error);
            if (code === 'ERR_NOT_FOUND' || /not found/u.test(message)) {
                throw new ProductCommandError('ERR_NOT_FOUND', message);
            }
            if (code === 'ERR_CONFLICT' || code === 'ERR_BUILD_CONFLICT') {throw new ProductCommandError('ERR_CONFLICT', message);}
            if (code === 'ERR_ACTIVITY_CONFLICT' || code === 'ERR_CHAT_ACTIVE' || code === 'ERR_BAD_STATE') {
                throw new ProductCommandError('ERR_BAD_STATE', message);
            }
            throw new ProductCommandError('ERR_BAD_ARGS', message);
        }
    }
    switch (parsed.verb) {
        case 'workspaceView':
            return product.workspaceView();
        case 'modelStatus':
            return product.modelStatus();
        case 'configureModel':
            return await product.configureModel({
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
                throw new ProductCommandError('ERR_NOT_FOUND', 'library projection is unavailable on this workspace service');
            }
            return summary;
        }
    }
};
