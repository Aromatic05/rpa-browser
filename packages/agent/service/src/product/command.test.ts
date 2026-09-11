import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {dispatchProductCommand} from './command/dispatch';
import {parseProductCommand} from './command/parse';
import {ProductFaultError} from '@rpa/shared/product';
import {createWorkbenchFacade, type WorkbenchFacade} from '@rpa/workbench/facade';

const manager = {subscribeActivity: () => () => undefined} as never;

test('Product command parser keeps Untitled Script draft verbs bounded and typed', () => {
    assert.deepEqual(parseProductCommand({verb: 'programDraftGet'}), {verb: 'programDraftGet'});
    assert.deepEqual(parseProductCommand({verb: 'programDraftUpdate', source: 'output ok = true'}), {
        verb: 'programDraftUpdate',
        source: 'output ok = true',
    });
    assert.deepEqual(parseProductCommand({verb: 'programDraftDiscard'}), {verb: 'programDraftDiscard'});
    assert.throws(() => parseProductCommand({verb: 'programDraftUpdate', source: 1}), /source must be a string/u);
    assert.throws(() => parseProductCommand({verb: 'programDraftGet', source: 'unexpected'}), /unexpected field/u);
});

test('Product command dispatch reaches durable Untitled Script state through the Workbench facade', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'product-untitled-'));
    try {
        const first = createWorkbenchFacade({workspace: 'ws', manager, dataDir, now: () => 12});
        await dispatchProductCommand({} as never, {verb: 'programDraftUpdate', source: 'output draft = input.value'}, first);
        const second = createWorkbenchFacade({workspace: 'ws', manager, dataDir});
        assert.deepEqual(await dispatchProductCommand({} as never, {verb: 'programDraftGet'}, second), {
            source: 'output draft = input.value',
            updatedAt: 12,
        });
        assert.deepEqual(await dispatchProductCommand({} as never, {verb: 'programDraftDiscard'}, second), {
            source: '', updatedAt: 0,
        });
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});


test('Product command keeps active-turn amendment distinct from a new Chat turn', async () => {
    assert.deepEqual(parseProductCommand({verb: 'chatAmend', chatId: 'chat-1', text: 'change course'}), {
        verb: 'chatAmend', chatId: 'chat-1', text: 'change course',
    });
    assert.throws(
        () => parseProductCommand({verb: 'chatAmend', chatId: 'chat-1', text: 'x', attachments: []}),
        /unexpected field/u,
    );
    const calls: unknown[] = [];
    const workbench = {
        chatAmend: async (input: unknown) => {
            calls.push(input);
            return {ok: false as const, reason: 'not_running' as const};
        },
    } as unknown as WorkbenchFacade;
    assert.deepEqual(
        await dispatchProductCommand({} as never, {verb: 'chatAmend', chatId: 'chat-1', text: 'change course'}, workbench),
        {ok: false, reason: 'not_running'},
    );
    assert.deepEqual(calls, [{chatId: 'chat-1', text: 'change course'}]);
});

test('Product command exposes Chat growth only through the bounded sequence delta query', async () => {
    assert.deepEqual(parseProductCommand({verb: 'chatEvents', chatId: 'chat-1', afterSeq: 41}), {
        verb: 'chatEvents', chatId: 'chat-1', afterSeq: 41,
    });
    assert.throws(() => parseProductCommand({verb: 'chatEvents', chatId: 'chat-1', afterSeq: -1}), /non-negative integer/u);
    assert.throws(() => parseProductCommand({verb: 'chatEvents', chatId: 'chat-1', afterSeq: 1.5}), /non-negative integer/u);
    const calls: unknown[] = [];
    const workbench = {
        chatEvents: (chatId: string, afterSeq: number) => {
            calls.push({chatId, afterSeq});
            return {
                chatId, afterSeq, lastSeq: afterSeq, title: 'Chat', updatedAt: 1, activeBranchId: 'main',
                status: 'unchanged', branchUpserts: [], turnUpserts: [], blockUpserts: [],
            };
        },
    } as unknown as WorkbenchFacade;
    const result = await dispatchProductCommand(
        {} as never,
        {verb: 'chatEvents', chatId: 'chat-1', afterSeq: 41},
        workbench,
    );
    assert.equal((result as {status?: string}).status, 'unchanged');
    assert.deepEqual(calls, [{chatId: 'chat-1', afterSeq: 41}]);
});

test('Product command keeps Run history bounded and dispatches only the typed page query', async () => {
    assert.deepEqual(parseProductCommand({verb: 'runHistory', limit: 25, cursor: 'run-history:25'}), {
        verb: 'runHistory', limit: 25, cursor: 'run-history:25',
    });
    assert.throws(() => parseProductCommand({verb: 'runHistory', limit: 101}), /integer between 1 and 100/u);
    assert.throws(() => parseProductCommand({verb: 'runHistory', cursor: ''}), /non-empty string/u);
    const calls: unknown[] = [];
    const workbench = {
        runHistory: (query: unknown) => {
            calls.push(query);
            return {items: [], nextCursor: 'run-history:50'};
        },
    } as unknown as WorkbenchFacade;
    assert.deepEqual(
        await dispatchProductCommand(
            {} as never,
            {verb: 'runHistory', limit: 25, cursor: 'run-history:25'},
            workbench,
        ),
        {items: [], nextCursor: 'run-history:50'},
    );
    assert.deepEqual(calls, [{limit: 25, cursor: 'run-history:25'}]);
});

test('Product command owns the formal Run approval actor and rejects caller-supplied authority metadata', async () => {
    assert.deepEqual(parseProductCommand({verb: 'runApprove', runId: 'run-1', interactionId: 'interaction-1'}), {
        verb: 'runApprove', runId: 'run-1', interactionId: 'interaction-1',
    });
    assert.deepEqual(parseProductCommand({verb: 'runDeny', runId: 'run-1', interactionId: 'interaction-2', reason: 'not now'}), {
        verb: 'runDeny', runId: 'run-1', interactionId: 'interaction-2', reason: 'not now',
    });
    assert.throws(
        () => parseProductCommand({verb: 'runApprove', runId: 'run-1', interactionId: 'interaction-1', decidedBy: 'hostile-page'}),
        /unexpected field/u,
        'untrusted callers cannot choose the audit actor',
    );

    const calls: unknown[] = [];
    const workbench = {
        runApprove: async (...args: unknown[]) => {calls.push({kind: 'approve', args}); return {ok: false, run: null, reason: 'fixture'};},
        runDeny: async (...args: unknown[]) => {calls.push({kind: 'deny', args}); return {ok: false, run: null, reason: 'fixture'};},
    } as unknown as WorkbenchFacade;
    await dispatchProductCommand({} as never, {verb: 'runApprove', runId: 'run-1', interactionId: 'interaction-1'}, workbench);
    await dispatchProductCommand({} as never, {verb: 'runDeny', runId: 'run-1', interactionId: 'interaction-2', reason: 'not now'}, workbench);
    assert.deepEqual(calls, [
        {kind: 'approve', args: ['run-1', 'interaction-1', 'product-user']},
        {kind: 'deny', args: ['run-1', 'interaction-2', 'product-user', 'not now']},
    ]);
});

test('Workbench domain failures map to stable Product categories and internal failures stay internal', async () => {
    const domainError = (code: string, message: string): Error & {code: string} =>
        Object.assign(new Error(message), {code});
    const internal = domainError('ERR_WORKBENCH_DRAFT_STORAGE', 'corrupt durable draft');
    const workbench = {
        chatGet: () => {throw domainError('ERR_CHAT_NOT_FOUND', 'chat missing does not exist');},
        chatCreate: () => {throw domainError('ERR_CHAT_EXISTS', 'chat duplicate already exists');},
        chatBranch: async () => {throw domainError('ERR_CHAT_BRANCH_ACTIVE', 'Chat history is active');},
        programDraftGet: () => {throw internal;},
    } as unknown as WorkbenchFacade;

    await assert.rejects(
        () => dispatchProductCommand({} as never, {verb: 'chatGet', chatId: 'missing'}, workbench),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_NOT_FOUND',
    );
    await assert.rejects(
        () => dispatchProductCommand({} as never, {verb: 'chatCreate', title: 'duplicate'}, workbench),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_CONFLICT',
    );
    await assert.rejects(
        () => dispatchProductCommand({} as never, {verb: 'chatBranch', chatId: 'chat-1', turnId: 'turn-1'}, workbench),
        (error: unknown) => error instanceof ProductFaultError && error.fault.code === 'ERR_BAD_STATE',
    );
    await assert.rejects(
        () => dispatchProductCommand({} as never, {verb: 'programDraftGet'}, workbench),
        (error: unknown) => error === internal,
        'unknown storage/corruption failures must not be relabeled as user bad args',
    );
});
