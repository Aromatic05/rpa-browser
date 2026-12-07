import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchProductCommand, parseProductCommand, type ProductController} from '@rpa/service/product';
import {ProductFaultError, productFault} from '@rpa/shared/product';

type Stub = {
    product: ProductController;
    calls: Array<{method: string; args: unknown[]}>;
};

const stubProduct = (overrides: Partial<Record<keyof ProductController, unknown>> = {}): Stub => {
    const calls: Array<{method: string; args: unknown[]}> = [];
    const record = (method: string, fallback: unknown) => (...args: unknown[]) => {
        calls.push({method, args});
        const custom = overrides[method as keyof typeof overrides];
        if (typeof custom === 'function') {return (custom as (...a: unknown[]) => unknown)(...args);}
        return fallback;
    };
    const view = {taskId: 'task-1', status: 'running'};
    const product = {
        workspaceView: record('workspaceView', {workspace: 'ws'}),
        modelStatus: record('modelStatus', {configured: false, credentialConfigured: false}),
        configureModel: record('configureModel', {configured: true, credentialConfigured: true}),
        testModel: record('testModel', {ok: true, statusCode: 200, message: 'Connection verified.', latencyMs: 12}),
        startTask: record('startTask', view),
        taskView: record('taskView', view),
        listTasks: record('listTasks', {active: [], history: []}),
        pauseTask: record('pauseTask', view),
        resumeTask: record('resumeTask', view),
        stopTask: record('stopTask', view),
        retryTask: record('retryTask', view),
        saveAutomation: record('saveAutomation', {saved: true, name: 'saved'}),
        approveTask: record('approveTask', view),
        denyTask: record('denyTask', view),
        answerTask: record('answerTask', view),
        chooseRecoveryTask: record('chooseRecoveryTask', view),
        beginGuidanceTask: record('beginGuidanceTask', view),
        returnControlTask: record('returnControlTask', view),
        beginAuthoring: record('beginAuthoring', {workspace: 'ws'}),
        endAuthoring: record('endAuthoring', {workspace: 'ws'}),
        librarySummary: record('librarySummary', {automations: [], procedures: [], recoveries: [], demonstrations: [], pageKnowledge: []}),
        events: record('events', {events: [], nextSeq: 0, gap: false}),
    } as unknown as ProductController;
    return {product, calls};
};

const badArgs = (fn: () => unknown): void => {
    assert.throws(fn, (error: unknown) =>
        error instanceof ProductFaultError && error.fault.code === 'ERR_BAD_ARGS');
};

const rejectsCode = (promise: Promise<unknown>, code: string): Promise<void> =>
    assert.rejects(
        () => promise,
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === code,
    );

test('parseProductCommand normalizes every registered verb', () => {
    assert.deepEqual(parseProductCommand({verb: 'workspaceView'}), {verb: 'workspaceView'});
    assert.deepEqual(parseProductCommand({verb: 'modelStatus'}), {verb: 'modelStatus'});
    assert.deepEqual(
        parseProductCommand({verb: 'configureModel', provider: ' p ', model: ' m ', baseUrl: ' https://example.test/v1 ', apiKey: ' key ', thinkingLevel: 'medium'}),
        {verb: 'configureModel', provider: 'p', model: 'm', baseUrl: 'https://example.test/v1', apiKey: ' key ', thinkingLevel: 'medium'},
    );
    assert.deepEqual(
        parseProductCommand({verb: 'testModel', provider: ' p ', model: ' m ', baseUrl: ' https://example.test/v1 ', apiKey: ' key '}),
        {verb: 'testModel', provider: 'p', model: 'm', baseUrl: 'https://example.test/v1', apiKey: ' key '},
    );
    assert.deepEqual(parseProductCommand({verb: 'listTasks'}), {verb: 'listTasks'});
    assert.deepEqual(parseProductCommand({verb: 'librarySummary'}), {verb: 'librarySummary'});
    assert.deepEqual(parseProductCommand({verb: 'startTask', prompt: '  fill the form  '}), {verb: 'startTask', prompt: 'fill the form'});
    assert.deepEqual(parseProductCommand({verb: 'taskView', taskId: ' t '}), {verb: 'taskView', taskId: 't'});
    assert.deepEqual(parseProductCommand({verb: 'events', taskId: 't'}), {verb: 'events', taskId: 't', afterSeq: 0});
    assert.deepEqual(parseProductCommand({verb: 'pauseTask', taskId: 't'}), {verb: 'pauseTask', taskId: 't'});
    assert.deepEqual(parseProductCommand({verb: 'resumeTask', taskId: 't'}), {verb: 'resumeTask', taskId: 't'});
    assert.deepEqual(parseProductCommand({verb: 'stopTask', taskId: 't'}), {verb: 'stopTask', taskId: 't'});
    assert.deepEqual(parseProductCommand({verb: 'retryTask', taskId: 't'}), {verb: 'retryTask', taskId: 't'});
    assert.deepEqual(parseProductCommand({verb: 'saveAutomation', taskId: 't', name: ' saved '}),
        {verb: 'saveAutomation', taskId: 't', name: 'saved'});
    assert.deepEqual(parseProductCommand({verb: 'approve', taskId: 't', interactionToken: 'tok'}),
        {verb: 'approve', taskId: 't', interactionToken: 'tok'});
    assert.deepEqual(parseProductCommand({verb: 'deny', taskId: 't', interactionToken: 'tok', reason: 'r', requestedAlternative: 'alt'}),
        {verb: 'deny', taskId: 't', interactionToken: 'tok', reason: 'r', requestedAlternative: 'alt'});
    assert.deepEqual(parseProductCommand({verb: 'answer', taskId: 't', interactionToken: 'tok', value: {a: 1}}),
        {verb: 'answer', taskId: 't', interactionToken: 'tok', value: {a: 1}});
    assert.deepEqual(parseProductCommand({verb: 'recovery', taskId: 't', interactionToken: 'tok', optionId: 'o'}),
        {verb: 'recovery', taskId: 't', interactionToken: 'tok', optionId: 'o'});
    assert.deepEqual(parseProductCommand({verb: 'takeover', taskId: 't', interactionToken: 'tok', mode: 'teach'}),
        {verb: 'takeover', taskId: 't', interactionToken: 'tok', mode: 'teach'});
    assert.deepEqual(parseProductCommand({verb: 'returnControl', taskId: 't', interactionToken: 'tok', mode: 'annotate', savedReference: 'procedure:pay'}),
        {verb: 'returnControl', taskId: 't', interactionToken: 'tok', mode: 'annotate', savedReference: 'procedure:pay'});
    assert.deepEqual(parseProductCommand({verb: 'beginAuthoring', activity: 'teach', teachKind: 'recovery'}),
        {verb: 'beginAuthoring', activity: 'teach', teachKind: 'recovery'});
    assert.deepEqual(parseProductCommand({verb: 'beginAuthoring', activity: 'annotate'}),
        {verb: 'beginAuthoring', activity: 'annotate'});
    assert.deepEqual(parseProductCommand({verb: 'endAuthoring', outcome: 'saved'}),
        {verb: 'endAuthoring', outcome: 'saved'});
});

test('parseProductCommand fails closed on malformed verbs and fields', () => {
    badArgs(() => parseProductCommand(null));
    badArgs(() => parseProductCommand('startTask'));
    badArgs(() => parseProductCommand({}));
    badArgs(() => parseProductCommand({verb: ''}));
    badArgs(() => parseProductCommand({verb: 'teleport'}));
    badArgs(() => parseProductCommand({verb: 'startTask'}));
    badArgs(() => parseProductCommand({verb: 'startTask', prompt: '   '}));
    badArgs(() => parseProductCommand({verb: 'taskView', taskId: 7}));
    badArgs(() => parseProductCommand({verb: 'events', taskId: 't', afterSeq: 1.5}));
    badArgs(() => parseProductCommand({verb: 'events', taskId: 't', afterSeq: -1}));
    badArgs(() => parseProductCommand({verb: 'approve', taskId: 't'}));
    badArgs(() => parseProductCommand({verb: 'deny', taskId: 't', interactionToken: 'tok'}));
    badArgs(() => parseProductCommand({verb: 'takeover', taskId: 't', interactionToken: 'tok', mode: 'hover'}));
    badArgs(() => parseProductCommand({verb: 'returnControl', taskId: 't', interactionToken: 'tok', mode: 'manual', savedReference: 42}));
    badArgs(() => parseProductCommand({verb: 'beginAuthoring'}));
    badArgs(() => parseProductCommand({verb: 'beginAuthoring', activity: 'teach'}));
    badArgs(() => parseProductCommand({verb: 'beginAuthoring', activity: 'teach', teachKind: 'checkpoint'}));
    badArgs(() => parseProductCommand({verb: 'beginAuthoring', activity: 'annotate', teachKind: 'procedure'}));
    badArgs(() => parseProductCommand({verb: 'endAuthoring', outcome: 'pending'}));
});

test('startTask carries prompt only and never accepts provider/model', () => {
    badArgs(() => parseProductCommand({verb: 'startTask', prompt: 'go', provider: 'evil'}));
    badArgs(() => parseProductCommand({verb: 'startTask', prompt: 'go', model: 'evil'}));
    badArgs(() => parseProductCommand({verb: 'startTask', prompt: 'go', executionMode: 'react-baseline'}));
});

test('configureModel rejects unsupported thinking levels', () => {
    badArgs(() => parseProductCommand({
        verb: 'configureModel',
        provider: 'p',
        model: 'm',
        baseUrl: 'https://example.test/v1',
        thinkingLevel: 'ultra',
    }));
});

test('parseProductCommand rejects unknown fields for every verb (additionalProperties false)', () => {
    const payloads: Array<Record<string, unknown>> = [
        {verb: 'workspaceView', sessionId: 'x'},
        {verb: 'workspaceView', runId: 'x'},
        {verb: 'modelStatus', internal: true},
        {verb: 'configureModel', provider: 'p', model: 'm', baseUrl: 'https://example.test/v1', apiKey: 'k', internal: true},
        {verb: 'listTasks', internal: true},
        {verb: 'librarySummary', provider: 'p'},
        {verb: 'startTask', prompt: 'go', internal: 1},
        {verb: 'taskView', taskId: 't', sessionId: 'x'},
        {verb: 'events', taskId: 't', afterSeq: 0, runId: 'x'},
        {verb: 'pauseTask', taskId: 't', internal: 1},
        {verb: 'resumeTask', taskId: 't', internal: 1},
        {verb: 'stopTask', taskId: 't', internal: 1},
        {verb: 'retryTask', taskId: 't', internal: 1},
        {verb: 'saveAutomation', taskId: 't', name: 'x', internal: 1},
        {verb: 'approve', taskId: 't', interactionToken: 'tok', provider: 'p'},
        {verb: 'deny', taskId: 't', interactionToken: 'tok', reason: 'r', model: 'm'},
        {verb: 'answer', taskId: 't', interactionToken: 'tok', value: 1, internal: 'x'},
        {verb: 'recovery', taskId: 't', interactionToken: 'tok', optionId: 'o', runId: 'r'},
        {verb: 'takeover', taskId: 't', interactionToken: 'tok', mode: 'manual', sessionId: 's'},
        {verb: 'returnControl', taskId: 't', interactionToken: 'tok', mode: 'manual', internal: {}},
        {verb: 'beginAuthoring', activity: 'annotate', provider: 'p'},
        {verb: 'beginAuthoring', activity: 'teach', teachKind: 'procedure', runId: 'x'},
        {verb: 'endAuthoring', outcome: 'saved', internal: 'x'},
    ];
    for (const payload of payloads) {
        badArgs(() => parseProductCommand(payload));
    }
});

test('dispatchProductCommand executes nothing when the envelope carries unknown fields', async () => {
    const {product, calls} = stubProduct();
    await rejectsCode(
        dispatchProductCommand(product, {verb: 'startTask', prompt: 'go', model: 'evil'}),
        'ERR_BAD_ARGS',
    );
    await rejectsCode(
        dispatchProductCommand(product, {verb: 'approve', taskId: 't', interactionToken: 'tok', sessionId: 'leak'}),
        'ERR_BAD_ARGS',
    );
    assert.deepEqual(calls, [], 'a rejected envelope must not touch the controller');
});

test('dispatchProductCommand routes each verb to exactly one controller method', async () => {
    const commands: Array<{command: Record<string, unknown>; method: string; args: unknown[]}> = [
        {command: {verb: 'workspaceView'}, method: 'workspaceView', args: []},
        {command: {verb: 'modelStatus'}, method: 'modelStatus', args: []},
        {
            command: {verb: 'configureModel', provider: 'p', model: 'm', baseUrl: 'https://example.test/v1', apiKey: 'k', thinkingLevel: 'high'},
            method: 'configureModel',
            args: [{provider: 'p', model: 'm', baseUrl: 'https://example.test/v1', apiKey: 'k', thinkingLevel: 'high'}],
        },
        {command: {verb: 'listTasks'}, method: 'listTasks', args: []},
        {command: {verb: 'startTask', prompt: ' go '}, method: 'startTask', args: [{prompt: 'go'}]},
        {command: {verb: 'taskView', taskId: 't'}, method: 'taskView', args: ['t']},
        {command: {verb: 'events', taskId: 't', afterSeq: 4}, method: 'events', args: ['t', 4]},
        {command: {verb: 'pauseTask', taskId: 't'}, method: 'pauseTask', args: [{taskId: 't'}]},
        {command: {verb: 'resumeTask', taskId: 't'}, method: 'resumeTask', args: [{taskId: 't'}]},
        {command: {verb: 'stopTask', taskId: 't'}, method: 'stopTask', args: [{taskId: 't'}]},
        {command: {verb: 'retryTask', taskId: 't'}, method: 'retryTask', args: [{taskId: 't'}]},
        {command: {verb: 'saveAutomation', taskId: 't', name: 'saved'}, method: 'saveAutomation', args: [{taskId: 't', name: 'saved'}]},
        {command: {verb: 'approve', taskId: 't', interactionToken: 'tok'}, method: 'approveTask', args: [{taskId: 't', interactionToken: 'tok'}]},
        {command: {verb: 'deny', taskId: 't', interactionToken: 'tok', reason: 'r'}, method: 'denyTask', args: [{taskId: 't', interactionToken: 'tok', reason: 'r'}]},
        {command: {verb: 'answer', taskId: 't', interactionToken: 'tok', value: 5}, method: 'answerTask', args: [{taskId: 't', interactionToken: 'tok', value: 5}]},
        {command: {verb: 'recovery', taskId: 't', interactionToken: 'tok', optionId: 'o'}, method: 'chooseRecoveryTask', args: [{taskId: 't', interactionToken: 'tok', optionId: 'o'}]},
        {command: {verb: 'takeover', taskId: 't', interactionToken: 'tok', mode: 'manual'}, method: 'beginGuidanceTask', args: [{taskId: 't', interactionToken: 'tok', mode: 'manual'}]},
        {command: {verb: 'returnControl', taskId: 't', interactionToken: 'tok', mode: 'teach', savedReference: 'procedure:x'}, method: 'returnControlTask', args: [{taskId: 't', interactionToken: 'tok', mode: 'teach', savedReference: 'procedure:x'}]},
        {command: {verb: 'beginAuthoring', activity: 'annotate'}, method: 'beginAuthoring', args: [{activity: 'annotate'}]},
        {command: {verb: 'endAuthoring', outcome: 'discarded'}, method: 'endAuthoring', args: [{outcome: 'discarded'}]},
        {command: {verb: 'librarySummary'}, method: 'librarySummary', args: []},
    ];
    for (const entry of commands) {
        const {product, calls} = stubProduct();
        await dispatchProductCommand(product, entry.command);
        assert.deepEqual(calls, [{method: entry.method, args: entry.args}],
            `${entry.command.verb} dispatches exactly one ${entry.method} call`);
    }
});

test('dispatchProductCommand maps missing task/interaction results to ERR_NOT_FOUND', async () => {
    const missing = stubProduct({taskView: () => null});
    await rejectsCode(dispatchProductCommand(missing.product, {verb: 'taskView', taskId: 'gone'}), 'ERR_NOT_FOUND');
    const staleDecision = stubProduct({approveTask: () => Promise.resolve(null)});
    await rejectsCode(
        dispatchProductCommand(staleDecision.product, {verb: 'approve', taskId: 'gone', interactionToken: 'tok'}),
        'ERR_NOT_FOUND',
    );
    const noLibrary = stubProduct({librarySummary: () => Promise.resolve(null)});
    await rejectsCode(dispatchProductCommand(noLibrary.product, {verb: 'librarySummary'}), 'ERR_LIBRARY_UNAVAILABLE');
});

test('dispatchProductCommand preserves controller product errors unchanged', async () => {
    const {product} = stubProduct({
        approveTask: () => Promise.reject(new ProductFaultError(productFault({code: 'ERR_STALE', category: 'stale', message: 'interaction is stale', retryable: false, suggestedActions: ['refresh'], owner: 'product'}))),
    });
    await rejectsCode(
        dispatchProductCommand(product, {verb: 'approve', taskId: 't', interactionToken: 'stale-token'}),
        'ERR_STALE',
    );
    const conflict = stubProduct({
        beginAuthoring: () => {throw new ProductFaultError(productFault({code: 'ERR_ACTIVITY_CONFLICT', category: 'conflict', message: 'workspace owned', retryable: true, suggestedActions: ['retry'], owner: 'workspace'}));},
    });
    await rejectsCode(
        dispatchProductCommand(conflict.product, {verb: 'beginAuthoring', activity: 'annotate'}),
        'ERR_ACTIVITY_CONFLICT',
    );
});


test('Workbench commands are bounded and programClose fails closed on non-boolean discardChanges', () => {
    assert.deepEqual(parseProductCommand({verb: 'chatAppendUser', chatId: 'chat-1', text: 'hello', tabName: 'page-1'}), {verb: 'chatAppendUser', chatId: 'chat-1', text: 'hello', tabName: 'page-1'});
    assert.deepEqual(parseProductCommand({verb: 'programClose', documentId: 'doc-1', discardChanges: true}), {verb: 'programClose', documentId: 'doc-1', discardChanges: true});
    assert.deepEqual(parseProductCommand({verb: 'resourceRename', documentId: 'resource-1', newName: 'sign-in'}), {verb: 'resourceRename', documentId: 'resource-1', newName: 'sign-in'});
    assert.throws(() => parseProductCommand({verb: 'programClose', documentId: 'doc-1', discardChanges: 'yes'}), /discardChanges must be a boolean/);
    assert.throws(() => parseProductCommand({verb: 'resourceRename', documentId: 'resource-1', newName: 'sign-in', selector: '#hidden'}), /unexpected field 'selector'/);
    assert.throws(() => parseProductCommand({verb: 'workbenchSnapshot', raw: true}), /unexpected field/);
});

test('chatAppendUser accepts bounded text/image attachments and rejects forged payload metadata', () => {
    const textAttachment = {
        attachmentId: 'notes-1',
        name: 'notes.txt',
        kind: 'text',
        mediaType: 'text/plain',
        size: 5,
        text: 'hello',
    } as const;
    assert.deepEqual(
        parseProductCommand({verb: 'chatAppendUser', chatId: 'chat-1', text: '', attachments: [textAttachment]}),
        {verb: 'chatAppendUser', chatId: 'chat-1', text: '', attachments: [textAttachment]},
    );
    const imageAttachment = {
        attachmentId: 'pixel-1',
        name: 'pixel.png',
        kind: 'image',
        mediaType: 'image/png',
        size: 1,
        data: 'AA==',
    } as const;
    assert.deepEqual(
        parseProductCommand({verb: 'chatAppendUser', chatId: 'chat-1', text: 'inspect', attachments: [imageAttachment]}),
        {verb: 'chatAppendUser', chatId: 'chat-1', text: 'inspect', attachments: [imageAttachment]},
    );
    assert.throws(
        () => parseProductCommand({verb: 'chatAppendUser', chatId: 'chat-1', text: '', attachments: []}),
        /include text or an attachment/,
    );
    assert.throws(
        () => parseProductCommand({verb: 'chatAppendUser', chatId: 'chat-1', text: '', attachments: [{...textAttachment, size: 4}]}),
        /size does not match text bytes/,
    );
    assert.throws(
        () => parseProductCommand({verb: 'chatAppendUser', chatId: 'chat-1', text: '', attachments: [{...imageAttachment, data: 'not-base64'}]}),
        /canonical base64/,
    );
    assert.throws(
        () => parseProductCommand({verb: 'chatAppendUser', chatId: 'chat-1', text: '', attachments: [{...textAttachment, selector: '#secret'}]}),
        /unsupported field: selector/,
    );
});


test('Build propose/commit/discard commands are bounded around the current DSL source buffer', () => {
    assert.deepEqual(
        parseProductCommand({verb: 'buildPropose', chatId: 'default', source: 'output ok = input.ok', instruction: 'Add pagination.', programName: 'invoice'}),
        {verb: 'buildPropose', chatId: 'default', source: 'output ok = input.ok', instruction: 'Add pagination.', programName: 'invoice'},
    );
    assert.deepEqual(
        parseProductCommand({verb: 'buildPropose', chatId: 'default', source: '', instruction: 'Create an automation.'}),
        {verb: 'buildPropose', chatId: 'default', source: '', instruction: 'Create an automation.'},
    );
    assert.throws(
        () => parseProductCommand({verb: 'buildPropose', chatId: 'default', source: '', instruction: 'Create it.', documentId: 'hidden'}),
        /unexpected field 'documentId'/,
    );
    assert.deepEqual(parseProductCommand({verb: 'buildCommit', proposalId: 'p1'}), {verb: 'buildCommit', proposalId: 'p1'});
    assert.deepEqual(parseProductCommand({verb: 'buildDiscard', proposalId: 'p1', reason: 'editor changed'}), {verb: 'buildDiscard', proposalId: 'p1', reason: 'editor changed'});
});

test('entityReveal accepts only opaque target + hover/reveal presentation intent', () => {
    assert.deepEqual(
        parseProductCommand({verb: 'entityReveal', revealTarget: 'opaque-1', mode: 'hover', highlightMs: 750}),
        {verb: 'entityReveal', revealTarget: 'opaque-1', mode: 'hover', highlightMs: 750},
    );
    assert.throws(() => parseProductCommand({verb: 'entityReveal', revealTarget: 'opaque-1', mode: 'click'}), /mode must be 'hover' or 'reveal'/);
    assert.throws(() => parseProductCommand({verb: 'entityReveal', revealTarget: 'opaque-1', mode: 'reveal', selector: '#secret'}), /unexpected field 'selector'/);
});

test('programValidateSource accepts DSL source without requiring a persisted document', () => {
    assert.deepEqual(
        parseProductCommand({verb: 'programValidateSource', source: 'output ok = input.ok', programName: 'draft'}),
        {verb: 'programValidateSource', source: 'output ok = input.ok', programName: 'draft'},
    );
    assert.throws(
        () => parseProductCommand({verb: 'programValidateSource', source: 42}),
        /source must be a string/,
    );
});

test('Run Workbench commands are bounded and preserve exact revision/input', () => {
    const sourceHash = `sha256:${'a'.repeat(64)}` as `sha256:${string}`;
    assert.deepEqual(
        parseProductCommand({
            verb: 'runStart',
            automationName: 'invoice',
            expectedRevision: 'rev-7',
            input: {month: '2026-08'},
            breakpoints: [{line: 4, condition: 'eq(input.month, "2026-08")'}, {line: 2}],
        }),
        {
            verb: 'runStart',
            automationName: 'invoice',
            expectedRevision: 'rev-7',
            input: {month: '2026-08'},
            breakpoints: [{line: 2}, {line: 4, condition: 'eq(input.month, "2026-08")'}],
        },
    );
    assert.deepEqual(parseProductCommand({verb: 'runStart', automationName: 'invoice'}), {
        verb: 'runStart', automationName: 'invoice', input: {},
    });
    assert.deepEqual(parseProductCommand({
        verb: 'runStartSource',
        source: 'output ok = input.ok',
        sourceHash,
        automationName: 'invoice',
    }), {
        verb: 'runStartSource',
        source: 'output ok = input.ok',
        sourceHash,
        automationName: 'invoice',
        input: {},
    });
    assert.deepEqual(parseProductCommand({verb: 'runResume', runId: 'run-1'}), {verb: 'runResume', runId: 'run-1'});
    assert.deepEqual(parseProductCommand({verb: 'runRestart', runId: 'run-1'}), {verb: 'runRestart', runId: 'run-1'});
    assert.throws(() => parseProductCommand({verb: 'runStart', automationName: 'invoice', input: []}), /input must be an object/);
    assert.throws(() => parseProductCommand({verb: 'runStart', automationName: 'invoice', expectedRevision: '  '}), /expectedRevision must be a non-empty string/);
    assert.throws(() => parseProductCommand({verb: 'runStartSource', source: 'output ok = true'}), /sourceHash/u);
    assert.throws(() => parseProductCommand({verb: 'runStartSource', source: 'output ok = true', sourceHash: 'sha256:stale'}), /sha256 source revision/u);
    assert.throws(
        () => parseProductCommand({verb: 'runStart', automationName: 'invoice', breakpoints: [{line: 2, condition: 'len(input.items)'}]}),
        /condition must return boolean/,
    );
    assert.throws(
        () => parseProductCommand({verb: 'runStart', automationName: 'invoice', breakpoints: [{line: 2}, {line: 2}]}),
        /duplicate breakpoint line/,
    );
});
