import type {GuidanceMode, TeachKind} from '@rpa/harness/interaction';
import type {ThinkingLevel} from '@earendil-works/pi-agent-core';
import {normalizeChatAttachments, type ChatAttachmentPayload} from '@rpa/workbench/chat';
import {compileDslBreakpoint, type DslBreakpoint} from '@rpa/executor/debug';
import {productError} from '../fault';
import {parseExcelRequest} from '../excel_plan';
import type {ProductCommand, ProductCommandEnvelope, WorkbenchProductCommand} from './contracts';

const GUIDANCE_MODES = new Set<string>(['manual', 'teach', 'annotate']);
const TEACH_KINDS = new Set<string>(['procedure', 'recovery', 'demonstration']);
const AUTHORING_OUTCOMES = new Set<string>(['saved', 'discarded']);
const THINKING_LEVELS = new Set<ThinkingLevel>(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/** additionalProperties:false for the wire envelope: every verb declares its
 *  exact accepted fields; anything else fails closed. */
const PRODUCT_COMMAND_FIELDS: Record<ProductCommand['verb'], ReadonlySet<string>> = {
    workspaceView: new Set(['verb']),
    modelStatus: new Set(['verb']),
    planExcel: new Set(['verb', 'input']),
    configureModel: new Set(['verb', 'provider', 'model', 'baseUrl', 'apiKey', 'thinkingLevel']),
    testModel: new Set(['verb', 'provider', 'model', 'baseUrl', 'apiKey', 'thinkingLevel']),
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
    chatEvents: new Set(['verb', 'chatId', 'afterSeq']),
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
    runStartSource: new Set(['verb', 'source', 'sourceHash', 'automationName', 'input', 'breakpoints']),
    runGet: new Set(['verb', 'runId']),
    runHistory: new Set(['verb', 'limit', 'cursor']),
    runEvents: new Set(['verb', 'runId']),
    runPause: new Set(['verb', 'runId']),
    runResume: new Set(['verb', 'runId']),
    runStepInto: new Set(['verb', 'runId']),
    runStepOver: new Set(['verb', 'runId']),
    runStepOut: new Set(['verb', 'runId']),
    runApprove: new Set(['verb', 'runId', 'interactionId']),
    runDeny: new Set(['verb', 'runId', 'interactionId', 'reason']),
    runRestart: new Set(['verb', 'runId']),
    runStop: new Set(['verb', 'runId', 'reason']),
};

const COMMAND_FIELDS = new Map<string, ReadonlySet<string>>([
    ...Object.entries(PRODUCT_COMMAND_FIELDS),
    ...Object.entries(WORKBENCH_FIELDS),
]);
const WORKBENCH_VERBS = new Set<string>(Object.keys(WORKBENCH_FIELDS));

export const isWorkbenchProductCommand = (command: ProductCommandEnvelope): command is WorkbenchProductCommand =>
    WORKBENCH_VERBS.has(command.verb);

function reject(message: string): never {
    throw productError('ERR_BAD_ARGS', message);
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
        case 'chatEvents': {
            const afterSeq = record.afterSeq;
            if (typeof afterSeq !== 'number' || !Number.isInteger(afterSeq) || afterSeq < 0) {
                reject('afterSeq must be a non-negative integer');
            }
            return {verb, chatId: text('chatId'), afterSeq};
        }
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
            const sourceHash = text('sourceHash');
            if (!/^sha256:[0-9a-f]{64}$/u.test(sourceHash)) {reject('sourceHash must be a sha256 source revision');}
            return {
                verb,
                source: typeof record.source === 'string' ? record.source : reject('source must be a string'),
                sourceHash: sourceHash as `sha256:${string}`,
                ...(record.automationName === undefined ? {} : {automationName: text('automationName')}),
                input: optionalObject(record, 'input') ?? {},
                ...(breakpoints === undefined ? {} : {breakpoints}),
            };
        }
        case 'runGet': return {verb, runId: text('runId')};
        case 'runHistory': {
            const limit = record.limit;
            if (limit !== undefined && (
                typeof limit !== 'number'
                || !Number.isInteger(limit)
                || limit < 1
                || limit > 100
            )) {
                reject('limit must be an integer between 1 and 100 when provided');
            }
            return {
                verb,
                ...(limit === undefined ? {} : {limit}),
                ...(record.cursor === undefined ? {} : {cursor: text('cursor')}),
            };
        }
        case 'runEvents': return {verb, runId: text('runId')};
        case 'runPause': return {verb, runId: text('runId')};
        case 'runResume': return {verb, runId: text('runId')};
        case 'runStepInto': return {verb, runId: text('runId')};
        case 'runStepOver': return {verb, runId: text('runId')};
        case 'runStepOut': return {verb, runId: text('runId')};
        case 'runApprove': return {verb, runId: text('runId'), interactionId: text('interactionId')};
        case 'runDeny': return {
            verb,
            runId: text('runId'),
            interactionId: text('interactionId'),
            ...(record.reason === undefined ? {} : {reason: text('reason')}),
        };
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
        case 'planExcel': {
            const input = parseExcelRequest(record.input);
            if (!input.ok) {reject('无效的 Excel 指令或表头');}
            return {verb: 'planExcel', input: input.data};
        }
        case 'configureModel':
        case 'testModel': {
            const apiKey = optionalText(record, 'apiKey');
            const thinkingLevel = optionalThinkingLevel(record);
            return {
                verb: record.verb,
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
