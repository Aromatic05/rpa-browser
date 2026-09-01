import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bodyText,
    clickAction,
    clickTab,
    composerText,
    flush,
    idleView,
    libraryView,
    mount,
    openPanel,
    tabLabels,
    typeIntoComposer,
    type MountResult,
} from './harness.js';
import type {
    WorkbenchAutomationRun,
    WorkbenchChatBlock,
    WorkbenchChatDocument,
    WorkbenchDocumentService,
    WorkbenchRunStartResult,
    WorkbenchSnapshot,
} from '../model/workbenchDocuments.js';

type ServiceCall = { name: string; args: unknown[] };

type MemoryWorkbench = {
    service: WorkbenchDocumentService;
    calls: ServiceCall[];
    runs: Map<string, WorkbenchAutomationRun>;
    setChat(blocks: WorkbenchChatBlock[]): void;
    startResults: WorkbenchRunStartResult[];
};

const memoryWorkbench = (chatBlocks: WorkbenchChatBlock[] = []): MemoryWorkbench => {
    const calls: ServiceCall[] = [];
    const runs = new Map<string, WorkbenchAutomationRun>();
    const startResults: WorkbenchRunStartResult[] = [];
    let chat: WorkbenchChatDocument = { chatId: 'chat-1', title: 'Chat', blocks: chatBlocks };
    let appended = 0;
    let started = 0;
    const record = (name: string) => (...args: unknown[]): void => {
        calls.push({ name, args });
    };
    const snapshot = (): WorkbenchSnapshot => ({
        workspace: 'ws-1',
        modelConfigured: true,
        defaultChatId: 'chat-1',
        chats: ['chat-1'],
        activeTurns: [],
        runs: [...runs.values()],
    });
    const control = (runId: string, status: WorkbenchAutomationRun['status']) => {
        const run = runs.get(runId);
        if (!run) {
            return Promise.resolve({ ok: false as const, run: null, reason: 'unknown run' });
        }
        const updated: WorkbenchAutomationRun = { ...run, status };
        runs.set(runId, updated);
        return Promise.resolve({ ok: true as const, run: updated });
    };
    const service: WorkbenchDocumentService = {
        snapshot: () => {
            record('snapshot')();
            return Promise.resolve(snapshot());
        },
        openChat: (chatId) => {
            record('openChat')(chatId);
            return Promise.resolve(chat);
        },
        getChat: (chatId) => {
            record('getChat')(chatId);
            return Promise.resolve(chat);
        },
        appendUserMessage: (chatId, text) => {
            record('appendUserMessage')(chatId, text);
            appended += 1;
            chat = {
                ...chat,
                blocks: [
                    ...chat.blocks,
                    { kind: 'user_message', blockId: `u-${String(appended)}`, text, createdAt: 100 },
                    {
                        kind: 'assistant_message',
                        blockId: `a-${String(appended)}`,
                        text: 'Working on it.',
                        status: 'streaming',
                        startedAt: 200,
                    },
                ],
            };
            return Promise.resolve({ chat, turnId: `turn-${String(appended)}` });
        },
        startRun: (automationName, expectedRevision) => {
            record('startRun')(automationName, expectedRevision);
            const queued = startResults.shift();
            if (queued) {
                if (queued.status === 'started') {
                    runs.set(queued.run.runId, queued.run);
                }
                return Promise.resolve(queued);
            }
            started += 1;
            const run: WorkbenchAutomationRun = {
                runId: `run-${String(started)}`,
                automation: { id: automationName, name: automationName, revision: 'rev-1' },
                status: 'running',
                startedAt: 1000,
                location: 'main.step-2',
                progress: { completed: 2, total: 5 },
                action: { verb: 'Fill', entity: 'Delivery address', state: 'started' },
                controls: {
                    pause: { supported: true },
                    resume: { supported: true },
                    stop: { supported: true },
                },
            };
            runs.set(run.runId, run);
            return Promise.resolve({ status: 'started' as const, run });
        },
        getRun: (runId) => {
            record('getRun')(runId);
            return Promise.resolve(runs.get(runId) ?? null);
        },
        runEvents: (runId) => {
            record('runEvents')(runId);
            return Promise.resolve([]);
        },
        pauseRun: (runId) => {
            record('pauseRun')(runId);
            return control(runId, 'paused');
        },
        resumeRun: (runId) => {
            record('resumeRun')(runId);
            return control(runId, 'running');
        },
        stopRun: (runId, reason) => {
            record('stopRun')(runId, reason);
            return control(runId, 'stopped');
        },
    };
    return {
        service,
        calls,
        runs,
        startResults,
        setChat: (blocks) => {
            chat = { ...chat, blocks };
        },
    };
};

const chatCalls = (wb: MemoryWorkbench, name: string): ServiceCall[] =>
    wb.calls.filter((call) => call.name === name);

const startAutomationRun = async (fixture: MountResult): Promise<void> => {
    clickAction(fixture, 'open-palette');
    const automation = fixture.shadow.querySelector(
        '[data-rpa-product-palette-item="automation:Submit weekly report"]',
    ) as HTMLButtonElement;
    automation.click();
    clickAction(fixture, 'run-automation');
    await flush();
};

test('the persistent Chat document renders real backend blocks on open', async () => {
    const wb = memoryWorkbench([
        { kind: 'user_message', blockId: 'b1', text: 'Fill the order form', createdAt: 1 },
        { kind: 'assistant_message', blockId: 'b2', text: 'On it — filling the form.', status: 'streaming', startedAt: 2 },
        {
            kind: 'browser_action',
            blockId: 'b3',
            action: { verb: 'Fill', entity: 'Delivery address', state: 'finished', status: 'succeeded' },
            at: 3,
        },
        {
            kind: 'program_change',
            blockId: 'b4',
            change: { assetKind: 'automation', assetName: 'weekly-report', summary: 'Saved automation weekly-report', at: 4 },
        },
        {
            kind: 'interaction',
            blockId: 'b5',
            interaction: { kind: 'approval', headline: 'Approve publishing the order?', status: 'pending' },
        },
        { kind: 'system_notice', blockId: 'b6', text: 'The page reloaded.', level: 'warning', at: 6 },
    ]);
    const fixture = mount(idleView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        assert.equal(fixture.body.dataset.rpaProductDocument, 'chat');
        const transcript = fixture.shadow.querySelector('.rpa-chat-transcript') as HTMLElement;
        assert.ok(transcript, 'transcript renders from the backend chat document');
        const text = bodyText(fixture);
        assert.match(text, /Fill the order form/);
        assert.match(text, /On it — filling the form\./);
        assert.match(text, /Fill Delivery address/);
        assert.match(text, /Saved automation weekly-report/);
        assert.match(text, /Approve publishing the order\?/);
        assert.match(text, /The page reloaded\./);
        assert.ok(fixture.shadow.querySelector('.rpa-chat-caret'), 'streaming assistant block grows in place');
        for (const banned of ['b1', 'b3', 'blockId', 'presentationActionId']) {
            assert.equal(text.includes(banned), false, `chat must not expose ${banned}`);
        }
        assert.ok(chatCalls(wb, 'snapshot').length > 0, 'initial load pulls the snapshot');
        assert.ok(chatCalls(wb, 'getChat').length > 0, 'initial load pulls the default chat');
    } finally {
        fixture.cleanup();
    }
});

test('the shared Composer Agent mode appends to the current Chat through the service', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(idleView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        typeIntoComposer(fixture, 'Fill the order form');
        clickAction(fixture, 'send');
        await flush();

        assert.deepEqual(chatCalls(wb, 'appendUserMessage').map((call) => call.args), [['chat-1', 'Fill the order form']]);
        assert.equal(fixture.calls.some((call) => call.name === 'startTask'), false, 'legacy startTask stays fallback-only');
        const text = bodyText(fixture);
        assert.match(text, /Fill the order form/);
        assert.match(text, /Working on it\./);
        assert.equal(composerText(fixture).includes('Fill the order form'), false, 'composer clears after send');
    } finally {
        fixture.cleanup();
    }
});

test('starting a saved automation through the service opens a Run tab bound to the real runId', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        assert.deepEqual(chatCalls(wb, 'startRun').map((call) => call.args), [['Submit weekly report', undefined]]);
        assert.equal(fixture.calls.some((call) => call.name === 'runAutomation'), false, 'no legacy runAutomation');
        assert.deepEqual(
            tabLabels(fixture),
            ['Script', 'Chat', 'Automation: Submit weekly report', 'Run: Submit weekly report'],
        );
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');
        const text = bodyText(fixture);
        assert.match(text, /Running/);
        assert.match(text, /Current location: main\.step-2/);
        assert.match(text, /Progress: 2 of 5/);
        assert.match(text, /Action: Fill Delivery address/);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="run:run-1"]'), 'tab is bound to the real runId');
    } finally {
        fixture.cleanup();
    }
});

test('run controls follow backend capabilities and call the run control service', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        clickAction(fixture, 'pause-run');
        await flush();
        assert.deepEqual(chatCalls(wb, 'pauseRun').map((call) => call.args), [['run-1']]);
        assert.match(bodyText(fixture), /Paused/);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="pause-run"]'), null);

        clickAction(fixture, 'resume-run');
        await flush();
        assert.deepEqual(chatCalls(wb, 'resumeRun').map((call) => call.args), [['run-1']]);
        assert.match(bodyText(fixture), /Running/);

        clickAction(fixture, 'stop-run');
        await flush();
        assert.deepEqual(chatCalls(wb, 'stopRun').map((call) => call.args), [['run-1', undefined]]);
        assert.match(bodyText(fixture), /Stopped/);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="stop-run"]'), null, 'terminal runs have no controls');
    } finally {
        fixture.cleanup();
    }
});

test('controls are hidden when the backend capability is not supported', async () => {
    const wb = memoryWorkbench();
    wb.startResults.push({
        status: 'started',
        run: {
            runId: 'run-9',
            automation: { id: 'Submit weekly report', name: 'Submit weekly report', revision: 'rev-2' },
            status: 'running',
            startedAt: 1000,
            controls: {
                pause: { supported: false, reason: 'pause boundary unavailable' },
                resume: { supported: false },
                stop: { supported: true },
            },
        },
    });
    const fixture = mount(libraryView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="pause-run"]'), null, 'unsupported pause is never offered');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="stop-run"]'), 'supported stop is offered');
    } finally {
        fixture.cleanup();
    }
});

test('a failed saved run retries as a NEW run with the pinned revision, never retryTask', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        const failed: WorkbenchAutomationRun = {
            ...wb.runs.get('run-1') as WorkbenchAutomationRun,
            status: 'failed',
            failure: { code: 'ERR_STEP', message: '"Confirm order" could not be verified.' },
        };
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: ['chat-1'],
            activeTurns: [],
            runs: [failed],
        });
        await flush();
        assert.match(bodyText(fixture), /Failed/);
        assert.match(bodyText(fixture), /"Confirm order" could not be verified\./);

        clickAction(fixture, 'retry-run');
        await flush();
        assert.deepEqual(chatCalls(wb, 'startRun').map((call) => call.args), [
            ['Submit weekly report', undefined],
            ['Submit weekly report', 'rev-1'],
        ]);
        assert.equal(fixture.calls.some((call) => call.name === 'retryTask'), false, 'legacy retryTask is never used');
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-tab="run:run-2"]'),
            'retry opens a new Run tab for the new runId',
        );
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');
        assert.match(bodyText(fixture), /Running/);
    } finally {
        fixture.cleanup();
    }
});

test('setWorkbenchSnapshot refreshes bound runs and the chat without remounting', async () => {
    const wb = memoryWorkbench([{ kind: 'user_message', blockId: 'b1', text: 'First', createdAt: 1 }]);
    const fixture = mount(libraryView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        clickTab(fixture, 'chat');
        wb.setChat([
            { kind: 'user_message', blockId: 'b1', text: 'First', createdAt: 1 },
            { kind: 'assistant_message', blockId: 'b2', text: 'Second reply', status: 'complete', startedAt: 2 },
        ]);
        const getChatBefore = chatCalls(wb, 'getChat').length;
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: ['chat-1'],
            activeTurns: [],
            runs: [{ ...wb.runs.get('run-1') as WorkbenchAutomationRun, status: 'paused' }],
        });
        await flush();

        assert.ok(chatCalls(wb, 'getChat').length > getChatBefore, 'chat is re-pulled on outer refresh');
        assert.match(bodyText(fixture), /Second reply/);
        clickTab(fixture, 'run:run-1');
        assert.match(bodyText(fixture), /Paused/, 'bound run reflects the pushed snapshot');
        assert.deepEqual(
            tabLabels(fixture),
            ['Script', 'Chat', 'Automation: Submit weekly report', 'Run: Submit weekly report'],
            'no remount: tabs survive the refresh',
        );
    } finally {
        fixture.cleanup();
    }
});

test('closing a service Run tab closes only the view and never stops the runtime', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        const close = fixture.shadow.querySelector('[data-rpa-product-tab-close="run:run-1"]') as HTMLButtonElement;
        assert.ok(close, 'service run tabs are closable');
        close.click();
        assert.deepEqual(tabLabels(fixture), ['Script', 'Chat', 'Automation: Submit weekly report']);
        assert.equal(chatCalls(wb, 'stopRun').length, 0, 'close never stops the run');
        assert.equal(fixture.calls.some((call) => call.name === 'stopTask'), false);
    } finally {
        fixture.cleanup();
    }
});

test('a not_found start reports truthfully and opens no fake Run tab', async () => {
    const wb = memoryWorkbench();
    wb.startResults.push({ status: 'not_found', automationName: 'Submit weekly report' });
    const fixture = mount(libraryView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        assert.deepEqual(tabLabels(fixture), ['Script', 'Chat', 'Automation: Submit weekly report'], 'no run tab');
        assert.match(composerText(fixture), /no longer exists/);
    } finally {
        fixture.cleanup();
    }
});
