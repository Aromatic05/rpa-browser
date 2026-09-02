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
import type {ProgramDocumentState} from '../model/programDocument.js';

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
        buildPropose: (chatId, source, instruction, programName) => {
            record('buildPropose')(chatId, source, instruction, programName);
            appended += 1;
            chat = {
                ...chat,
                blocks: [
                    ...chat.blocks,
                    {kind: 'user_message', blockId: `bu-${String(appended)}`, text: instruction, createdAt: 100},
                    {kind: 'assistant_message', blockId: `ba-${String(appended)}`, text: '', status: 'streaming', startedAt: 200},
                ],
            };
            return Promise.resolve({
                proposalId: `proposal-${String(appended)}`,
                chat,
                source: `${source}${source.length > 0 ? '\n' : ''}output built = input.value`,
                semanticChangeSummary: 'Adds built output.',
                changed: true,
            });
        },
        buildCommit: (proposalId) => {
            record('buildCommit')(proposalId);
            chat = {
                ...chat,
                blocks: [
                    ...chat.blocks.filter((block) => block.kind !== 'assistant_message' || block.status !== 'streaming'),
                    {kind: 'assistant_message', blockId: `bc-${proposalId}`, text: 'Adds built output.', status: 'complete', startedAt: 200, finishedAt: 300},
                    {kind: 'program_change', blockId: `change-${proposalId}`, change: {assetKind: 'automation', summary: 'Adds built output.', at: 300}},
                ],
            };
            return Promise.resolve(chat);
        },
        buildDiscard: (proposalId, reason) => {
            record('buildDiscard')(proposalId, reason);
            chat = {
                ...chat,
                blocks: [
                    ...chat.blocks.filter((block) => block.kind !== 'assistant_message' || block.status !== 'streaming'),
                    {kind: 'assistant_message', blockId: `bd-${proposalId}`, text: reason ?? '', status: 'failed', startedAt: 200, finishedAt: 300},
                ],
            };
            return Promise.resolve(chat);
        },
        openResource: async () => {throw new Error('resource service is unused in this Workbench fixture');},
        updateResourceDraft: async () => {throw new Error('resource service is unused in this Workbench fixture');},
        validateResource: async () => {throw new Error('resource service is unused in this Workbench fixture');},
        saveResource: async () => {throw new Error('resource service is unused in this Workbench fixture');},
        reloadResource: async () => {throw new Error('resource service is unused in this Workbench fixture');},
        closeResource: async () => ({ok: true}),
        revealEntity: (revealTarget, mode) => {
            record('revealEntity')(revealTarget, mode);
            return Promise.resolve({status: 'highlighted' as const, entity: {label: 'Delivery address', revealTarget, resolvable: true}});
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
        const tool = fixture.shadow.querySelector('[data-rpa-product-browser-action]') as HTMLDetailsElement;
        assert.ok(tool, 'browser activity is a foldable Tool Call row');
        assert.match(tool.querySelector('.rpa-chat-tool-kind')?.textContent ?? '', /Fill/);
        assert.match(tool.querySelector('.rpa-entity-label')?.textContent ?? '', /Delivery address/);
        assert.equal(tool.open, false, 'Tool Call details are collapsed by default');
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
            ['Script', 'Chat', 'Automation: Submit weekly report', 'Submit weekly report'],
        );
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');
        const text = bodyText(fixture);
        assert.match(text, /Running/);
        assert.match(text, /Current location: main\.step-2/);
        assert.match(text, /Progress: 2 of 5/);
        assert.match(fixture.shadow.querySelector('.rpa-run-action-verb')?.textContent ?? '', /Fill/);
        assert.match(fixture.shadow.querySelector('.rpa-entity-label')?.textContent ?? '', /Delivery address/);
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
            ['Script', 'Chat', 'Automation: Submit weekly report', 'Submit weekly report'],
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

test('Build authors an unnamed local Script draft without saving or falling back to Agent task execution', async () => {
    const wb = memoryWorkbench();
    const saves: string[] = [];
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source: '', savedSource: '', revision: 'rev-1', compileState: 'valid' as const, diagnostics: []}),
        createDraft: () => ({source: '', savedSource: '', compileState: 'idle' as const, diagnostics: []}),
        validateProgram: () => Promise.resolve([]),
        saveProgram: (document: ProgramDocumentState) => {
            saves.push(document.source);
            return Promise.resolve(document);
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: wb.service, programDocuments});
    try {
        await flush();
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-mode="build"]') as HTMLButtonElement).click();
        typeIntoComposer(fixture, 'Create an automation output.');
        clickAction(fixture, 'send');
        await flush();
        await flush();

        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.match(editor.value, /output built = input\.value/u);
        assert.deepEqual(chatCalls(wb, 'buildPropose').map((call) => call.args), [
            ['chat-1', '', 'Create an automation output.', undefined],
        ]);
        assert.equal(chatCalls(wb, 'buildCommit').length, 1);
        assert.equal(chatCalls(wb, 'appendUserMessage').length, 0);
        assert.equal(fixture.calls.some((call) => call.name === 'startTask'), false);
        assert.deepEqual(saves, [], 'Build changes the editor buffer only; Save remains explicit');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));
    } finally {
        fixture.cleanup();
    }
});

test('Build source CAS preserves a newer user edit and discards the stale proposal', async () => {
    const wb = memoryWorkbench();
    let resolveProposal: ((value: Awaited<ReturnType<WorkbenchDocumentService['buildPropose']>>) => void) | undefined;
    const service: WorkbenchDocumentService = {
        ...wb.service,
        buildPropose: (chatId, source, instruction, programName) => {
            wb.calls.push({name: 'buildPropose', args: [chatId, source, instruction, programName]});
            return new Promise((resolve) => {resolveProposal = resolve;});
        },
    };
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source: '', savedSource: '', revision: 'rev-1', compileState: 'valid' as const, diagnostics: []}),
        createDraft: () => ({source: '', savedSource: '', compileState: 'idle' as const, diagnostics: []}),
        validateProgram: () => Promise.resolve([]),
        saveProgram: (document: ProgramDocumentState) => Promise.resolve(document),
    };
    const fixture = mount(idleView(), {workbenchDocuments: service, programDocuments});
    try {
        await flush();
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-mode="build"]') as HTMLButtonElement).click();
        typeIntoComposer(fixture, 'Create it.');
        clickAction(fixture, 'send');
        await flush();

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        editor.value = 'output user = input.value';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.ok(resolveProposal);
        resolveProposal({
            proposalId: 'stale-proposal',
            chat: {chatId: 'chat-1', title: 'Chat', blocks: []},
            source: 'output agent = input.value',
            semanticChangeSummary: 'Agent candidate.',
            changed: true,
        });
        await flush();
        await flush();

        const current = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(current.value, 'output user = input.value');
        assert.deepEqual(chatCalls(wb, 'buildDiscard').map((call) => call.args), [[
            'stale-proposal',
            'The Script changed while Build was authoring, so the proposed source was not applied.',
        ]]);
        assert.equal(chatCalls(wb, 'buildCommit').length, 0);
        assert.match(fixture.shadow.querySelector('.rpa-composer-host')?.textContent ?? '', /did not overwrite/i);
    } finally {
        fixture.cleanup();
    }
});

test('semantic Entity chips only request hover highlight or explicit reveal', async () => {
    const wb = memoryWorkbench([{
        kind: 'browser_action',
        blockId: 'entity-action',
        action: {
            verb: 'Fill',
            entity: 'Delivery address',
            entityRef: {label: 'Delivery address', kind: 'form', revealTarget: 'opaque-reveal', resolvable: true},
            state: 'finished',
            status: 'succeeded',
        },
        at: 1,
    }]);
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        const chip = fixture.shadow.querySelector('[data-rpa-product-entity]') as HTMLButtonElement;
        assert.ok(chip);
        chip.dispatchEvent(new fixture.dom.window.MouseEvent('mouseenter', {bubbles: true}));
        await flush();
        chip.click();
        await flush();
        assert.deepEqual(chatCalls(wb, 'revealEntity').map((call) => call.args), [
            ['opaque-reveal', 'hover'],
            ['opaque-reveal', 'reveal'],
        ]);
        assert.equal(bodyText(fixture).includes('opaque-reveal'), false, 'opaque handles never render');
    } finally {
        fixture.cleanup();
    }
});

test('service Run renders the compiler/runtime Program tree and current/skipped nodes without fake percentage', async () => {
    const wb = memoryWorkbench();
    const root = {id: 'main:', path: '', kind: 'sequence' as const, label: 'Program', children: ['main:body.0'], lifecycle: 'completed' as const};
    const loop = {id: 'main:body.0', path: 'body.0', kind: 'loop' as const, label: 'For each vendor', parentId: 'main:', children: ['main:body.0.body.0'], lifecycle: 'running' as const, source: {line: 2, column: 1, endLine: 4, endColumn: 1}};
    const child = {id: 'main:body.0.body.0', path: 'body.0.body.0', kind: 'statement' as const, label: 'Download invoice', parentId: 'main:body.0', children: [] as string[], lifecycle: 'skipped' as const, source: {line: 3, column: 3, endLine: 3, endColumn: 24}};
    wb.startResults.push({
        status: 'started',
        run: {
            runId: 'run-tree',
            automation: {id: 'Submit weekly report', name: 'Submit weekly report', revision: 'rev-tree'},
            status: 'running',
            startedAt: 1000,
            program: {nodes: [root, loop, child]},
            currentNode: loop,
            controls: {pause: {supported: false}, resume: {supported: false}, stop: {supported: true}},
        },
    });
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);
        const program = fixture.shadow.querySelector('[data-rpa-product-block="run-program"]') as HTMLElement;
        assert.ok(program);
        assert.match(program.textContent, /For each vendor/);
        assert.match(program.textContent, /Download invoice/);
        assert.match(program.textContent, /Line 2/);
        assert.ok(program.querySelector('[aria-current="step"]'));
        assert.ok(program.querySelector('[data-rpa-product-lifecycle="skipped"]'));
        const text = bodyText(fixture);
        assert.equal(text.includes('%'), false);
        assert.equal(text.includes('Progress:'), false, 'no progress is shown without a real runtime denominator');
    } finally {
        fixture.cleanup();
    }
});

test('service Run renders the semantic EntityRef as the same reveal chip contract used by Chat', async () => {
    const wb = memoryWorkbench();
    wb.startResults.push({
        status: 'started',
        run: {
            runId: 'run-entity',
            automation: {id: 'entity-reveal-smoke', name: 'entity-reveal-smoke', revision: 'rev-entity'},
            status: 'paused',
            startedAt: 1000,
            action: {
                verb: 'submit',
                entity: 'Order form',
                entityRef: {label: 'Order form', kind: 'form', revealTarget: 'opaque-form-root', resolvable: true},
                state: 'started',
            },
            controls: {pause: {supported: false}, resume: {supported: true}, stop: {supported: true}},
        },
    });
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);
        const chip = fixture.shadow.querySelector('[data-rpa-product-entity]') as HTMLButtonElement;
        assert.ok(chip);
        assert.equal(chip.textContent, 'Order form');
        chip.dispatchEvent(new fixture.dom.window.MouseEvent('mouseenter', {bubbles: true}));
        await flush();
        chip.click();
        await flush();
        assert.deepEqual(chatCalls(wb, 'revealEntity').map((call) => call.args), [
            ['opaque-form-root', 'hover'],
            ['opaque-form-root', 'reveal'],
        ]);
        assert.equal(bodyText(fixture).includes('opaque-form-root'), false);
    } finally {
        fixture.cleanup();
    }
});
