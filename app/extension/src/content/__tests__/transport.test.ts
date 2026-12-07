import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createProductHttpClient,
    dispatchProductRequest,
    productReplyFromAction,
} from '../../shared/product_transport.js';
import type { ProductBackendClient, ProductRequest, WorkbenchProductRequest } from '../../shared/product_transport.js';
import {ProductFaultError, productFault} from '@rpa/shared/product';

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type CapturedCall = { url: string; method: string; body: string | undefined };

const captureFetch = (respond: (url: string, init: RequestInit | undefined) => Response | Promise<Response>) => {
    const calls: CapturedCall[] = [];
    const fetcher: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : (input as URL).toString();
        const method = init?.method ?? 'GET';
        calls.push({ url, method, body: init && typeof init.body === 'string' ? init.body : undefined });
        return await respond(url, init);
    };
    return { calls, fetcher };
};

test('http client maps product intents to the real /agent/product routes', async () => {
    const { calls, fetcher } = captureFetch((url) => {
        if (url.endsWith('/events')) {
            return json({ events: [], nextSeq: 0, gap: false });
        }
        if (url.includes('/pause') || url.includes('/resume') || url.includes('/stop') || url.includes('/retry') || url.includes('/approve') || url.includes('/deny')
            || url.includes('/answer') || url.includes('/recovery') || url.includes('/takeover')
            || url.includes('/return-control')) {
            return json({ taskId: 'task-1', status: 'running', title: 't', promptSummary: 't' });
        }
        return json({});
    });
    const client = createProductHttpClient({ baseUrl: 'http://127.0.0.1:7432', fetch: fetcher });

    await client.startTask('fill the form');
    await client.workspaceView();
    await client.listTasks();
    await client.taskView('task-1');
    await client.taskDiagnostics?.('task-1');
    await client.events('task-1', 3);
    await client.pauseTask('task-1');
    await client.resumeTask('task-1');
    await client.stopTask('task-1');
    await client.retryTask('task-1');
    await client.approve('task-1', 'tok-1');
    await client.deny('task-1', 'tok-1', 'not that');
    await client.answer('task-1', 'tok-1', '42');
    await client.chooseRecovery('task-1', 'tok-1', 'retry');
    await client.beginGuidance('task-1', 'tok-1', 'teach');
    await client.returnControl('task-1', 'tok-1', 'manual');
    await client.beginAuthoring({ activity: 'teach', teachKind: 'procedure' });
    await client.beginAuthoring({ activity: 'annotate' });
    await client.endAuthoring('saved');
    await client.librarySummary();

    const expected: Array<[string, string, string | undefined]> = [
        ['POST', '/agent/product/tasks', '{"prompt":"fill the form"}'],
        ['GET', '/agent/product', undefined],
        ['GET', '/agent/product/tasks', undefined],
        ['GET', '/agent/product/tasks/task-1', undefined],
        ['GET', '/agent/product/tasks/task-1/diagnostics', undefined],
        ['GET', '/agent/product/tasks/task-1/events?afterSeq=3', undefined],
        ['POST', '/agent/product/tasks/task-1/pause', '{}'],
        ['POST', '/agent/product/tasks/task-1/resume', '{}'],
        ['POST', '/agent/product/tasks/task-1/stop', '{}'],
        ['POST', '/agent/product/tasks/task-1/retry', '{}'],
        ['POST', '/agent/product/tasks/task-1/approve', '{"interactionToken":"tok-1"}'],
        ['POST', '/agent/product/tasks/task-1/deny', '{"interactionToken":"tok-1","reason":"not that"}'],
        ['POST', '/agent/product/tasks/task-1/answer', '{"interactionToken":"tok-1","value":"42"}'],
        ['POST', '/agent/product/tasks/task-1/recovery', '{"interactionToken":"tok-1","optionId":"retry"}'],
        ['POST', '/agent/product/tasks/task-1/takeover', '{"interactionToken":"tok-1","mode":"teach"}'],
        ['POST', '/agent/product/tasks/task-1/return-control', '{"interactionToken":"tok-1","mode":"manual"}'],
        ['POST', '/agent/product/authoring/begin', '{"activity":"teach","teachKind":"procedure"}'],
        ['POST', '/agent/product/authoring/begin', '{"activity":"annotate"}'],
        ['POST', '/agent/product/authoring/end', '{"outcome":"saved"}'],
        ['GET', '/agent/product/library', undefined],
    ];
    assert.equal(calls.length, expected.length, 'one request per product command');
    calls.forEach((call, index) => {
        const [method, route, body] = expected[index];
        assert.equal(call.method, method, `method for ${route}`);
        assert.equal(call.url, `http://127.0.0.1:7432${route}`, `route for ${route}`);
        assert.equal(call.body, body, `body for ${route}`);
    });
});

test('deny carries an optional requestedAlternative without inventing one', async () => {
    const { calls, fetcher } = captureFetch(() => json({ taskId: 't', status: 'running', title: '', promptSummary: '' }));
    const client = createProductHttpClient({ baseUrl: 'http://127.0.0.1:7433', fetch: fetcher });
    await client.deny('t', 'tok', 'reason');
    assert.equal(calls[0].body, '{"interactionToken":"tok","reason":"reason"}');
});

test('http client preserves canonical ProductFault and never promotes raw response detail', async () => {
    const canonical = productFault({
        code: 'ERR_STALE',
        category: 'stale',
        message: 'This view is out of date. Refresh and try again.',
        retryable: false,
        suggestedActions: ['refresh'],
        owner: 'product',
    });
    const {fetcher} = captureFetch(() => json({
        fault: canonical,
        error: 'RAW_PROVIDER_SENTINEL',
        request_id: 'req-sensitive',
    }, 409));
    const client = createProductHttpClient({baseUrl: 'http://127.0.0.1:7434', fetch: fetcher});
    await assert.rejects(client.workspaceView(), (error: unknown) => {
        assert.ok(error instanceof ProductFaultError);
        assert.deepEqual(error.fault, canonical);
        assert.equal(error.message.includes('RAW_PROVIDER_SENTINEL'), false);
        return true;
    });
});

test('legacy HTTP failures receive one safe ProductFault fallback without raw body text', async () => {
    const cases: Array<[number, string]> = [
        [409, 'conflict'],
        [401, 'credential'],
        [400, 'precondition'],
        [500, 'transport'],
    ];
    for (const [status, category] of cases) {
        const body = {code: 'LEGACY_CODE', error: 'RAW_LEGACY_SENTINEL', request_id: 'req-sensitive'};
        const { fetcher } = captureFetch(() => json(body, status));
        const client = createProductHttpClient({ baseUrl: 'http://127.0.0.1:7434', fetch: fetcher });
        await assert.rejects(
            client.workspaceView(),
            (error: unknown) => error instanceof ProductFaultError
                && error.fault.category === category
                && !error.fault.message.includes('RAW_LEGACY_SENTINEL'),
        );
    }
});

test('http client classifies a network failure as a safe retryable transport fault', async () => {
    const { fetcher } = captureFetch(() => {
        throw new TypeError('Failed to fetch');
    });
    const client = createProductHttpClient({ baseUrl: 'http://127.0.0.1:7435', fetch: fetcher });
    await assert.rejects(
        client.workspaceView(),
        (error: unknown) => error instanceof ProductFaultError
            && error.fault.category === 'transport'
            && error.fault.retryable
            && !error.fault.message.includes('Failed to fetch'),
    );
});

test('http client rejects a non-http base URL', () => {
    assert.throws(
        () => createProductHttpClient({ baseUrl: 'agentservice' }),
        (error: unknown) => error instanceof ProductFaultError
            && error.fault.code === 'ERR_BAD_ARGS'
            && error.fault.category === 'precondition',
    );
});

test('dispatchProductRequest forwards every product verb to the backend client', async () => {
    const dispatched: string[] = [];
    const client: ProductBackendClient = {
        workspaceView: () => { dispatched.push('workspaceView'); return Promise.resolve({}); },
        modelStatus: () => {dispatched.push('modelStatus'); return Promise.resolve({configured: true, credentialConfigured: true, thinkingLevel: 'medium'});},
        configureModel: (input) => {
            dispatched.push(`configureModel:${input.thinkingLevel ?? 'unset'}`);
            return Promise.resolve({configured: true, credentialConfigured: true, thinkingLevel: input.thinkingLevel});
        },
        testModel: (input) => {
            dispatched.push(`testModel:${input.model}`);
            return Promise.resolve({ok: true, statusCode: 200, message: 'Connection verified.', latencyMs: 10});
        },
        listTasks: () => { dispatched.push('listTasks'); return Promise.resolve({ active: [], history: [] }); },
        startTask: () => { dispatched.push('startTask'); return Promise.resolve({}); },
        taskView: () => { dispatched.push('taskView'); return Promise.resolve({}); },
        taskDiagnostics: () => {dispatched.push('taskDiagnostics'); return Promise.resolve({} as never);},
        events: () => { dispatched.push('events'); return Promise.resolve({ events: [], nextSeq: 0, gap: false }); },
        pauseTask: () => { dispatched.push('pauseTask'); return Promise.resolve({}); },
        resumeTask: () => { dispatched.push('resumeTask'); return Promise.resolve({}); },
        saveAutomation: (_taskId, name) => { dispatched.push('saveAutomation'); return Promise.resolve({saved: true, name}); },
        stopTask: () => { dispatched.push('stopTask'); return Promise.resolve({}); },
        retryTask: () => { dispatched.push('retryTask'); return Promise.resolve({}); },
        approve: () => { dispatched.push('approve'); return Promise.resolve({}); },
        deny: () => { dispatched.push('deny'); return Promise.resolve({}); },
        answer: () => { dispatched.push('answer'); return Promise.resolve({}); },
        chooseRecovery: () => { dispatched.push('recovery'); return Promise.resolve({}); },
        beginGuidance: () => { dispatched.push('takeover'); return Promise.resolve({}); },
        returnControl: () => { dispatched.push('returnControl'); return Promise.resolve({}); },
        beginAuthoring: () => { dispatched.push('beginAuthoring'); return Promise.resolve({}); },
        endAuthoring: () => { dispatched.push('endAuthoring'); return Promise.resolve({}); },
        librarySummary: () => { dispatched.push('librarySummary'); return Promise.resolve({}); },
    };
    const { dispatchProductRequest } = await import('../../shared/product_transport.js');
    const verbs: Array<{ request: ProductRequest; name: string }> = [
        { request: { verb: 'workspaceView' }, name: 'workspaceView' },
        {request: {verb: 'modelStatus'}, name: 'modelStatus'},
        {request: {verb: 'configureModel', provider: 'p', model: 'm', baseUrl: 'https://example.test/v1', thinkingLevel: 'high'}, name: 'configureModel:high'},
        {request: {verb: 'testModel', provider: 'p', model: 'm', baseUrl: 'https://example.test/v1'}, name: 'testModel:m'},
        { request: { verb: 'listTasks' }, name: 'listTasks' },
        { request: { verb: 'startTask', prompt: 'p' }, name: 'startTask' },
        { request: { verb: 'taskView', taskId: 't' }, name: 'taskView' },
        { request: { verb: 'taskDiagnostics', taskId: 't' }, name: 'taskDiagnostics' },
        { request: { verb: 'events', taskId: 't', afterSeq: 0 }, name: 'events' },
        { request: { verb: 'pauseTask', taskId: 't' }, name: 'pauseTask' },
        { request: { verb: 'resumeTask', taskId: 't' }, name: 'resumeTask' },
        { request: { verb: 'saveAutomation', taskId: 't', name: 'saved' }, name: 'saveAutomation' },
        { request: { verb: 'stopTask', taskId: 't' }, name: 'stopTask' },
        { request: { verb: 'retryTask', taskId: 't' }, name: 'retryTask' },
        { request: { verb: 'approve', taskId: 't', interactionToken: 'tok' }, name: 'approve' },
        { request: { verb: 'deny', taskId: 't', interactionToken: 'tok', reason: 'r' }, name: 'deny' },
        { request: { verb: 'answer', taskId: 't', interactionToken: 'tok', value: 1 }, name: 'answer' },
        { request: { verb: 'recovery', taskId: 't', interactionToken: 'tok', optionId: 'o' }, name: 'recovery' },
        { request: { verb: 'takeover', taskId: 't', interactionToken: 'tok', mode: 'manual' }, name: 'takeover' },
        { request: { verb: 'returnControl', taskId: 't', interactionToken: 'tok', mode: 'manual' }, name: 'returnControl' },
        { request: { verb: 'beginAuthoring', activity: 'teach', teachKind: 'recovery' }, name: 'beginAuthoring' },
        { request: { verb: 'beginAuthoring', activity: 'annotate' }, name: 'beginAuthoring' },
        { request: { verb: 'endAuthoring', outcome: 'discarded' }, name: 'endAuthoring' },
        { request: { verb: 'librarySummary' }, name: 'librarySummary' },
    ];
    for (const entry of verbs) {
        await dispatchProductRequest(client, entry.request);
    }
    assert.deepEqual(dispatched, verbs.map((entry) => entry.name));
});

test('Workbench Run transport preserves conditional breakpoint objects without flattening them to lines', async () => {
    const calls: unknown[][] = [];
    const client = {
        workbench: {
            runStart: async (...args: unknown[]) => {
                calls.push(args);
                return {status: 'duplicate', runId: 'run-1'};
            },
            runStartSource: async (...args: unknown[]) => {
                calls.push(args);
                return {status: 'duplicate', runId: 'run-2'};
            },
        },
    } as unknown as ProductBackendClient;
    const {dispatchProductRequest} = await import('../../shared/product_transport.js');
    const breakpoints = [{line: 2}, {line: 4, condition: 'eq(input.ready, true)'}] as const;
    const sourceHash = `sha256:${'a'.repeat(64)}` as `sha256:${string}`;
    const requests: WorkbenchProductRequest[] = [
        {verb: 'runStart', automationName: 'invoice', expectedRevision: 'rev-1', input: {ready: true}, breakpoints},
        {verb: 'runStartSource', source: 'output result = input.ready', sourceHash, automationName: 'invoice', input: {ready: true}, breakpoints},
    ];
    for (const request of requests) {await dispatchProductRequest(client, request);}
    assert.deepEqual(calls, [
        ['invoice', 'rev-1', {ready: true}, breakpoints],
        ['output result = input.ready', sourceHash, 'invoice', {ready: true}, breakpoints],
    ]);
});

test('Workbench Run interaction decisions preserve exact Run and interaction identity', async () => {
    const calls: Array<{name: string; args: unknown[]}> = [];
    const client = {
        workbench: {
            runApprove: async (...args: unknown[]) => {
                calls.push({name: 'approve', args});
                return {ok: true, run: null};
            },
            runDeny: async (...args: unknown[]) => {
                calls.push({name: 'deny', args});
                return {ok: true, run: null};
            },
        },
    } as unknown as ProductBackendClient;
    await dispatchProductRequest(client, {verb: 'runApprove', runId: 'run-9', interactionId: 'interaction-3'});
    await dispatchProductRequest(client, {verb: 'runDeny', runId: 'run-9', interactionId: 'interaction-4', reason: 'not now'});
    assert.deepEqual(calls, [
        {name: 'approve', args: ['run-9', 'interaction-3']},
        {name: 'deny', args: ['run-9', 'interaction-4', 'not now']},
    ]);
});

test('Workbench Chat transport forwards attachment payloads without flattening them into message text', async () => {
    const calls: unknown[][] = [];
    const client = {
        workbench: {
            chatAppendUser: async (...args: unknown[]) => {
                calls.push(args);
                return {chat: {chatId: 'chat-1', title: 'Chat', blocks: []}, turn: {turnId: 'turn-1'}};
            },
        },
    } as unknown as ProductBackendClient;
    const attachments = [{
        attachmentId: 'notes-1',
        name: 'notes.txt',
        kind: 'text' as const,
        mediaType: 'text/plain',
        size: 5,
        text: 'hello',
    }];
    await dispatchProductRequest(client, {verb: 'chatAppendUser', chatId: 'chat-1', text: '', attachments});
    assert.deepEqual(calls, [['chat-1', '', attachments, undefined]]);
});



test('Workbench active-turn amendment transport stays distinct from chatAppendUser', async () => {
    const calls: unknown[][] = [];
    const client = {
        workbench: {
            chatAmend: async (...args: unknown[]) => {
                calls.push(args);
                return {ok: false, reason: 'not_running'};
            },
        },
    } as unknown as ProductBackendClient;
    const {dispatchProductRequest} = await import('../../shared/product_transport.js');
    const result = await dispatchProductRequest(client, {verb: 'chatAmend', chatId: 'chat-1', text: 'use the other tab'});
    assert.deepEqual(calls, [['chat-1', 'use the other tab']]);
    assert.deepEqual(result, {ok: false, reason: 'not_running'});
});

test('Workbench resource rename transport forwards stable document identity plus the new resource name', async () => {
    const calls: unknown[][] = [];
    const client = {
        workbench: {
            resourceRename: async (...args: unknown[]) => {
                calls.push(args);
                return {ok: false, code: 'ERR_RESOURCE_CONFLICT', document: {}};
            },
        },
    } as unknown as ProductBackendClient;
    const {dispatchProductRequest} = await import('../../shared/product_transport.js');
    await dispatchProductRequest(client, {verb: 'resourceRename', documentId: 'resource-doc-1', newName: 'sign-in'});
    assert.deepEqual(calls, [['resource-doc-1', 'sign-in']]);
});

test('dispatchProductRequest rejects an untrusted unsupported Thinking level before calling model settings', async () => {
    let calls = 0;
    const client = {
        workspaceView: async () => ({}),
        configureModel: async () => {
            calls += 1;
            return {configured: true, credentialConfigured: true};
        },
    } as unknown as ProductBackendClient;
    const {dispatchProductRequest} = await import('../../shared/product_transport.js');
    await assert.rejects(
        () => dispatchProductRequest(client, {
            verb: 'configureModel',
            provider: 'p',
            model: 'm',
            baseUrl: 'https://example.test/v1',
            thinkingLevel: 'ultra',
        } as unknown as ProductRequest),
        (error: unknown) => error instanceof ProductFaultError
            && error.fault.code === 'ERR_BAD_ARGS'
            && error.fault.category === 'precondition',
    );
    assert.equal(calls, 0);
});

test('productReplyFromAction converts an agent.product result into a UI reply payload', () => {
    const reply = productReplyFromAction({
        v: 1,
        type: 'agent.product.result',
        replyTo: 'req-1',
        payload: { taskId: 'task-1', status: 'running' },
    });
    assert.deepEqual(reply, { ok: true, data: { taskId: 'task-1', status: 'running' } });
});

test('productReplyFromAction preserves canonical ProductFault and ignores raw Action message', () => {
    const fault = productFault({
        code: 'ERR_ACTIVITY_CONFLICT',
        category: 'conflict',
        message: 'The workspace is already in use by another activity.',
        retryable: true,
        suggestedActions: ['retry'],
        owner: 'workspace',
    });
    const reply = productReplyFromAction({
        v: 1,
        type: 'agent.product.failed',
        replyTo: 'req-1',
        payload: {code: 'ERR_CONFLICT', message: 'RAW_ACTION_SENTINEL', details: {productFault: fault}},
    });
    assert.equal(reply.ok, false);
    if (reply.ok) {throw new Error('expected failed product reply');}
    assert.deepEqual(reply.error, fault);
    assert.equal(reply.error.message.includes('RAW_ACTION_SENTINEL'), false);
});

test('productReplyFromAction gives legacy Action failures one safe fallback classification', () => {
    const cases: Array<[string, string]> = [
        ['ERR_STALE', 'stale'],
        ['ERR_NOT_FOUND', 'stale'],
        ['ERR_CONFLICT', 'conflict'],
        ['ERR_BAD_STATE', 'precondition'],
        ['ERR_BAD_ARGS', 'precondition'],
        ['ERR_TIMEOUT', 'transport'],
        ['ERR_WEIRD', 'internal'],
    ];
    for (const [code, expected] of cases) {
        const reply = productReplyFromAction({
            v: 1,
            type: 'agent.product.failed',
            replyTo: 'req-1',
            payload: {
                code,
                message: 'RAW_ACTION_SENTINEL',
            },
        });
        assert.equal(reply.ok, false, `${code} must fail`);
        if (reply.ok) {throw new Error('expected failed product reply');}
        assert.equal(reply.error.category, expected, `${code} classifies as ${expected}`);
        assert.equal(reply.error.message.includes('RAW_ACTION_SENTINEL'), false);
    }
});
test('Workbench Untitled Script transport forwards get update and discard without inventing a Program identity', async () => {
    const calls: unknown[][] = [];
    const client = {
        workbench: {
            programDraftGet: async (...args: unknown[]) => {calls.push(['get', ...args]); return {source: 'old', updatedAt: 1};},
            programDraftUpdate: async (...args: unknown[]) => {calls.push(['update', ...args]); return {source: args[0], updatedAt: 2};},
            programDraftDiscard: async (...args: unknown[]) => {calls.push(['discard', ...args]); return {source: '', updatedAt: 0};},
        },
    } as unknown as ProductBackendClient;
    const {dispatchProductRequest} = await import('../../shared/product_transport.js');
    await dispatchProductRequest(client, {verb: 'programDraftGet'});
    await dispatchProductRequest(client, {verb: 'programDraftUpdate', source: 'output latest = true'});
    await dispatchProductRequest(client, {verb: 'programDraftDiscard'});
    assert.deepEqual(calls, [
        ['get'],
        ['update', 'output latest = true'],
        ['discard'],
    ]);
});
