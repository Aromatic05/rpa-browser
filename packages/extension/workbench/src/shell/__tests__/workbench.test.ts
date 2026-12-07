import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bodyText,
    clickAction,
    clickTab,
    composerInput,
    composerText,
    flush,
    idleView,
    libraryView,
    mount,
    openPanel,
    tabLabels,
    typeIntoComposer,
    waitingView,
    type MountResult,
} from './harness.js';
import type {
    WorkbenchAutomationRun,
    WorkbenchChatBlock,
    WorkbenchChatDocument,
    WorkbenchDocumentService,
    WorkbenchRunStartResult,
    WorkbenchSnapshot,
} from '../workbenchDocuments.js';
import type {ProgramDocumentState} from '../programDocument.js';
import {EMPTY_WORKBENCH_PRESENTATION, type WorkbenchPresentationPreferences} from '../presentation.js';
import {createMemoryWorkbenchLocaleStore, setLocale} from '../../i18n/index.js';
import {productStyles} from '../../ui/styles.js';
import {ProductFaultError, productFault} from '@rpa/shared/product';

type ServiceCall = { name: string; args: unknown[] };

const chatSummary = (chatId: string, title = 'Chat', updatedAt = 1, lastSeq = 0) => ({
    chatId, title, updatedAt, lastSeq,
});


const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((complete, fail) => {resolve = complete; reject = fail;});
    return {promise, resolve, reject};
};

type MemoryWorkbench = {
    service: WorkbenchDocumentService;
    calls: ServiceCall[];
    runs: Map<string, WorkbenchAutomationRun>;
    setChat(blocks: WorkbenchChatBlock[]): void;
    startResults: WorkbenchRunStartResult[];
};

const unsupportedStepControls = {
    stepInto: {supported: false},
    stepOver: {supported: false},
    stepOut: {supported: false},
    restart: {supported: false},
} as const;

const staleRunFault = () => productFault({
    code: 'ERR_RUN_STALE',
    category: 'stale',
    message: 'This Run is no longer available. Refresh and try again.',
    owner: 'run',
    retryable: true,
    suggestedActions: ['refresh'],
});

const pendingApprovalRun = (runId = 'run-approval'): WorkbenchAutomationRun => ({
    runId,
    automation: {id: 'submit-order', name: 'Submit order', revision: 'rev-approval'},
    status: 'waiting_for_user',
    startedAt: 1000,
    interaction: {
        interactionId: 'interaction-approval',
        kind: 'approval',
        summary: 'Approve irreversible order submission',
        risk: 'irreversible',
    },
    controls: {
        pause: {supported: false},
        resume: {supported: false},
        ...unsupportedStepControls,
        stop: {supported: true},
    },
});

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
        chats: [chatSummary('chat-1')],
        activeTurns: [],
        runs: [...runs.values()],
    });
    const control = (runId: string, status: WorkbenchAutomationRun['status']) => {
        const run = runs.get(runId);
        if (!run) {
            return Promise.resolve({ ok: false as const, run: null, fault: staleRunFault() });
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
        createChat: (title) => {
            record('createChat')(title);
            chat = {chatId: `chat-${String(appended + 2)}`, title: title ?? 'New Chat', blocks: []};
            return Promise.resolve(chat);
        },
        renameChat: (chatId, title) => {
            record('renameChat')(chatId, title);
            chat = {...chat, title};
            return Promise.resolve(chat);
        },
        archiveChat: (chatId) => {
            record('archiveChat')(chatId);
            return Promise.resolve(true);
        },
        getChat: (chatId) => {
            record('getChat')(chatId);
            return Promise.resolve(chat);
        },
        chatEvents: (chatId, afterSeq) => {
            record('chatEvents')(chatId, afterSeq);
            return Promise.resolve({
                chatId,
                afterSeq,
                lastSeq: chat.lastSeq ?? afterSeq,
                title: chat.title,
                updatedAt: chat.updatedAt ?? 1,
                activeBranchId: chat.activeBranchId ?? 'main',
                status: 'unchanged',
                branchUpserts: [], turnUpserts: [], blockUpserts: [],
            });
        },
        appendUserMessage: (chatId, text, attachments) => {
            if (attachments?.length) {record('appendUserMessage')(chatId, text, attachments);}
            else {record('appendUserMessage')(chatId, text);}
            appended += 1;
            chat = {
                ...chat,
                blocks: [
                    ...chat.blocks,
                    {
                        kind: 'user_message',
                        blockId: `u-${String(appended)}`,
                        text,
                        ...(attachments?.length ? {attachments: attachments.map(({attachmentId, name, kind, mediaType, size}) => ({
                            attachmentId, name, kind, mediaType, size,
                        }))} : {}),
                        createdAt: 100,
                    },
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
        amendChatTurn: async () => ({ok: false as const, reason: 'no_active_turn' as const}),
        pauseChatTurn: (sessionId) => {
            record('pauseChatTurn')(sessionId);
            return Promise.resolve({sessionId, state: 'paused', resumable: true});
        },
        resumeChatTurn: (sessionId) => {
            record('resumeChatTurn')(sessionId);
            return Promise.resolve({sessionId, state: 'running', resumable: true});
        },
        stopChatTurn: (sessionId) => {
            record('stopChatTurn')(sessionId);
            return Promise.resolve({sessionId, state: 'cancelled', resumable: false});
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
        renameResource: async () => {throw new Error('resource service is unused in this Workbench fixture');},
        reloadResource: async () => {throw new Error('resource service is unused in this Workbench fixture');},
        closeResource: async () => ({ok: true}),
        revealEntity: (revealTarget, mode) => {
            record('revealEntity')(revealTarget, mode);
            return Promise.resolve({status: 'highlighted' as const, entity: {label: 'Delivery address', revealTarget, resolvable: true}});
        },
        startRun: (automationName, expectedRevision, breakpointLines) => {
            record('startRun')(automationName, expectedRevision, breakpointLines);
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
                    stepInto: {supported: true},
                    stepOver: {supported: true},
                    stepOut: {supported: true},
                    restart: {supported: true},
                    stop: { supported: true },
                },
            };
            runs.set(run.runId, run);
            return Promise.resolve({ status: 'started' as const, run });
        },
        startRunSource: (source, sourceHash, automationName, breakpointLines) => {
            record('startRunSource')(source, sourceHash, automationName, breakpointLines);
            const queued = startResults.shift();
            if (queued) {
                if (queued.status === 'started') {runs.set(queued.run.runId, queued.run);}
                return Promise.resolve(queued);
            }
            started += 1;
            const name = automationName ?? 'Untitled draft';
            const run: WorkbenchAutomationRun = {
                runId: `run-frozen-${String(started)}`,
                automation: {id: name, name, revision: sourceHash},
                status: 'running',
                startedAt: 1000,
                controls: {pause: {supported: true}, resume: {supported: true}, stepInto: {supported: true}, stepOver: {supported: true}, stepOut: {supported: true}, restart: {supported: true}, stop: {supported: true}},
            };
            runs.set(run.runId, run);
            return Promise.resolve({status: 'started' as const, run});
        },
        getRun: (runId) => {
            record('getRun')(runId);
            return Promise.resolve(runs.get(runId) ?? null);
        },
        runHistory: () => Promise.resolve({items: []}),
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
        stepIntoRun: (runId) => {
            record('stepIntoRun')(runId);
            return control(runId, 'running');
        },
        stepOverRun: (runId) => {
            record('stepOverRun')(runId);
            return control(runId, 'running');
        },
        stepOutRun: (runId) => {
            record('stepOutRun')(runId);
            return control(runId, 'running');
        },
        approveRun: (runId, interactionId) => {
            record('approveRun')(runId, interactionId);
            return control(runId, 'running');
        },
        denyRun: (runId, interactionId, reason) => {
            record('denyRun')(runId, interactionId, reason);
            return control(runId, 'stopped');
        },
        restartRun: (runId) => {
            record('restartRun')(runId);
            const previous = runs.get(runId);
            if (!previous) {return Promise.resolve({ok: false as const, run: null, fault: staleRunFault()});}
            const stopped = {...previous, status: 'stopped' as const, endedAt: 2000};
            runs.set(runId, stopped);
            const restarted = {...previous, runId: `${runId}-restart`, status: 'running' as const, startedAt: 2001, endedAt: undefined};
            runs.set(restarted.runId, restarted);
            return Promise.resolve({ok: true as const, previousRun: stopped, run: restarted});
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

const chatSnapshot = (defaultChatId: string, chats: readonly string[]): WorkbenchSnapshot => ({
    workspace: 'ws-1',
    modelConfigured: true,
    defaultChatId,
    chats: chats.map((chatId) => chatSummary(
        chatId,
        chatId === 'chat-a' ? 'Primary' : chatId === 'chat-b' ? 'Secondary' : 'Chat',
    )),
    activeTurns: [],
    runs: [],
});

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
        assert.match(text, /Confirmation required/);
        assert.equal(text.includes('Approve publishing the order?'), false, 'content persistent Chat hides approval headline');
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

test('trusted extension persistent Chat preserves authoritative high-risk interaction headline', async () => {
    const wb = memoryWorkbench([{
        kind: 'interaction',
        blockId: 'trusted-approval',
        interaction: {kind: 'approval', headline: 'Approve publishing the order?', status: 'pending'},
    }]);
    const fixture = mount(idleView(), {
        workbenchDocuments: wb.service,
        trustedInteractionSurface: true,
    });
    try {
        await flush();
        openPanel(fixture);
        assert.match(bodyText(fixture), /Approve publishing the order\?/);
    } finally {
        fixture.cleanup();
    }
});

test('Chat renders Thinking, typed Tool Call, and Tool Output as separate stateful blocks', async () => {
    const wb = memoryWorkbench([
        {kind: 'user_message', blockId: 'fsm-user', text: 'Open the orders page', createdAt: 1},
        {kind: 'thinking', blockId: 'fsm-thinking', text: 'Checking the current location.', status: 'complete', startedAt: 2, finishedAt: 3},
        {
            kind: 'tool_call',
            blockId: 'fsm-call',
            call: {
                toolCallId: 'call-1',
                toolName: 'browser.goto',
                classification: 'effect',
                title: 'Navigate',
                status: 'succeeded',
                fields: [{label: 'url', value: 'https://example.test/orders'}],
            },
            at: 4,
        },
        {
            kind: 'tool_output',
            blockId: 'fsm-output',
            output: {toolCallId: 'call-1', toolName: 'browser.goto', status: 'complete', summary: 'Navigation completed'},
            at: 5,
        },
        {kind: 'assistant_message', blockId: 'fsm-assistant', text: 'The orders page is open.', status: 'complete', startedAt: 6, finishedAt: 7},
    ]);
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        const thinking = fixture.shadow.querySelector<HTMLDetailsElement>('[data-rpa-product-thinking="complete"]');
        assert.ok(thinking, 'Thinking is a first-class block');
        assert.match(thinking.textContent, /Checking the current location/);
        const call = fixture.shadow.querySelector<HTMLDetailsElement>('[data-rpa-product-tool="browser.goto"]');
        assert.ok(call, 'Tool Call is rendered by the typed registry');
        assert.match(call.textContent, /browser navigation/i);
        assert.match(call.textContent, /https:\/\/example\.test\/orders/u);
        const output = fixture.shadow.querySelector('[data-rpa-product-tool-output="browser.goto"]');
        assert.ok(output, 'Tool Output is a separate block');
        assert.match(output.textContent, /Navigation completed/);
        assert.match(bodyText(fixture), /The orders page is open\./);
    } finally {
        fixture.cleanup();
    }
});

test('Workbench host keeps private projection behind a closed ShadowRoot', () => {
    const fixture = mount(idleView());
    try {
        assert.equal(fixture.host.shadowRoot, null, 'page-world DOM cannot traverse the Workbench projection');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-panel]'), 'test harness captures the closed root internally');
    } finally {
        fixture.cleanup();
    }
});

test('ordinary content Model Settings exposes read-only model/host summary, credential status, and trusted Settings route', async () => {
    const fixture = mount(idleView(), {
        modelSettings: {
            read: async () => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'unknown' as const,
                invocationHealth: 'unknown' as const,
                provider: 'openai-compatible',
                model: 'private-model-id',
                baseUrl: 'https://private.example/v1',
                thinkingLevel: 'high',
            }),
        },
    });
    try {
        openPanel(fixture);
        clickAction(fixture, 'workbench-menu');
        await flush();
        assert.match(fixture.shadow.textContent, /Credential configured/);
        assert.equal(fixture.shadow.querySelector('input[type="password"]'), null, 'content surface never creates a credential input');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="toggle-api-key-visibility"]'), null, 'content surface never renders API key eye toggle');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-model-thinking="true"]'), null, 'content surface does not inline-edit model config');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="apply-model-settings"]'), null, 'content surface has no configureModel path');
        const readonlySummary = fixture.shadow.querySelector<HTMLElement>('[data-rpa-settings-readonly-summary="true"]');
        assert.ok(readonlySummary && !readonlySummary.hidden, 'readonly Settings shows configured model and host summary');
        assert.match(readonlySummary.textContent, /private-model-id · private\.example/u);
        assert.equal(readonlySummary.textContent.includes('/v1'), false, 'readonly summary displays hostname only, not full endpoint path');
        clickAction(fixture, 'open-model-settings');
        assert.ok(fixture.calls.some((call) => call.name === 'openModelSettings'));
    } finally {
        fixture.cleanup();
    }
});

test('extension-owned Model Settings opens directly and is the only surface that accepts a credential', async () => {
    const saves: unknown[] = [];
    const fixture = mount(idleView(), {
        initialModelSettingsOpen: true,
        modelSettings: {
            read: async () => ({
                configured: false,
                credentialConfigured: false,
                credentialHealth: 'missing' as const,
                invocationHealth: 'unknown' as const,
                provider: 'openai-compatible',
                model: 'reasoning-model',
                baseUrl: 'https://example.test/v1',
                thinkingLevel: 'medium',
            }),
            save: async (input) => {
                saves.push(input);
                return {...input, configured: true, credentialConfigured: true, credentialHealth: 'unknown' as const, invocationHealth: 'unknown' as const};
            },
        },
    });
    try {
        await flush();
        const secret = fixture.shadow.querySelector<HTMLInputElement>('input[type="password"]');
        assert.ok(secret, 'trusted extension surface owns credential entry');
        secret.value = 'sk-trusted-only';
        secret.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        clickAction(fixture, 'apply-model-settings');
        await flush();
        assert.deepEqual(saves, [{
            provider: 'openai-compatible',
            model: 'reasoning-model',
            baseUrl: 'https://example.test/v1',
            apiKey: 'sk-trusted-only',
            thinkingLevel: 'medium',
        }]);
        assert.equal((fixture.shadow.querySelector<HTMLInputElement>('input[type="password"]'))?.value ?? '', '', 'saved credential is cleared from the UI');
    } finally {
        fixture.cleanup();
    }
});

test('extension-owned Model Settings never exposes credential input before the authoritative initial read settles', async () => {
    let resolveRead!: (value: {
        configured: boolean;
        credentialConfigured: boolean;
        credentialHealth: 'missing';
        invocationHealth: 'unknown';
        provider: string;
        model: string;
        baseUrl: string;
        thinkingLevel: 'medium';
    }) => void;
    const pendingRead = new Promise<{
        configured: boolean;
        credentialConfigured: boolean;
        credentialHealth: 'missing';
        invocationHealth: 'unknown';
        provider: string;
        model: string;
        baseUrl: string;
        thinkingLevel: 'medium';
    }>((resolve) => {resolveRead = resolve;});
    const saves: unknown[] = [];
    const fixture = mount(idleView(), {
        initialModelSettingsOpen: true,
        modelSettings: {
            read: async () => await pendingRead,
            save: async (input) => {
                saves.push(input);
                return {...input, configured: true, credentialConfigured: true, credentialHealth: 'unknown' as const, invocationHealth: 'unknown' as const};
            },
        },
    });
    try {
        assert.match(fixture.shadow.textContent, /Loading model settings/);
        assert.equal(
            fixture.shadow.querySelector('input[type="password"]'),
            null,
            'credential field cannot race ahead of the authoritative initial read',
        );

        resolveRead({
            configured: false,
            credentialConfigured: false,
            credentialHealth: 'missing',
            invocationHealth: 'unknown',
            provider: 'openai-compatible',
            model: 'reasoning-model',
            baseUrl: 'https://example.test/v1',
            thinkingLevel: 'medium',
        });
        await flush();
        const secret = fixture.shadow.querySelector<HTMLInputElement>('input[type="password"]');
        assert.ok(secret);
        secret.value = 'sk-after-authoritative-read';
        secret.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        clickAction(fixture, 'apply-model-settings');
        await flush();
        assert.deepEqual(saves, [{
            provider: 'openai-compatible',
            model: 'reasoning-model',
            baseUrl: 'https://example.test/v1',
            apiKey: 'sk-after-authoritative-read',
            thinkingLevel: 'medium',
        }]);
    } finally {
        fixture.cleanup();
    }
});

test('Workbench Settings persists the selected Pi Thinking level instead of hard-coding it off', async () => {
    const saves: unknown[] = [];
    const fixture = mount(idleView(), {
        modelSettings: {
            read: async () => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'unknown' as const,
                invocationHealth: 'unknown' as const,
                provider: 'openai-compatible',
                model: 'reasoning-model',
                baseUrl: 'https://example.test/v1',
                thinkingLevel: 'medium',
            }),
            save: async (input) => {
                saves.push(input);
                return {
                    configured: true,
                    credentialConfigured: true,
                    credentialHealth: 'unknown' as const,
                    invocationHealth: 'unknown' as const,
                    provider: input.provider,
                    model: input.model,
                    baseUrl: input.baseUrl,
                    thinkingLevel: input.thinkingLevel,
                };
            },
        },
    });
    try {
        openPanel(fixture);
        clickAction(fixture, 'workbench-menu');
        await flush();
        const select = fixture.shadow.querySelector<HTMLSelectElement>('[data-rpa-product-model-thinking="true"]');
        assert.ok(select);
        assert.equal(select.value, 'medium');
        select.value = 'high';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        clickAction(fixture, 'apply-model-settings');
        await flush();
        assert.deepEqual(saves, [{
            provider: 'openai-compatible',
            model: 'reasoning-model',
            baseUrl: 'https://example.test/v1',
            thinkingLevel: 'high',
        }]);
    } finally {
        fixture.cleanup();
    }
});

test('Workbench Settings search filters real setting sections and reports no matches', async () => {
    const fixture = mount(idleView(), {
        modelSettings: {
            read: async () => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'unknown' as const,
                invocationHealth: 'unknown' as const,
                provider: 'openai-compatible',
                model: 'reasoning-model',
                baseUrl: 'https://example.test/v1',
                thinkingLevel: 'medium',
            }),
            save: async (input) => ({
                configured: true,
                credentialConfigured: true,
                credentialHealth: 'unknown' as const,
                invocationHealth: 'unknown' as const,
                provider: input.provider,
                model: input.model,
                baseUrl: input.baseUrl,
                thinkingLevel: input.thinkingLevel,
            }),
        },
    });
    try {
        openPanel(fixture);
        clickAction(fixture, 'workbench-menu');
        await flush();
        const search = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="settings-search"]');
        assert.ok(search);
        const visibleTitles = () => Array.from(fixture.shadow.querySelectorAll<HTMLElement>('.rpa-settings-section:not([hidden]) .rpa-settings-section-title'))
            .map((node) => node.textContent);

        search.value = 'developer';
        search.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.deepEqual(visibleTitles(), ['Advanced']);

        search.value = 'thinking';
        search.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.deepEqual(visibleTitles(), ['Model']);

        search.value = 'does-not-exist';
        search.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.deepEqual(visibleTitles(), []);
        assert.equal(fixture.shadow.querySelector('.rpa-settings-empty')?.hasAttribute('hidden'), false);
    } finally {
        fixture.cleanup();
    }
});

test('Keybindings Settings captures portable shortcuts, rejects conflicts and persists overrides', async () => {
    let stored: Record<string, string> = {};
    const writes: Array<Record<string, string>> = [];
    const fixture = mount(idleView(), {
        keybindings: {
            read: async () => stored,
            write: async (overrides) => {
                stored = {...overrides};
                writes.push(stored);
            },
        },
    });
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'workbench-menu');
        await flush();

        let binding = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-keybinding="debug.stepOver"]');
        assert.ok(binding);
        assert.equal(binding.textContent, 'F10');
        const commandPalette = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-keybinding="workbench.commandPalette"]');
        assert.ok(commandPalette);
        assert.equal(commandPalette.textContent, 'Ctrl/Cmd + Shift + P');
        assert.equal(commandPalette.title, 'Ctrl/Cmd + Shift + P', 'the complete shortcut remains available as a tooltip');
        binding.click();

        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'F11', bubbles: true, cancelable: true,
        }));
        await flush();
        const keybindingError = fixture.shadow.querySelector<HTMLElement>('.rpa-settings-error');
        assert.ok(keybindingError);
        assert.equal(keybindingError.hidden, false);
        assert.match(keybindingError.textContent, /already assigned to Step Into/);
        assert.deepEqual(writes, [], 'a conflicting key never reaches persistence');

        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'F8', bubbles: true, cancelable: true,
        }));
        await flush();
        assert.deepEqual(stored, {'debug.stepOver': 'F8'});
        binding = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-keybinding="debug.stepOver"]');
        if (!binding) {throw new Error('Step Over keybinding row disappeared after Settings rerender');}
        assert.equal(binding.textContent, 'F8');
        assert.equal(fixture.shadow.querySelector('.rpa-settings-error'), keybindingError, 'persistent Settings keeps the same error node');
        assert.equal(keybindingError.hidden, true);
        assert.equal(keybindingError.textContent, '');

        binding.click();
        (fixture.shadow.querySelector('[aria-label="Close Settings"]') as HTMLButtonElement).click();
        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'F7', bubbles: true, cancelable: true,
        }));
        await flush();
        assert.deepEqual(stored, {'debug.stepOver': 'F8'}, 'closing Settings cancels key capture instead of stealing the next key');
    } finally {
        fixture.cleanup();
    }
});

test('effective keybinding registry drives F5/Shift+F5 and remapped debugger shortcuts', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), {
        workbenchDocuments: wb.service,
        keybindings: {
            read: async () => ({'debug.stepOver': 'F8'}),
            write: async () => undefined,
        },
    });
    const key = (name: string, shiftKey = false): void => {
        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: name, shiftKey, bubbles: true, cancelable: true,
        }));
    };
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);
        clickAction(fixture, 'pause-run');
        await flush();

        key('F10');
        await flush();
        assert.equal(chatCalls(wb, 'stepOverRun').length, 0, 'old Step Over key is inactive after remap');
        key('F8');
        await flush();
        assert.deepEqual(chatCalls(wb, 'stepOverRun').map((call) => call.args), [['run-1']]);

        clickAction(fixture, 'pause-run');
        await flush();
        key('F5');
        await flush();
        assert.deepEqual(chatCalls(wb, 'resumeRun').map((call) => call.args), [['run-1']], 'F5 continues a paused Run');

        clickAction(fixture, 'pause-run');
        await flush();
        key('F5', true);
        await flush();
        assert.deepEqual(chatCalls(wb, 'stopRun').map((call) => call.args), [['run-1', undefined]], 'Shift+F5 stops the active Run');
    } finally {
        fixture.cleanup();
    }
});

test('Chat message and Tool Call copy actions expose only sanitized visible text', async () => {
    const wb = memoryWorkbench([
        { kind: 'user_message', blockId: 'copy-user', text: 'Copy this user message', createdAt: 1 },
        { kind: 'assistant_message', blockId: 'copy-assistant', text: 'Copy this assistant response', status: 'complete', startedAt: 2, finishedAt: 3 },
        {
            kind: 'browser_action',
            blockId: 'copy-tool',
            action: { verb: 'Fill', entity: 'Delivery address', valuePresentation: 'Tokyo', state: 'finished', status: 'succeeded' },
            at: 4,
        },
    ]);
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    const copied: string[] = [];
    Object.defineProperty(fixture.dom.window.navigator, 'clipboard', {
        configurable: true,
        value: {writeText: async (text: string) => {copied.push(text);}},
    });
    try {
        await flush();
        openPanel(fixture);
        for (const action of [
            'copy-user:copy-user',
            'copy-assistant:copy-assistant',
            'copy-tool-summary:copy-tool',
            'copy-tool-result:copy-tool',
        ]) {
            const control = fixture.shadow.querySelector<HTMLButtonElement>(`[data-rpa-product-action="${action}"]`);
            assert.ok(control, `${action} is rendered`);
            assert.equal(control.textContent.trim(), '', `${action} is symbol-only`);
            assert.ok(control.querySelector('svg'), `${action} renders an SVG symbol`);
            assert.ok(control.getAttribute('aria-label'), `${action} keeps an accessible label`);
            assert.ok(control.title, `${action} keeps a hover tooltip`);
        }
        (fixture.shadow.querySelector('[data-rpa-product-action="copy-user:copy-user"]') as HTMLButtonElement).click();
        (fixture.shadow.querySelector('[data-rpa-product-action="copy-assistant:copy-assistant"]') as HTMLButtonElement).click();
        (fixture.shadow.querySelector('[data-rpa-product-action="copy-tool-summary:copy-tool"]') as HTMLButtonElement).click();
        (fixture.shadow.querySelector('[data-rpa-product-action="copy-tool-result:copy-tool"]') as HTMLButtonElement).click();
        await flush();
        assert.deepEqual(copied, [
            'Copy this user message',
            'Copy this assistant response',
            'Fill Delivery address Tokyo',
            'Action: Fill\nEntity: Delivery address\nValue: Tokyo\nState: completed',
        ]);
        assert.equal(copied.some((text) => /blockId|selector|transport|copy-tool/u.test(text)), false,
            'copy result never contains internal ids or transport metadata');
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
        assert.equal(composerInput(fixture).value, '', 'composer clears after send');
    } finally {
        fixture.cleanup();
    }
});



test('empty Agent Composer restores the latest durable user input with ArrowUp', async () => {
    const wb = memoryWorkbench([
        {kind: 'user_message', blockId: 'u-1', text: 'Inspect the invoice', createdAt: 1},
        {kind: 'assistant_message', blockId: 'a-1', text: 'Checking.', status: 'complete', startedAt: 2, finishedAt: 3},
        {kind: 'user_amendment', blockId: 'am-1', turnId: 'turn-1', text: 'Use the archived tab', createdAt: 4},
    ]);
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        const input = composerInput(fixture);
        assert.equal(input.value, '');
        input.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true, cancelable: true}));
        assert.equal(input.value, 'Use the archived tab');

        typeIntoComposer(fixture, 'new draft');
        input.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true, cancelable: true}));
        assert.equal(input.value, 'new draft', 'ArrowUp never overwrites a non-empty draft');
    } finally {
        fixture.cleanup();
    }
});

test('failed Agent send keeps transcript, text and attachment draft', async () => {
    const wb = memoryWorkbench([
        {kind: 'assistant_message', blockId: 'existing', text: 'Existing answer', status: 'complete', startedAt: 1, finishedAt: 2},
    ]);
    const service: WorkbenchDocumentService = {
        ...wb.service,
        appendUserMessage: async (chatId, text, attachments) => {
            wb.calls.push({name: 'appendUserMessage', args: [chatId, text, attachments]});
            throw new Error('network down');
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        typeIntoComposer(fixture, 'Retry this request');
        const paste = new fixture.dom.window.Event('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(paste, 'clipboardData', {value: {files: [], getData: () => 'failed-send-attachment'.repeat(120)}});
        composerInput(fixture).dispatchEvent(paste);
        await flush();
        assert.ok(fixture.shadow.querySelector('[data-rpa-composer-attachment]'));

        clickAction(fixture, 'send');
        await flush();
        assert.equal(composerInput(fixture).value, 'Retry this request');
        assert.ok(fixture.shadow.querySelector('[data-rpa-composer-attachment]'), 'failed send keeps attachment draft');
        assert.match(bodyText(fixture), /Existing answer/u, 'failed send never replaces the existing Chat document');
        assert.match(fixture.composerHost.textContent, /message could not be sent/iu);
    } finally {
        fixture.cleanup();
    }
});

test('successful Agent send clears only the submitted draft while preserving input and attachments added in flight', async () => {
    const wb = memoryWorkbench();
    const pending = deferred<Awaited<ReturnType<WorkbenchDocumentService['appendUserMessage']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        appendUserMessage: (chatId, text, attachments) => {
            wb.calls.push({name: 'appendUserMessage', args: [chatId, text, attachments]});
            return pending.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    const pasteLarge = (value: string): void => {
        const event = new fixture.dom.window.Event('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(event, 'clipboardData', {value: {files: [], getData: () => value}});
        composerInput(fixture).dispatchEvent(event);
    };
    try {
        await flush();
        openPanel(fixture);
        typeIntoComposer(fixture, 'first request');
        pasteLarge('first-attachment'.repeat(160));
        await flush();
        clickAction(fixture, 'send');

        typeIntoComposer(fixture, 'second draft');
        pasteLarge('second-attachment'.repeat(160));
        await flush();
        assert.equal(fixture.shadow.querySelectorAll('[data-rpa-composer-attachment]').length, 2);

        pending.resolve({
            chat: {
                chatId: 'chat-1', title: 'Chat',
                blocks: [{kind: 'user_message', blockId: 'sent-user', text: 'first request', createdAt: 10}],
            },
            turnId: 'turn-1',
        });
        await flush();

        assert.equal(composerInput(fixture).value, 'second draft', 'new text typed during the request is retained');
        const chips = [...fixture.shadow.querySelectorAll<HTMLElement>('[data-rpa-composer-attachment]')];
        assert.equal(chips.length, 1, 'only the submitted attachment is removed');
        assert.match(chips[0]?.textContent ?? '', /Pasted text 2/u);
    } finally {
        fixture.cleanup();
    }
});

test('Build failure preserves its prompt and successful Build is recoverable with ArrowUp', async () => {
    const wb = memoryWorkbench();
    let fail = true;
    const service: WorkbenchDocumentService = {
        ...wb.service,
        buildPropose: async (...args) => {
            if (fail) {throw new Error('authoring unavailable');}
            return await wb.service.buildPropose(...args);
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-mode="build"]') as HTMLButtonElement).click();
        typeIntoComposer(fixture, 'Add invoice output');
        clickAction(fixture, 'send');
        await flush();
        assert.equal(composerInput(fixture).value, 'Add invoice output', 'failed Build keeps its prompt');
        assert.match(fixture.composerHost.textContent, /authoring unavailable/u);

        fail = false;
        clickAction(fixture, 'send');
        await flush();
        await flush();
        assert.equal(composerInput(fixture).value, '', 'committed Build clears the submitted prompt');
        composerInput(fixture).dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true, cancelable: true}));
        assert.equal(composerInput(fixture).value, 'Add invoice output');
    } finally {
        fixture.cleanup();
    }
});

test('large paste becomes a removable Chat attachment and sends without expanding the Composer', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        const input = composerInput(fixture);
        const pasted = 'attachment-body-'.repeat(180);
        assert.ok(pasted.length > 2_000);
        const event = new fixture.dom.window.Event('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(event, 'clipboardData', {
            value: {files: [], getData: (type: string) => type === 'text/plain' ? pasted : ''},
        });
        input.dispatchEvent(event);
        await flush();

        assert.equal(input.value, '', 'large paste does not inflate the textarea');
        const chip = fixture.shadow.querySelector('[data-rpa-composer-attachment]') as HTMLElement;
        assert.ok(chip);
        assert.match(chip.textContent, /Pasted text 1/u);
        assert.equal(chip.textContent.includes(pasted.slice(0, 40)), false, 'attachment payload is never rendered in the chip');

        clickAction(fixture, 'send');
        await flush();
        const append = chatCalls(wb, 'appendUserMessage').at(-1)?.args;
        assert.equal(append?.[0], 'chat-1');
        assert.equal(append[1], '');
        const attachments = append[2] as Array<Record<string, unknown>>;
        assert.equal(attachments.length, 1);
        assert.equal(attachments[0]?.kind, 'text');
        assert.equal(attachments[0]?.text, pasted);
        assert.equal(fixture.shadow.querySelector('[data-rpa-composer-attachment]'), null, 'successful send clears attachment draft');
        const transcript = bodyText(fixture);
        assert.match(transcript, /Pasted text 1/u);
        assert.equal(transcript.includes(pasted.slice(0, 40)), false, 'Chat projection renders attachment metadata only');
    } finally {
        fixture.cleanup();
    }
});

test('attachment draft survives mode switches and remove deletes it before send', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        const input = composerInput(fixture);
        const event = new fixture.dom.window.Event('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(event, 'clipboardData', {
            value: {files: [], getData: () => 'x'.repeat(2_100)},
        });
        input.dispatchEvent(event);
        await flush();
        assert.ok(fixture.shadow.querySelector('[data-rpa-composer-attachment]'));

        (fixture.shadow.querySelector('[data-rpa-product-mode="build"]') as HTMLButtonElement).click();
        assert.equal(fixture.shadow.querySelector('[data-rpa-composer-attachment]'), null, 'Agent attachments do not leak into Build mode');
        (fixture.shadow.querySelector('[data-rpa-product-mode="agent"]') as HTMLButtonElement).click();
        assert.ok(fixture.shadow.querySelector('[data-rpa-composer-attachment]'), 'Agent attachment draft is restored');

        const remove = Array.from(fixture.shadow.querySelectorAll<HTMLButtonElement>('[data-rpa-product-action]'))
            .find((button) => button.dataset.rpaProductAction?.startsWith('remove-attachment:'));
        assert.ok(remove);
        remove.click();
        assert.equal(fixture.shadow.querySelector('[data-rpa-composer-attachment]'), null);
        assert.equal(chatCalls(wb, 'appendUserMessage').length, 0);
    } finally {
        fixture.cleanup();
    }
});

test('an attachment failure from Chat A never appears in Chat B or blocks its Composer', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {chatId: 'chat-a', title: 'Primary', blocks: []};
    const secondary: WorkbenchChatDocument = {chatId: 'chat-b', title: 'Secondary', blocks: []};
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(chatSnapshot('chat-a', ['chat-a', 'chat-b'])),
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            assert.ok(chat);
            return Promise.resolve(chat);
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    const pendingReader: {value: FileReader | null} = {value: null};
    // eslint-disable-next-line @typescript-eslint/unbound-method -- restored verbatim in finally; the replacement intercepts calls instead of invoking this method.
    const originalReadAsText = fixture.dom.window.FileReader.prototype.readAsText;
    fixture.dom.window.FileReader.prototype.readAsText = function(this: FileReader): void {
        pendingReader.value = this;
    };
    try {
        await flush();
        openPanel(fixture);
        const file = new fixture.dom.window.File(['delayed'], 'notes.md', {type: 'text/markdown'});
        const drop = new fixture.dom.window.Event('drop', {bubbles: true, cancelable: true});
        Object.defineProperty(drop, 'dataTransfer', {value: {files: [file]}});
        composerInput(fixture).dispatchEvent(drop);
        assert.match(composerText(fixture), /Reading attachment/u);

        const select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        assert.doesNotMatch(composerText(fixture), /Reading attachment/u, 'Chat B does not inherit Chat A attachment busy state');
        typeIntoComposer(fixture, 'Chat B draft');
        assert.equal(
            (fixture.shadow.querySelector('[data-rpa-product-action="send"]') as HTMLButtonElement).disabled,
            false,
            'Chat B Composer remains usable while Chat A reads a file',
        );

        const reader = pendingReader.value;
        assert.ok(reader);
        reader.dispatchEvent(new fixture.dom.window.Event('error'));
        await flush();
        assert.doesNotMatch(composerText(fixture), /could not be read/u, 'Chat A attachment failure stays with Chat A');
    } finally {
        fixture.dom.window.FileReader.prototype.readAsText = originalReadAsText;
        fixture.cleanup();
    }
});

test('Chat A amend pending does not block Chat B Composer', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {chatId: 'chat-a', title: 'Primary', blocks: []};
    const secondary: WorkbenchChatDocument = {chatId: 'chat-b', title: 'Secondary', blocks: []};
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const pendingAmend = deferred<Awaited<ReturnType<WorkbenchDocumentService['amendChatTurn']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve({
            ...chatSnapshot('chat-a', ['chat-a', 'chat-b']),
            activeTurns: [{chatId: 'chat-a', sessionId: 'session-a', state: 'running', resumable: false}],
        }),
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            assert.ok(chat);
            return Promise.resolve(chat);
        },
        amendChatTurn: (chatId, text) => {
            wb.calls.push({name: 'amendChatTurn', args: [chatId, text]});
            return pendingAmend.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        typeIntoComposer(fixture, 'Amend Chat A');
        clickAction(fixture, 'amend-chat-turn');

        const select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        typeIntoComposer(fixture, 'Chat B draft');
        assert.equal(
            (fixture.shadow.querySelector('[data-rpa-product-action="send"]') as HTMLButtonElement).disabled,
            false,
            'Chat B Composer is not blocked by Chat A amend',
        );

        pendingAmend.resolve({ok: true, sessionId: 'session-a', chat: primary});
        await flush();
    } finally {
        fixture.cleanup();
    }
});

test('a late Chat A send failure never appears in Chat B', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {chatId: 'chat-a', title: 'Primary', blocks: []};
    const secondary: WorkbenchChatDocument = {chatId: 'chat-b', title: 'Secondary', blocks: []};
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const pendingSend = deferred<Awaited<ReturnType<WorkbenchDocumentService['appendUserMessage']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(chatSnapshot('chat-a', ['chat-a', 'chat-b'])),
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            assert.ok(chat);
            return Promise.resolve(chat);
        },
        appendUserMessage: (chatId, text, attachments) => {
            wb.calls.push({name: 'appendUserMessage', args: [chatId, text, attachments]});
            return pendingSend.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        typeIntoComposer(fixture, 'Send from Chat A');
        clickAction(fixture, 'send');

        const select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();

        pendingSend.reject(new Error('network down'));
        await flush();
        assert.doesNotMatch(composerText(fixture), /message could not be sent/u, 'Chat A send failure stays with Chat A');
    } finally {
        fixture.cleanup();
    }
});

test('dropped text and image files become typed attachments while unsupported binary files fail closed', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        const input = composerInput(fixture);
        const textFile = new fixture.dom.window.File(['hello file'], 'notes.md', {type: 'text/markdown'});
        const imageFile = new fixture.dom.window.File([new Uint8Array([0])], 'pixel.png', {type: 'image/png'});
        const drop = new fixture.dom.window.Event('drop', {bubbles: true, cancelable: true});
        Object.defineProperty(drop, 'dataTransfer', {value: {files: [textFile, imageFile]}});
        input.dispatchEvent(drop);
        await flush();
        await flush();

        const chips = fixture.shadow.querySelectorAll('[data-rpa-composer-attachment]');
        assert.equal(chips.length, 2);
        assert.match(composerText(fixture), /notes\.md/u);
        assert.match(composerText(fixture), /pixel\.png/u);
        clickAction(fixture, 'send');
        await flush();
        const append = chatCalls(wb, 'appendUserMessage').at(-1)?.args;
        const attachments = append?.[2] as Array<Record<string, unknown>>;
        assert.deepEqual(attachments.map(({name, kind, mediaType, size, text, data}) => ({name, kind, mediaType, size, text, data})), [
            {name: 'notes.md', kind: 'text', mediaType: 'text/markdown', size: 10, text: 'hello file', data: undefined},
            {name: 'pixel.png', kind: 'image', mediaType: 'image/png', size: 1, text: undefined, data: 'AA=='},
        ]);

        const binary = new fixture.dom.window.File([new Uint8Array([1, 2, 3])], 'archive.bin', {type: 'application/octet-stream'});
        const badDrop = new fixture.dom.window.Event('drop', {bubbles: true, cancelable: true});
        Object.defineProperty(badDrop, 'dataTransfer', {value: {files: [binary]}});
        input.dispatchEvent(badDrop);
        await flush();
        await flush();
        assert.match(composerText(fixture), /not a supported text or image attachment/u);
        assert.equal(fixture.shadow.querySelectorAll('[data-rpa-composer-attachment]').length, 0);
    } finally {
        fixture.cleanup();
    }
});

test('Chat message Edit, Regenerate, Branch and branch navigation invoke the typed conversation actions', async () => {
    const wb = memoryWorkbench();
    const baseChat: WorkbenchChatDocument = {
        chatId: 'chat-1',
        title: 'Chat',
        activeBranchId: 'main',
        branches: [
            {branchId: 'main', createdAt: 1, turnCount: 1},
            {branchId: 'branch-b', parentBranchId: 'main', forkedFromTurnId: 'turn-1', createdAt: 2, turnCount: 1},
        ],
        turns: [{turnId: 'turn-1', userMessageId: 'user-1', assistantMessageId: 'assistant-1'}],
        blocks: [
            {kind: 'user_message', blockId: 'user-1', text: 'Remember 42.', createdAt: 1},
            {kind: 'assistant_message', blockId: 'assistant-1', text: 'Remembered.', status: 'complete', startedAt: 2, finishedAt: 3},
        ],
    };
    let chat = baseChat;
    const service: WorkbenchDocumentService = {
        ...wb.service,
        getChat: () => Promise.resolve(chat),
        branchChat: (chatId, turnId) => {
            wb.calls.push({name: 'branchChat', args: [chatId, turnId]});
            chat = {...chat, activeBranchId: 'branch-b'};
            return Promise.resolve(chat);
        },
        selectChatBranch: (chatId, branchId) => {
            wb.calls.push({name: 'selectChatBranch', args: [chatId, branchId]});
            chat = {...chat, activeBranchId: branchId};
            return Promise.resolve(chat);
        },
        editUserMessage: (chatId, turnId, text) => {
            wb.calls.push({name: 'editUserMessage', args: [chatId, turnId, text]});
            return Promise.resolve({chat, turnId: 'turn-edit'});
        },
        regenerateAssistant: (chatId, turnId) => {
            wb.calls.push({name: 'regenerateAssistant', args: [chatId, turnId]});
            return Promise.resolve({chat, turnId: 'turn-regenerated'});
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);

        clickAction(fixture, 'edit-user:user-1');
        const editor = fixture.shadow.querySelector<HTMLTextAreaElement>('.rpa-chat-message-editor');
        assert.ok(editor, 'Edit opens an inline message editor');
        assert.equal(editor.value, 'Remember 42.');
        editor.value = 'Keep 42 instead.';
        clickAction(fixture, 'save-edit-user:user-1');
        await flush();
        assert.deepEqual(chatCalls(wb, 'editUserMessage').at(-1)?.args, ['chat-1', 'turn-1', 'Keep 42 instead.']);

        clickAction(fixture, 'regenerate-assistant:assistant-1');
        await flush();
        assert.deepEqual(chatCalls(wb, 'regenerateAssistant').at(-1)?.args, ['chat-1', 'turn-1']);

        clickAction(fixture, 'branch-user:user-1');
        await flush();
        assert.deepEqual(chatCalls(wb, 'branchChat').at(-1)?.args, ['chat-1', 'turn-1']);
        assert.match(bodyText(fixture), /2 \/ 2/u, 'active branch indicator reflects the selected branch');

        clickAction(fixture, 'previous-chat-branch');
        await flush();
        assert.deepEqual(chatCalls(wb, 'selectChatBranch').at(-1)?.args, ['chat-1', 'main']);
    } finally {
        fixture.cleanup();
    }
});

test('Chat rename owns pending/error locally and does not globally block unrelated Chat actions', async () => {
    const wb = memoryWorkbench();
    const pendingRename = deferred<WorkbenchChatDocument>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        renameChat: (chatId, title) => {
            wb.calls.push({name: 'renameChat', args: [chatId, title]});
            return pendingRename.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'rename-chat');
        const input = fixture.shadow.querySelector('.rpa-chat-rename-input') as HTMLInputElement;
        input.value = 'Renamed while pending';
        input.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
        await flush();

        assert.deepEqual(chatCalls(wb, 'renameChat').at(-1)?.args, ['chat-1', 'Renamed while pending']);
        const rename = fixture.shadow.querySelector('[data-rpa-product-action="rename-chat"]') as HTMLButtonElement;
        assert.equal(rename.disabled, true, 'the pending rename operation disables only its own action');
        assert.equal((fixture.shadow.querySelector('[data-rpa-product-action="new-chat"]') as HTMLButtonElement).disabled, false);

        pendingRename.reject(new Error('Rename failed locally'));
        await flush();
        assert.match(fixture.shadow.querySelector('.rpa-chat-mutation-error')?.textContent ?? '', /Rename failed locally/u);
        assert.equal((fixture.shadow.querySelector('[data-rpa-product-action="rename-chat"]') as HTMLButtonElement).disabled, false);
    } finally {
        pendingRename.reject(new Error('cleanup'));
        fixture.cleanup();
    }
});

test('an inline Chat edit stays mounted across snapshot refreshes', async () => {
    const wb = memoryWorkbench();
    let chat: WorkbenchChatDocument = {
        chatId: 'chat-1',
        title: 'Chat',
        turns: [{turnId: 'turn-1', userMessageId: 'user-1', assistantMessageId: 'assistant-1'}],
        blocks: [
            {kind: 'user_message', blockId: 'user-1', text: 'Remember 42.', createdAt: 1},
            {kind: 'assistant_message', blockId: 'assistant-1', text: 'Remembered.', status: 'complete', startedAt: 2, finishedAt: 3},
        ],
    };
    const snapshot: WorkbenchSnapshot = {
        workspace: 'ws-1',
        modelConfigured: true,
        defaultChatId: 'chat-1',
        chats: [chatSummary('chat-1')],
        activeTurns: [],
        runs: [],
    };
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(snapshot),
        getChat: () => Promise.resolve(chat),
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'edit-user:user-1');
        const editor = fixture.shadow.querySelector<HTMLTextAreaElement>('.rpa-chat-message-editor');
        assert.ok(editor);
        editor.value = 'Keep 42 instead.';
        editor.setSelectionRange(5, 7);
        editor.focus();

        chat = {
            ...chat,
            blocks: [
                chat.blocks[0],
                {kind: 'assistant_message', blockId: 'assistant-1', text: 'Streaming update', status: 'streaming', startedAt: 2},
            ],
        };
        fixture.handle.setWorkbenchSnapshot(snapshot);
        await flush();
        await flush();

        const refreshed = fixture.shadow.querySelector<HTMLTextAreaElement>('.rpa-chat-message-editor');
        assert.equal(refreshed, editor, 'poll/stream refresh keeps the active message editor mounted');
        assert.equal(refreshed.value, 'Keep 42 instead.');
        assert.deepEqual([refreshed.selectionStart, refreshed.selectionEnd], [5, 7]);
        assert.equal(fixture.shadow.activeElement, editor, 'refresh does not steal message-edit focus');
    } finally {
        fixture.cleanup();
    }
});

test('Chat rename input stays mounted across snapshot refreshes', async () => {
    const wb = memoryWorkbench([
        {kind: 'assistant_message', blockId: 'assistant-1', text: 'Initial answer', status: 'complete', startedAt: 1, finishedAt: 2},
    ]);
    const snapshot: WorkbenchSnapshot = {
        workspace: 'ws-1',
        modelConfigured: true,
        defaultChatId: 'chat-1',
        chats: [chatSummary('chat-1')],
        activeTurns: [],
        runs: [],
    };
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'rename-chat');
        const input = fixture.shadow.querySelector<HTMLInputElement>('.rpa-chat-rename-input');
        assert.ok(input);
        input.value = 'Partially renamed';
        input.setSelectionRange(3, 9);
        input.focus();

        wb.setChat([
            {kind: 'assistant_message', blockId: 'assistant-1', text: 'Streaming answer', status: 'streaming', startedAt: 1},
        ]);
        fixture.handle.setWorkbenchSnapshot(snapshot);
        await flush();
        await flush();

        const refreshed = fixture.shadow.querySelector<HTMLInputElement>('.rpa-chat-rename-input');
        assert.equal(refreshed, input, 'poll/stream refresh keeps the active Chat rename input mounted');
        assert.equal(refreshed.value, 'Partially renamed');
        assert.deepEqual([refreshed.selectionStart, refreshed.selectionEnd], [3, 9]);
        assert.equal(fixture.shadow.activeElement, input, 'refresh does not steal Chat rename focus');
    } finally {
        fixture.cleanup();
    }
});

test('an active Chat turn drives Pause and the Composer Stop/Continue slot through the typed service', async () => {
    const wb = memoryWorkbench();
    let turnState: 'running' | 'paused' | null = 'running';
    const snapshot = (): WorkbenchSnapshot => ({
        workspace: 'ws-1',
        modelConfigured: true,
        defaultChatId: 'chat-1',
        chats: [chatSummary('chat-1')],
        activeTurns: turnState === null ? [] : [{chatId: 'chat-1', sessionId: 'session-1', state: turnState, resumable: true}],
        runs: [],
    });
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => {
            wb.calls.push({name: 'snapshot', args: []});
            return Promise.resolve(snapshot());
        },
        pauseChatTurn: (sessionId) => {
            wb.calls.push({name: 'pauseChatTurn', args: [sessionId]});
            turnState = 'paused';
            return Promise.resolve({sessionId, state: 'paused', resumable: true});
        },
        resumeChatTurn: (sessionId) => {
            wb.calls.push({name: 'resumeChatTurn', args: [sessionId]});
            turnState = 'running';
            return Promise.resolve({sessionId, state: 'running', resumable: true});
        },
        stopChatTurn: (sessionId) => {
            wb.calls.push({name: 'stopChatTurn', args: [sessionId]});
            turnState = null;
            return Promise.resolve({sessionId, state: 'cancelled', resumable: false});
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="pause-chat-turn"]'), 'running Chat exposes Pause');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="stop-chat-turn"]'), 'running Chat replaces Send with Stop');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="amend-chat-turn"]'), 'running Chat exposes a secondary amendment action without moving Stop');

        clickAction(fixture, 'pause-chat-turn');
        await flush();
        assert.deepEqual(chatCalls(wb, 'pauseChatTurn').at(-1)?.args, ['session-1']);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="resume-chat-turn"]'), 'paused Chat replaces the primary slot with Continue');
        const pausedAmend = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="amend-chat-turn"]');
        assert.equal(pausedAmend?.hidden, true, 'paused Chat keeps the persistent amendment control hidden');

        clickAction(fixture, 'resume-chat-turn');
        await flush();
        assert.deepEqual(chatCalls(wb, 'resumeChatTurn').at(-1)?.args, ['session-1']);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="stop-chat-turn"]'), 'resumed Chat returns to Stop');

        clickAction(fixture, 'stop-chat-turn');
        await flush();
        assert.deepEqual(chatCalls(wb, 'stopChatTurn').at(-1)?.args, ['session-1']);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="send"]'), 'stopped Chat returns the primary slot to Send');
    } finally {
        fixture.cleanup();
    }
});

test('an unrelated snapshot never clears a pending Chat pause', async () => {
    const wb = memoryWorkbench();
    let turnState: 'running' | 'paused' = 'running';
    const snapshot = (): WorkbenchSnapshot => ({
        workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1', chats: [chatSummary('chat-1')],
        activeTurns: [{chatId: 'chat-1', sessionId: 'session-1', state: turnState, resumable: true}], runs: [],
    });
    const pendingPause = deferred<Awaited<ReturnType<WorkbenchDocumentService['pauseChatTurn']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(snapshot()),
        pauseChatTurn: (sessionId) => {
            wb.calls.push({name: 'pauseChatTurn', args: [sessionId]});
            return pendingPause.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'pause-chat-turn');
        assert.equal(
            (fixture.shadow.querySelector('[data-rpa-product-action="stop-chat-turn"]') as HTMLButtonElement).disabled,
            true,
        );

        fixture.handle.setWorkbenchSnapshot(snapshot());
        await flush();
        assert.equal(
            (fixture.shadow.querySelector('[data-rpa-product-action="stop-chat-turn"]') as HTMLButtonElement).disabled,
            true,
            'a snapshot that still reports running does not clear the pause request',
        );

        turnState = 'paused';
        pendingPause.resolve({sessionId: 'session-1', state: 'paused', resumable: true});
        await flush();
    } finally {
        fixture.cleanup();
    }
});

test('a confirming paused snapshot clears only the matching Chat pause', async () => {
    const wb = memoryWorkbench();
    let turnState: 'running' | 'paused' = 'running';
    const snapshot = (): WorkbenchSnapshot => ({
        workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1', chats: [chatSummary('chat-1')],
        activeTurns: [{chatId: 'chat-1', sessionId: 'session-1', state: turnState, resumable: true}], runs: [],
    });
    const pendingPause = deferred<Awaited<ReturnType<WorkbenchDocumentService['pauseChatTurn']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(snapshot()),
        pauseChatTurn: (sessionId) => {
            wb.calls.push({name: 'pauseChatTurn', args: [sessionId]});
            return pendingPause.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'pause-chat-turn');
        turnState = 'paused';
        fixture.handle.setWorkbenchSnapshot(snapshot());
        await flush();

        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="pausing-chat-turn"]'), null);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="resume-chat-turn"]'));

        pendingPause.resolve({sessionId: 'session-1', state: 'paused', resumable: true});
        await flush();
    } finally {
        fixture.cleanup();
    }
});



test('running Chat Composer sends Enter as a same-turn amendment while Stop stays in the primary slot', async () => {
    const wb = memoryWorkbench([
        {kind: 'user_message', blockId: 'user-1', text: 'Inspect the page', createdAt: 1},
        {kind: 'assistant_message', blockId: 'assistant-1', text: 'Checking the current tab…', status: 'streaming', startedAt: 2},
    ]);
    const snapshot = (): WorkbenchSnapshot => ({
        workspace: 'ws-1',
        modelConfigured: true,
        defaultChatId: 'chat-1',
        chats: [chatSummary('chat-1')],
        activeTurns: [{chatId: 'chat-1', sessionId: 'session-1', state: 'running', resumable: false}],
        runs: [],
    });
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: async () => snapshot(),
        amendChatTurn: async (chatId, text) => {
            wb.calls.push({name: 'amendChatTurn', args: [chatId, text]});
            const current = await wb.service.getChat(chatId);
            return {
                ok: true,
                sessionId: 'session-1',
                chat: {
                    ...current,
                    blocks: [
                        ...current.blocks,
                        {kind: 'user_amendment', blockId: 'amendment-1', turnId: 'turn-1', text, createdAt: 3},
                    ],
                },
            };
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'chat');
        const stop = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="stop-chat-turn"]');
        const amend = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="amend-chat-turn"]');
        assert.ok(stop, 'Stop remains the primary running-turn action');
        assert.ok(amend, 'secondary steer action is visible');
        assert.equal(amend.disabled, true, 'empty amendment cannot be submitted');

        typeIntoComposer(fixture, 'Use the other tab');
        assert.equal(amend.disabled, false);
        const composer = composerInput(fixture);
        composer.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'Enter', bubbles: true, cancelable: true,
        }));
        await flush();

        assert.deepEqual(chatCalls(wb, 'amendChatTurn').map((call) => call.args), [['chat-1', 'Use the other tab']]);
        assert.equal(chatCalls(wb, 'appendUserMessage').length, 0, 'steer never creates a new Chat turn');
        const amendment = fixture.shadow.querySelector<HTMLElement>('[data-rpa-product-chat-amendment="true"]');
        assert.equal(amendment?.textContent.includes('Use the other tab'), true);
        assert.equal(composerInput(fixture).value, '', 'accepted amendment clears only the submitted composer text');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="stop-chat-turn"]'), 'Stop remains in the same primary slot after amendment');
    } finally {
        fixture.cleanup();
    }
});

test('a persistent content Chat waiting for approval renders trusted confirmation instead of Continue', async () => {
    const wb = memoryWorkbench();
    const interaction = {
        kind: 'approval' as const,
        interactionToken: 'tok-approval',
        effectName: 'Mark customer as high-value risk',
        risk: 'This action may not be undoable.',
        evidence: 'Customer tag is vip-risk.',
    };
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')],
            activeTurns: [{chatId: 'chat-1', sessionId: 'task-1', state: 'paused', resumable: true}],
            runs: [],
        }),
    };
    const fixture = mount(waitingView(interaction), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        assert.match(bodyText(fixture), /Confirmation required/);
        assert.equal(bodyText(fixture).includes(interaction.effectName), false);
        assert.equal(bodyText(fixture).includes(interaction.risk), false);
        const confirm = fixture.shadow.querySelector('[data-rpa-product-action="open-interaction-confirmation"]');
        assert.ok(confirm);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="approve"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="resume-chat-turn"]'), null,
            'HITL approval must not be misrepresented as a user-paused Continue state');

        fixture.handle.setView(waitingView({...interaction}));
        await flush();
        const confirmAfterRefresh = fixture.shadow.querySelector('[data-rpa-product-action="open-interaction-confirmation"]');
        assert.equal(confirmAfterRefresh, confirm,
            'an unchanged approval interaction keeps the same trusted-navigation button across refreshes');
        assert.equal(confirmAfterRefresh.isConnected, true);
    } finally {
        fixture.cleanup();
    }
});

test('New Chat and Chat switching preserve a separate composer draft without exposing chat ids', async () => {
    const wb = memoryWorkbench();
    let persistedPresentation: WorkbenchPresentationPreferences = EMPTY_WORKBENCH_PRESENTATION;
    const presentation = {
        read: async () => persistedPresentation,
        write: async (value: WorkbenchPresentationPreferences) => {persistedPresentation = value;},
    };
    const chats = new Map<string, WorkbenchChatDocument>([
        ['chat-1', {chatId: 'chat-1', title: 'Primary', blocks: []}],
        ['chat-2', {chatId: 'chat-2', title: 'Secondary', blocks: []}],
    ]);
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: [...chats.keys()][0],
            chats: [...chats.values()].map((chat) => chatSummary(chat.chatId, chat.title)), activeTurns: [], runs: [],
        }),
        getChat: (chatId) => {
            wb.calls.push({name: 'getChat', args: [chatId]});
            const chat = chats.get(chatId);
            return chat ? Promise.resolve(chat) : Promise.reject(new Error('missing chat'));
        },
        createChat: () => {
            wb.calls.push({name: 'createChat', args: [undefined]});
            const chat = {chatId: 'chat-3', title: 'New Chat', updatedAt: 3, lastSeq: 0, blocks: [] as const};
            chats.set(chat.chatId, chat);
            return Promise.resolve(chat);
        },
        renameChat: (chatId, title) => {
            wb.calls.push({name: 'renameChat', args: [chatId, title]});
            const chat = chats.get(chatId);
            if (!chat) {return Promise.reject(new Error('missing chat'));}
            const renamed = {...chat, title};
            chats.set(chatId, renamed);
            return Promise.resolve(renamed);
        },
        archiveChat: (chatId) => {
            wb.calls.push({name: 'archiveChat', args: [chatId]});
            return Promise.resolve(chats.delete(chatId));
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service, presentation});
    Object.defineProperty(fixture.body, 'clientHeight', {value: 200, configurable: true});
    Object.defineProperty(fixture.body, 'scrollHeight', {value: 1000, configurable: true});
    try {
        await flush();
        openPanel(fixture);
        assert.equal(fixture.body.scrollTop, 800, 'the initial Chat follows its bottom');
        fixture.body.scrollTop = 250;
        fixture.body.dispatchEvent(new fixture.dom.window.Event('scroll'));
        typeIntoComposer(fixture, 'draft for primary');
        const primaryPaste = new fixture.dom.window.Event('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(primaryPaste, 'clipboardData', {
            value: {files: [], getData: () => 'primary-attachment'.repeat(140)},
        });
        composerInput(fixture).dispatchEvent(primaryPaste);
        await flush();
        assert.ok(fixture.shadow.querySelector('[data-rpa-composer-attachment]'), 'primary Chat owns its attachment draft');

        let select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        assert.deepEqual(
            Array.from(select.options).map((option) => option.textContent),
            ['Primary', 'Secondary'],
            'every Chat option uses its real title instead of a Chat N fallback',
        );
        select.value = 'chat-2';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        assert.equal(composerInput(fixture).value, '', 'a different Chat starts with its own draft');
        assert.equal(fixture.shadow.querySelector('[data-rpa-composer-attachment]'), null, 'attachments do not leak into another Chat');
        assert.equal(fixture.body.scrollTop, 800, 'a never-visited Chat starts bottom-attached');
        assert.deepEqual(chatCalls(wb, 'getChat').at(-1)?.args, ['chat-2']);

        fixture.body.scrollTop = 600;
        fixture.body.dispatchEvent(new fixture.dom.window.Event('scroll'));
        typeIntoComposer(fixture, 'draft for secondary');
        select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-1';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        assert.equal(composerInput(fixture).value, 'draft for primary', 'switching back restores the Chat-specific draft');
        assert.ok(fixture.shadow.querySelector('[data-rpa-composer-attachment]'), 'switching back restores the Chat-specific attachment draft');
        assert.equal(fixture.body.scrollTop, 250, 'switching back restores the Chat-specific scroll anchor');

        clickAction(fixture, 'rename-chat');
        const rename = fixture.shadow.querySelector('.rpa-chat-rename-input') as HTMLInputElement;
        rename.value = 'Primary renamed';
        rename.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
        await flush();
        assert.deepEqual(chatCalls(wb, 'renameChat').at(-1)?.args, ['chat-1', 'Primary renamed']);
        assert.equal((fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement).selectedOptions[0].textContent, 'Primary renamed');

        clickAction(fixture, 'archive-chat');
        await flush();
        assert.deepEqual(chatCalls(wb, 'archiveChat').at(-1)?.args, ['chat-1']);
        assert.equal((fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement).value, 'chat-2');
        assert.equal(composerInput(fixture).value, 'draft for secondary', 'archiving switches to the next Chat and restores its draft');
        assert.equal(fixture.body.scrollTop, 600, 'archiving restores the next Chat scroll anchor');
        assert.equal(persistedPresentation.drafts['chat-1:agent'], undefined, 'archived Chat releases durable text draft ownership');
        assert.equal(
            (persistedPresentation as unknown as {attachmentDrafts?: Record<string, unknown>}).attachmentDrafts?.['chat-1:agent'],
            undefined,
            'archived Chat releases durable staged attachment ownership',
        );

        clickAction(fixture, 'new-chat');
        await flush();
        assert.equal(composerInput(fixture).value, '', 'New Chat starts with an empty draft');
        assert.equal((fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement).options.length, 2);
        assert.equal(bodyText(fixture).includes('chat-1'), false, 'opaque Chat ids stay out of visible UI');
        assert.equal(bodyText(fixture).includes('chat-2'), false, 'opaque Chat ids stay out of visible UI');
    } finally {
        fixture.cleanup();
    }
});

test('Chat bottom-follow freezes the reading anchor and surfaces New activity until the user jumps back to latest', async () => {
    const initial: WorkbenchChatBlock = {
        kind: 'assistant_message',
        blockId: 'a-1',
        text: 'Initial answer '.repeat(40),
        status: 'complete',
        startedAt: 1,
        finishedAt: 2,
    };
    const wb = memoryWorkbench([initial]);
    const snapshot: WorkbenchSnapshot = {
        workspace: 'ws-1',
        modelConfigured: true,
        defaultChatId: 'chat-1',
        chats: [chatSummary('chat-1')],
        activeTurns: [],
        runs: [],
    };
    const fixture = mount(idleView(), {workbenchDocuments: wb.service});
    Object.defineProperty(fixture.body, 'clientHeight', {value: 200, configurable: true});
    Object.defineProperty(fixture.body, 'scrollHeight', {
        configurable: true,
        get: () => 400 + fixture.body.textContent.length * 2,
    });
    try {
        await flush();
        openPanel(fixture);
        const initialBottom = fixture.body.scrollHeight - fixture.body.clientHeight;
        assert.equal(fixture.body.scrollTop, initialBottom, 'initial Chat is bottom-attached');

        fixture.body.scrollTop = Math.max(0, initialBottom - 140);
        fixture.body.dispatchEvent(new fixture.dom.window.Event('scroll'));
        const anchor = fixture.body.scrollTop;
        wb.setChat([
            initial,
            {kind: 'assistant_message', blockId: 'a-2', text: 'Streaming update '.repeat(70), status: 'streaming', startedAt: 3},
        ]);
        fixture.handle.setWorkbenchSnapshot(snapshot);
        await flush();
        await flush();
        assert.equal(fixture.body.scrollTop, anchor, 'streaming while reading upward preserves the numeric scroll anchor');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="new-activity"]'), 'new activity is explicit instead of stealing scroll');

        clickAction(fixture, 'new-activity');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="new-activity"]'), null);
        assert.equal(fixture.body.scrollTop, fixture.body.scrollHeight - fixture.body.clientHeight, 'New activity jumps to the latest content');

        wb.setChat([
            initial,
            {kind: 'assistant_message', blockId: 'a-2', text: 'Streaming update '.repeat(95), status: 'streaming', startedAt: 3},
        ]);
        fixture.handle.setWorkbenchSnapshot(snapshot);
        await flush();
        await flush();
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="new-activity"]'), null, 'bottom-attached streaming stays attached');
        assert.equal(fixture.body.scrollTop, fixture.body.scrollHeight - fixture.body.clientHeight);

        fixture.body.scrollTop = Math.max(0, fixture.body.scrollTop - 120);
        fixture.body.dispatchEvent(new fixture.dom.window.Event('scroll'));
        typeIntoComposer(fixture, 'my next instruction');
        clickAction(fixture, 'send');
        await flush();
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="new-activity"]'), null, 'sending your own message reattaches to bottom');
        assert.equal(fixture.body.scrollTop, fixture.body.scrollHeight - fixture.body.clientHeight);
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

        assert.deepEqual(chatCalls(wb, 'startRun').map((call) => call.args), [['Submit weekly report', undefined, []]]);
        assert.equal(fixture.calls.some((call) => call.name === 'runAutomation'), false, 'no legacy runAutomation');
        assert.deepEqual(
            tabLabels(fixture),
            ['Script · Untitled', 'Chat', 'Automation: Submit weekly report', 'Submit weekly report · #run-1'],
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

test('Developer surface receives the exact selected Formal Run instead of legacy task identity', async () => {
    const wb = memoryWorkbench();
    const selections: Array<Readonly<{kind: 'none'}> | Readonly<{kind: 'service_run'; run: WorkbenchAutomationRun}>> = [];
    const fixture = mount(libraryView(), {
        workbenchDocuments: wb.service,
        renderDeveloperSurface: (_root, selection) => {selections.push(selection);},
    });
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);
        fixture.handle.setDeveloperEnabled(true);
        await flush();

        const selected = selections.at(-1);
        assert.equal(selected?.kind, 'service_run');
        assert.equal(selected.run.runId, 'run-1');
        assert.equal(selected.run.automation.name, 'Submit weekly report');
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
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="stop-run"]'), null, 'terminal runs never offer Stop');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="restart-run"]'), 'terminal Run retains backend-supported Restart');
    } finally {
        fixture.cleanup();
    }
});

test('formal Run approval on ordinary content exposes only the trusted confirmation route and never Continue', async () => {
    const wb = memoryWorkbench();
    const pending = pendingApprovalRun();
    wb.runs.set(pending.runId, pending);
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, `run:${pending.runId}`);
        const text = bodyText(fixture);
        assert.match(text, /Confirmation required/u);
        assert.equal(text.includes(pending.interaction!.summary), false, 'high-risk authorization semantics stay off ordinary page projection');
        assert.equal(text.includes('irreversible'), false);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="resume-run"]'), null,
            'waiting-for-interaction is not a debugger Continue state');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="approve-run-interaction"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="deny-run-interaction"]'), null);
        clickAction(fixture, 'open-run-interaction-confirmation');
        assert.deepEqual(fixture.calls.at(-1), {name: 'openInteractionConfirmation', args: []});
    } finally {
        fixture.cleanup();
    }
});

test('trusted formal Run confirmation re-reads the pending Run and resolves its exact interaction identity', async () => {
    const wb = memoryWorkbench();
    const pending = pendingApprovalRun();
    wb.runs.set(pending.runId, pending);
    const fixture = mount(idleView(), {
        workbenchDocuments: wb.service,
        trustedInteractionSurface: true,
    });
    try {
        await flush();
        openPanel(fixture);
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run', 'trusted confirmation route focuses the authoritative pending Run');
        assert.match(bodyText(fixture), /Approval needed/u);
        assert.match(bodyText(fixture), /Approve irreversible order submission/u);
        assert.match(bodyText(fixture), /irreversible/u);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="resume-run"]'), null);
        clickAction(fixture, 'approve-run-interaction');
        await flush();
        assert.deepEqual(chatCalls(wb, 'approveRun').map((call) => call.args), [
            [pending.runId, pending.interaction!.interactionId],
        ]);
        assert.match(bodyText(fixture), /Running/u);
    } finally {
        fixture.cleanup();
    }
});

test('trusted formal Run Deny uses the decision path and never falls back to Stop or Resume', async () => {
    const wb = memoryWorkbench();
    const pending = pendingApprovalRun('run-deny');
    wb.runs.set(pending.runId, pending);
    const fixture = mount(idleView(), {
        workbenchDocuments: wb.service,
        trustedInteractionSurface: true,
    });
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'deny-run-interaction');
        await flush();
        assert.deepEqual(chatCalls(wb, 'denyRun').map((call) => call.args), [
            [pending.runId, pending.interaction!.interactionId, undefined],
        ]);
        assert.equal(chatCalls(wb, 'resumeRun').length, 0);
        assert.equal(chatCalls(wb, 'stopRun').length, 0);
        assert.match(bodyText(fixture), /Stopped/u);
    } finally {
        fixture.cleanup();
    }
});

test('service Run control pending/error is owned by the run and blocks duplicate control requests', async () => {
    const wb = memoryWorkbench();
    const pendingPause = deferred<Awaited<ReturnType<WorkbenchDocumentService['pauseRun']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        pauseRun: (runId) => {
            wb.calls.push({name: 'pauseRun', args: [runId]});
            return pendingPause.promise;
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        clickAction(fixture, 'pause-run');
        clickAction(fixture, 'pause-run');
        await flush();
        assert.equal(chatCalls(wb, 'pauseRun').length, 1, 'pending Pause owns the run and blocks a duplicate request');
        const pendingButton = fixture.shadow.querySelector('[data-rpa-product-action="pause-run"]') as HTMLButtonElement;
        assert.ok(pendingButton);
        assert.equal(pendingButton.disabled, true);
        const pendingText = fixture.shadow.querySelector('.rpa-run-mutation-state')?.textContent ?? '';
        assert.match(pendingText, /Pause requested/u);
        assert.match(pendingText, /Fill · Delivery address/u, 'pending feedback names the authoritative current operation');
        assert.match(pendingText, /next safe point/u);
        assert.match(bodyText(fixture), /Running/u, 'the Run stays truthfully Running until the safe point is reached');

        pendingPause.reject(new Error('Pause failed locally'));
        await flush();
        assert.match(fixture.shadow.querySelector('.rpa-run-mutation-error')?.textContent ?? '', /Pause failed locally/u);
        assert.equal(
            (fixture.shadow.querySelector('[data-rpa-composer-hint]')?.textContent ?? '').includes('Pause failed locally'),
            false,
            'Run control errors stay with their Run instead of leaking into the global Composer start-error slot',
        );
    } finally {
        pendingPause.reject(new Error('cleanup'));
        fixture.cleanup();
    }
});

test('service Run Stop reports a safe-point request while the current operation is still running', async () => {
    const wb = memoryWorkbench();
    const pendingStop = deferred<Awaited<ReturnType<WorkbenchDocumentService['stopRun']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        stopRun: (runId) => {
            wb.calls.push({name: 'stopRun', args: [runId]});
            return pendingStop.promise;
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        clickAction(fixture, 'stop-run');
        await flush();

        assert.equal(chatCalls(wb, 'stopRun').length, 1);
        const pendingText = fixture.shadow.querySelector('.rpa-run-mutation-state')?.textContent ?? '';
        assert.match(pendingText, /Stop requested/u);
        assert.match(pendingText, /Fill · Delivery address/u);
        assert.match(pendingText, /next safe point/u);
        assert.match(bodyText(fixture), /Running/u, 'pending Stop does not falsely claim the Run has already stopped');

        const run = [...wb.runs.values()][0];
        assert.ok(run);
        pendingStop.resolve({ok: true, run: {...run, status: 'stopped'}});
        await flush();
        assert.match(bodyText(fixture), /Stopped/u);
    } finally {
        const run = [...wb.runs.values()].at(0);
        if (run !== undefined) {pendingStop.resolve({ok: true, run: {...run, status: 'stopped'}});}
        fixture.cleanup();
    }
});

test('resolved Run control rejection renders its ProductFault instead of clearing pending as success', async () => {
    const wb = memoryWorkbench();
    const safeFault = productFault({
        code: 'ERR_RUN_CONTROL_REJECTED',
        category: 'precondition',
        message: 'This Run control is not available in the current state.',
        owner: 'run',
        retryable: false,
        suggestedActions: [],
    });
    const service: WorkbenchDocumentService = {
        ...wb.service,
        pauseRun: async (runId) => {
            wb.calls.push({name: 'pauseRun', args: [runId]});
            return {ok: false, run: wb.runs.get(runId) ?? null, fault: safeFault};
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);
        clickAction(fixture, 'pause-run');
        await flush();

        const error = fixture.shadow.querySelector('.rpa-run-mutation-error')?.textContent ?? '';
        assert.match(error, /This Run control is not available in the current state\./u);
        assert.equal(error.includes('ERR_RUN_CONTROL_REJECTED'), false);
        assert.equal((fixture.shadow.querySelector('[data-rpa-composer-hint]')?.textContent ?? '').includes(safeFault.message), false);
    } finally {
        fixture.cleanup();
    }
});

test('statement-pause debugger controls expose Step Over/Into/Out and IDE shortcuts', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    const key = (name: string, shiftKey = false): void => {
        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: name,
            shiftKey,
            bubbles: true,
            cancelable: true,
        }));
    };
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        clickAction(fixture, 'pause-run');
        await flush();
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="step-over-run"]'));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="step-into-run"]'));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="step-out-run"]'));

        clickAction(fixture, 'step-over-run');
        await flush();
        assert.deepEqual(chatCalls(wb, 'stepOverRun').map((call) => call.args), [['run-1']]);

        clickAction(fixture, 'pause-run');
        await flush();
        key('F11');
        await flush();
        assert.deepEqual(chatCalls(wb, 'stepIntoRun').map((call) => call.args), [['run-1']]);

        clickAction(fixture, 'pause-run');
        await flush();
        key('F11', true);
        await flush();
        assert.deepEqual(chatCalls(wb, 'stepOutRun').map((call) => call.args), [['run-1']]);

        clickAction(fixture, 'pause-run');
        await flush();
        key('F10');
        await flush();
        assert.equal(chatCalls(wb, 'stepOverRun').length, 2, 'F10 maps to Step Over on the active paused Run');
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
                ...unsupportedStepControls,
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

test('Restart keeps the old Run terminal and opens a NEW Run from the backend restart result', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="restart-run"]'));
        clickAction(fixture, 'restart-run');
        await flush();

        assert.deepEqual(chatCalls(wb, 'restartRun').map((call) => call.args), [['run-1']]);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="run:run-1"]'), 'the old Run remains an inspectable document');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="run:run-1-restart"]'), 'Restart creates a distinct Run document');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="run:run-1-restart"].rpa-tab--active'));
        assert.match(bodyText(fixture), /Running/);
    } finally {
        fixture.cleanup();
    }
});

test('initial Workbench snapshot restores an authoritative active Formal Run after reload', async () => {
    const wb = memoryWorkbench();
    const restored: WorkbenchAutomationRun = {
        runId: 'run-restored',
        automation: {id: 'invoice-sync', name: 'Invoice sync', revision: 'rev-restored'},
        status: 'paused',
        startedAt: 900,
        location: 'invoice_sync · Line 12',
        controls: {
            pause: {supported: true}, resume: {supported: true},
            stepInto: {supported: true}, stepOver: {supported: true}, stepOut: {supported: true},
            restart: {supported: true}, stop: {supported: true},
        },
    };
    wb.runs.set(restored.runId, restored);
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-tab="run:run-restored"]'),
            'a non-terminal Run from the initial authoritative snapshot is rebound after reload',
        );
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');
        assert.match(bodyText(fixture), /Paused/);
        assert.match(bodyText(fixture), /invoice_sync · Line 12/);
    } finally {
        fixture.cleanup();
    }
});

test('a Run first seen in a pushed snapshot does not auto-open and Run history stays off heartbeat', async () => {
    const wb = memoryWorkbench();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        runHistory: async (query) => {
            wb.calls.push({name: 'runHistory', args: [query]});
            return {items: []};
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    const external: WorkbenchAutomationRun = {
        runId: 'run-external',
        automation: {id: 'external', name: 'External run', revision: 'rev-external'},
        status: 'running',
        startedAt: 500,
        controls: {
            pause: {supported: true}, resume: {supported: true},
            stepInto: {supported: false}, stepOver: {supported: false}, stepOut: {supported: false},
            restart: {supported: false}, stop: {supported: true},
        },
    };
    try {
        await flush();
        openPanel(fixture);
        assert.equal(chatCalls(wb, 'runHistory').length, 0, 'initial heartbeat never loads historical Run summaries');

        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')], activeTurns: [], runs: [external],
        });
        await flush();

        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-tab="run:run-external"]'),
            null,
            'a Run that appears after mount does not steal a document tab without an explicit user Run action',
        );
        assert.equal(chatCalls(wb, 'runHistory').length, 0, 'pushed Run heartbeat remains independent from historical index loading');
    } finally {
        fixture.cleanup();
    }
});

test('Quick Open uses bounded Workbench Run history and historical getRun, never legacy Task history', async () => {
    const wb = memoryWorkbench();
    const historical: WorkbenchAutomationRun = {
        runId: 'run-historical',
        automation: {id: 'weekly-invoice', name: 'Weekly invoice run', revision: 'rev-history'},
        status: 'completed',
        startedAt: 100,
        endedAt: 200,
        output: '42 invoices processed',
        controls: {
            pause: {supported: false}, resume: {supported: false},
            ...unsupportedStepControls,
            restart: {supported: true}, stop: {supported: false},
        },
    };
    wb.runs.set(historical.runId, historical);
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: async () => ({...(await wb.service.snapshot()), runs: []}),
        runHistory: async (query) => {
            wb.calls.push({name: 'runHistory', args: [query]});
            return {
                items: [{
                    runId: historical.runId,
                    automation: historical.automation,
                    status: historical.status,
                    startedAt: historical.startedAt,
                    endedAt: historical.endedAt,
                }],
            };
        },
        getRun: async (runId) => {
            wb.calls.push({name: 'getRun', args: [runId]});
            return runId === historical.runId ? historical : null;
        },
    };
    const view = {
        ...libraryView(),
        history: [{taskId: 'legacy-task', outcome: 'completed' as const, title: 'Legacy task run', endedAt: 300}],
    };
    const fixture = mount(view, {workbenchDocuments: service, now: () => 1_000});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        await flush();

        assert.deepEqual(chatCalls(wb, 'runHistory').at(-1)?.args, [{limit: 100}]);
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-palette-item="run:legacy-task"]'),
            null,
            'legacy TaskHistoryEntry never enters Recent Run when Workbench service exists',
        );
        const entry = fixture.shadow.querySelector('[data-rpa-product-palette-item="run:run-historical"]') as HTMLButtonElement;
        assert.ok(entry, 'bounded Workbench-native Run summary is shown');
        assert.match(entry.textContent, /Completed/u);
        assert.match(entry.textContent, /#run-…ical/u);
        entry.click();
        await flush();

        assert.deepEqual(chatCalls(wb, 'getRun').at(-1)?.args, ['run-historical']);
        assert.equal(fixture.calls.some((call) => call.name === 'openHistoryTask'), false);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="run:run-historical"]'));
        assert.match(bodyText(fixture), /42 invoices processed/);

        clickAction(fixture, 'restart-run');
        await flush();
        assert.deepEqual(chatCalls(wb, 'restartRun').at(-1)?.args, ['run-historical']);
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-tab="run:run-historical-restart"]'),
            'historical service Run restart opens a distinct typed Run document',
        );
    } finally {
        fixture.cleanup();
    }
});

test('Quick Open can continue a paged Run-history search without losing the current query', async () => {
    const wb = memoryWorkbench();
    const older: WorkbenchAutomationRun = {
        runId: 'older-run',
        automation: {id: 'saved-loop-automation', name: 'saved-loop-automation', revision: 'rev-older'},
        status: 'failed',
        startedAt: 10,
        endedAt: 20,
        controls: {
            pause: {supported: false}, resume: {supported: false},
            ...unsupportedStepControls,
            restart: {supported: false}, stop: {supported: false},
        },
    };
    const service: WorkbenchDocumentService = {
        ...wb.service,
        runHistory: async (query) => {
            wb.calls.push({name: 'runHistory', args: [query]});
            return query?.cursor
                ? {items: [{
                    runId: older.runId,
                    automation: older.automation,
                    status: older.status,
                    startedAt: older.startedAt,
                    endedAt: older.endedAt,
                }]}
                : {items: [], nextCursor: 'run-history:100'};
        },
        getRun: async (runId) => runId === older.runId ? older : null,
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service, now: () => 1_000});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        await flush();

        const filter = fixture.shadow.querySelector('[data-rpa-product-field="palette-filter"]') as HTMLInputElement;
        filter.value = 'saved-loop-automation';
        filter.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        const more = fixture.shadow.querySelector('[data-rpa-product-palette-item="run-history:more"]') as HTMLButtonElement;
        assert.ok(more);
        assert.match(more.textContent, /Search older Runs/u);
        more.click();
        await flush();

        assert.deepEqual(chatCalls(wb, 'runHistory').map((call) => call.args), [
            [{limit: 100}],
            [{limit: 100, cursor: 'run-history:100'}],
        ]);
        assert.equal(filter.value, 'saved-loop-automation', 'loading an older page keeps the current query');
        const olderRow = fixture.shadow.querySelector('[data-rpa-product-palette-item="run:older-run"]');
        assert.ok(olderRow, 'the older matching Run becomes reachable without closing Quick Open');
        assert.match(olderRow.textContent, /Failed/u);
        assert.match(olderRow.textContent, /#older-run/u);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-palette-item="run-history:more"]'), null);
    } finally {
        fixture.cleanup();
    }
});

test('Quick Open reports stale and failed historical Run opens instead of closing silently', async () => {
    const wb = memoryWorkbench();
    const summary = {
        runId: 'run-stale-history',
        automation: {id: 'weekly', name: 'Weekly report', revision: 'rev-history'},
        status: 'failed' as const,
        startedAt: 100,
        endedAt: 200,
    };
    let attempt = 0;
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: async () => ({...(await wb.service.snapshot()), runs: []}),
        runHistory: async () => ({items: [summary]}),
        getRun: async () => {
            attempt += 1;
            if (attempt === 1) {return null;}
            if (attempt === 2) {
                throw new ProductFaultError(productFault({
                    code: 'ERR_RUN_HISTORY_UNAVAILABLE',
                    category: 'transport',
                    message: 'Run history is temporarily unavailable. Try again.',
                    owner: 'run',
                    retryable: true,
                    suggestedActions: ['retry'],
                }));
            }
            throw new Error('RAW_HISTORY_OPEN_SENTINEL');
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    const openHistory = async (): Promise<void> => {
        clickAction(fixture, 'open-palette');
        await flush();
        const entry = fixture.shadow.querySelector('[data-rpa-product-palette-item="run:run-stale-history"]') as HTMLButtonElement;
        assert.ok(entry);
        entry.click();
        await flush();
    };
    try {
        await flush();
        openPanel(fixture);

        await openHistory();
        assert.match(composerText(fixture), /This Run is no longer available\. Refresh and try again\./u);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-tab="run:run-stale-history"]'), null);

        await openHistory();
        assert.match(composerText(fixture), /Run history is temporarily unavailable\. Try again\./u);

        await openHistory();
        const text = composerText(fixture);
        assert.match(text, /This Run could not be opened\. Try again\./u);
        assert.doesNotMatch(text, /RAW_HISTORY_OPEN_SENTINEL/u);
    } finally {
        fixture.cleanup();
    }
});

test('Quick Open uses authoritative renamed titles for multiple Chats instead of Chat N identities', async () => {
    const wb = memoryWorkbench();
    const chats = new Map<string, WorkbenchChatDocument>([
        ['chat-a', {chatId: 'chat-a', title: 'Invoices renamed', updatedAt: 7, lastSeq: 11, blocks: []}],
        ['chat-b', {chatId: 'chat-b', title: 'Vendors renamed', updatedAt: 8, lastSeq: 13, blocks: []}],
    ]);
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: async () => ({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-a',
            chats: [
                chatSummary('chat-a', 'Invoices renamed', 7, 11),
                chatSummary('chat-b', 'Vendors renamed', 8, 13),
            ],
            activeTurns: [], runs: [],
        }),
        getChat: async (chatId) => chats.get(chatId) ?? chats.get('chat-a')!,
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        await flush();

        const first = fixture.shadow.querySelector('[data-rpa-product-palette-item="chat:chat-a"]');
        const second = fixture.shadow.querySelector('[data-rpa-product-palette-item="chat:chat-b"]');
        assert.match(first?.textContent ?? '', /Invoices renamed/);
        assert.match(second?.textContent ?? '', /Vendors renamed/);
        assert.doesNotMatch(`${first?.textContent ?? ''}${second?.textContent ?? ''}`, /Chat [12]/u);
    } finally {
        fixture.cleanup();
    }
});

test('duplicate legacy Chat titles stay distinguishable by recent activity without rewriting persisted titles', async () => {
    const wb = memoryWorkbench();
    const chats = new Map<string, WorkbenchChatDocument>([
        ['chat-a', {chatId: 'chat-a', title: 'Chat', updatedAt: 60_000, lastSeq: 11, blocks: []}],
        ['chat-b', {chatId: 'chat-b', title: 'Chat', updatedAt: 180_000, lastSeq: 13, blocks: []}],
        ['chat-c', {chatId: 'chat-c', title: 'Chat', updatedAt: 181_000, lastSeq: 14, blocks: []}],
    ]);
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: async () => ({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-a',
            chats: [
                chatSummary('chat-a', 'Chat', 60_000, 11),
                chatSummary('chat-b', 'Chat', 180_000, 13),
                chatSummary('chat-c', 'Chat', 181_000, 14),
            ],
            activeTurns: [], runs: [],
        }),
        getChat: async (chatId) => chats.get(chatId) ?? chats.get('chat-a')!,
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service, now: () => 240_000});
    try {
        await flush();
        openPanel(fixture);

        const select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        const optionLabels = Array.from(select.options).map((option) => option.textContent);
        assert.equal(optionLabels.length, 3);
        assert.ok(optionLabels.every((label) => label.startsWith('Chat · ')));
        assert.notEqual(optionLabels[0], optionLabels[1], 'duplicate persisted titles gain precise activity context');
        assert.notEqual(optionLabels[1], optionLabels[2], 'same-minute legacy Chats remain distinguishable down to seconds');

        clickAction(fixture, 'open-palette');
        await flush();
        const first = fixture.shadow.querySelector('[data-rpa-product-palette-item="chat:chat-a"]')?.textContent ?? '';
        const second = fixture.shadow.querySelector('[data-rpa-product-palette-item="chat:chat-b"]')?.textContent ?? '';
        const third = fixture.shadow.querySelector('[data-rpa-product-palette-item="chat:chat-c"]')?.textContent ?? '';
        assert.match(first, /Chat · Active/u);
        assert.match(second, /Chat · \d{1,2}\/\d{1,2} \d{2}:\d{2}:\d{2}/u);
        assert.match(third, /Chat · \d{1,2}\/\d{1,2} \d{2}:\d{2}:\d{2}/u);
        assert.notEqual(second, third);
    } finally {
        fixture.cleanup();
    }
});

test('Quick Open keeps Chats, Resources and Runs reachable when Chat history exceeds its item cap', async () => {
    const wb = memoryWorkbench();
    const chats = Array.from({length: 90}, (_, index) =>
        chatSummary(`chat-${String(index)}`, `Conversation ${String(index)}`, 100_000 - index, index + 1));
    const selected: WorkbenchChatDocument = {
        chatId: 'chat-0', title: 'Conversation 0', updatedAt: 100_000, lastSeq: 1, blocks: [],
    };
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: async () => ({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-0', chats, activeTurns: [], runs: [],
        }),
        getChat: async () => selected,
        runHistory: async () => ({
            items: [{
                runId: 'run-history',
                automation: {id: 'history', name: 'Historical run', revision: 'rev-history'},
                status: 'completed',
                startedAt: 70_000,
                endedAt: 80_000,
            }],
        }),
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service, now: () => 120_000});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        await flush();

        assert.equal(fixture.shadow.querySelectorAll('[data-rpa-product-palette-item]').length, 80);
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]'),
            'large Chat history cannot starve Resources from the capped default surface',
        );
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-palette-item="run:run-history"]'),
            'large Chat history cannot starve recent Runs from the capped default surface',
        );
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
            controls: {...(wb.runs.get('run-1') as WorkbenchAutomationRun).controls!, restart: {supported: false, reason: 'frozen launch spec unavailable'}},
        };
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')],
            activeTurns: [],
            runs: [failed],
        });
        await flush();
        assert.match(bodyText(fixture), /Failed/);
        assert.match(bodyText(fixture), /The run could not complete “Fill · Delivery address”/u);
        assert.match(bodyText(fixture), /Developer mode/u);
        assert.doesNotMatch(bodyText(fixture), /"Confirm order" could not be verified\./u);

        clickAction(fixture, 'retry-run');
        await flush();
        assert.deepEqual(chatCalls(wb, 'startRun').map((call) => call.args), [
            ['Submit weekly report', undefined, []],
            ['Submit weekly report', 'rev-1', []],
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

test('Formal Run ordinary view never renders raw technical failure metadata', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        const failed: WorkbenchAutomationRun = {
            ...wb.runs.get('run-1') as WorkbenchAutomationRun,
            status: 'failed',
            failure: {
                code: 'ERR_BAD_STATE',
                message: 'entity_rules.annotator.visualize/check RAW_INTERNAL_SENTINEL',
            },
        };
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')],
            activeTurns: [],
            runs: [failed],
        });
        await flush();

        const text = bodyText(fixture);
        assert.match(text, /Failed/u);
        assert.match(text, /Developer mode/u);
        assert.doesNotMatch(text, /ERR_BAD_STATE/u);
        assert.doesNotMatch(text, /entity_rules\.annotator\.visualize\/check/u);
        assert.doesNotMatch(text, /RAW_INTERNAL_SENTINEL/u);
    } finally {
        fixture.cleanup();
    }
});

test('a bound Formal Run that disappears from active snapshot converges through getRun to terminal detail', async () => {
    const wb = memoryWorkbench();
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);
        assert.match(bodyText(fixture), /Running/);

        const running = wb.runs.get('run-1') as WorkbenchAutomationRun;
        const programRoot = {
            id: 'main:', path: '', kind: 'sequence' as const, label: 'Program',
            children: ['main:body.0'], lifecycle: 'running' as const,
        };
        const programStep = {
            id: 'main:body.0', path: 'body.0', kind: 'statement' as const, label: 'Focused step',
            parentId: 'main:', children: [] as string[], lifecycle: 'running' as const,
            source: {line: 1, column: 1, endLine: 1, endColumn: 20},
        };
        const runningWithProgram: WorkbenchAutomationRun = {
            ...running,
            program: {nodes: [programRoot, programStep]},
            currentNode: programStep,
        };
        wb.runs.set('run-1', runningWithProgram);
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')], activeTurns: [], runs: [runningWithProgram],
        });
        await flush();
        const focusedProgramNode = fixture.shadow.querySelector('[data-rpa-product-block="run-program"] [aria-selected="true"]') as HTMLElement;
        focusedProgramNode.focus();
        assert.equal(fixture.shadow.activeElement, focusedProgramNode);

        wb.runs.set('run-1', {
            ...runningWithProgram,
            status: 'completed',
            endedAt: 2_000,
            output: 'terminal output from authoritative getRun',
            program: {
                nodes: [
                    {...programRoot, lifecycle: 'completed'},
                    {...programStep, lifecycle: 'completed'},
                ],
            },
            currentNode: {...programStep, lifecycle: 'completed'},
        });
        const getRunBefore = chatCalls(wb, 'getRun').length;
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')], activeTurns: [], runs: [],
        });
        await flush();
        await flush();

        assert.equal(chatCalls(wb, 'getRun').length, getRunBefore + 1, 'missing active Run triggers one authoritative detail read');
        assert.match(bodyText(fixture), /Completed/);
        assert.match(bodyText(fixture), /terminal output from authoritative getRun/);
        const focusedAfterTerminalFetch = fixture.shadow.querySelector('[data-rpa-product-block="run-program"] [aria-selected="true"]');
        assert.equal(fixture.shadow.activeElement, focusedAfterTerminalFetch,
            'the active-snapshot gap does not discard Program keyboard focus before getRun restores terminal detail');
    } finally {
        fixture.cleanup();
    }
});

test('an unchanged Chat summary issues no Chat transport while bound Runs still refresh without remounting', async () => {
    const wb = memoryWorkbench([{ kind: 'user_message', blockId: 'b1', text: 'First', createdAt: 1 }]);
    const service: WorkbenchDocumentService = {
        ...wb.service,
        getChat: async (chatId) => ({
            ...(await wb.service.getChat(chatId)),
            updatedAt: 1,
            lastSeq: 1,
        }),
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        clickTab(fixture, 'chat');
        const getChatBefore = chatCalls(wb, 'getChat').length;
        const chatEventsBefore = chatCalls(wb, 'chatEvents').length;
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1', 'Chat', 1, 1)],
            activeTurns: [],
            runs: [{ ...wb.runs.get('run-1') as WorkbenchAutomationRun, status: 'paused' }],
        });
        await flush();

        assert.equal(chatCalls(wb, 'getChat').length, getChatBefore, 'unchanged summary never re-pulls full Chat');
        assert.equal(chatCalls(wb, 'chatEvents').length, chatEventsBefore, 'unchanged summary needs no delta query');
        assert.match(bodyText(fixture), /First/);
        clickTab(fixture, 'run:run-1');
        assert.match(bodyText(fixture), /Paused/, 'bound run reflects the pushed snapshot');
        assert.deepEqual(
            tabLabels(fixture),
            ['Script · Untitled', 'Chat', 'Automation: Submit weekly report', 'Submit weekly report · #run-1'],
            'no remount: tabs survive the refresh',
        );
    } finally {
        fixture.cleanup();
    }
});

test('Chat summary growth applies one sequence delta without a full Chat get', async () => {
    const first: WorkbenchChatBlock = {kind: 'user_message', blockId: 'b1', text: 'First', createdAt: 1};
    const second: WorkbenchChatBlock = {kind: 'assistant_message', blockId: 'b2', text: 'Second reply', status: 'complete', startedAt: 2};
    const wb = memoryWorkbench([first]);
    const service: WorkbenchDocumentService = {
        ...wb.service,
        getChat: async (chatId) => {
            wb.calls.push({name: 'getChat', args: [chatId]});
            return {chatId, title: 'Chat', updatedAt: 1, lastSeq: 1, activeBranchId: 'main', blocks: [first]};
        },
        chatEvents: async (chatId, afterSeq) => {
            wb.calls.push({name: 'chatEvents', args: [chatId, afterSeq]});
            return {
                chatId, afterSeq, lastSeq: 2, title: 'Chat', updatedAt: 2, activeBranchId: 'main',
                status: 'delta', branchUpserts: [], turnUpserts: [], blockUpserts: [{index: 1, block: second}],
            };
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        const getChatBefore = chatCalls(wb, 'getChat').length;
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1', 'Chat', 2, 2)], activeTurns: [], runs: [],
        });
        await flush();

        assert.equal(chatCalls(wb, 'getChat').length, getChatBefore, 'contiguous growth never reloads the transcript');
        assert.deepEqual(chatCalls(wb, 'chatEvents').at(-1)?.args, ['chat-1', 1]);
        assert.match(bodyText(fixture), /Second reply/);
    } finally {
        fixture.cleanup();
    }
});

test('a Chat sequence gap falls back to exactly one authoritative full get', async () => {
    const first: WorkbenchChatBlock = {kind: 'user_message', blockId: 'b1', text: 'First', createdAt: 1};
    const second: WorkbenchChatBlock = {kind: 'assistant_message', blockId: 'b2', text: 'Authoritative reply', status: 'complete', startedAt: 2};
    const wb = memoryWorkbench([first]);
    let getCount = 0;
    const service: WorkbenchDocumentService = {
        ...wb.service,
        getChat: async (chatId) => {
            wb.calls.push({name: 'getChat', args: [chatId]});
            getCount += 1;
            return getCount === 1
                ? {chatId, title: 'Chat', updatedAt: 1, lastSeq: 1, activeBranchId: 'main', blocks: [first]}
                : {chatId, title: 'Chat', updatedAt: 2, lastSeq: 3, activeBranchId: 'main', blocks: [first, second]};
        },
        chatEvents: async (chatId, afterSeq) => {
            wb.calls.push({name: 'chatEvents', args: [chatId, afterSeq]});
            return {
                chatId, afterSeq, lastSeq: 3, title: 'Chat', updatedAt: 2, activeBranchId: 'main',
                status: 'reset_required', reason: 'seq_gap', branchUpserts: [], turnUpserts: [], blockUpserts: [],
            };
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        const getChatBefore = chatCalls(wb, 'getChat').length;
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1', 'Chat', 2, 3)], activeTurns: [], runs: [],
        });
        await flush();
        await flush();

        assert.deepEqual(chatCalls(wb, 'chatEvents').at(-1)?.args, ['chat-1', 1]);
        assert.equal(chatCalls(wb, 'getChat').length, getChatBefore + 1, 'gap recovery performs one full refresh');
        assert.match(bodyText(fixture), /Authoritative reply/);
    } finally {
        fixture.cleanup();
    }
});

test('a snapshot from a foreign workspace is rejected before touching shell state', async () => {
    const wb = memoryWorkbench([{ kind: 'user_message', blockId: 'b1', text: 'First', createdAt: 1 }]);
    const fixture = mount(libraryView(), { workbenchDocuments: wb.service });
    try {
        await flush();
        openPanel(fixture);
        const getChatBefore = chatCalls(wb, 'getChat').length;
        const tabsBefore = tabLabels(fixture);
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-2',
            modelConfigured: true,
            defaultChatId: 'chat-foreign',
            chats: [chatSummary('chat-foreign', 'Foreign')],
            activeTurns: [],
            runs: [],
        });
        await flush();
        assert.equal(chatCalls(wb, 'getChat').length, getChatBefore, 'foreign snapshot never triggers a chat load');
        assert.deepEqual(tabLabels(fixture), tabsBefore, 'foreign snapshot never rewrites documents');
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')],
            activeTurns: [],
            runs: [],
        });
        await flush();
        assert.match(bodyText(fixture), /First/, 'the current workspace snapshot still applies');
    } finally {
        fixture.cleanup();
    }
});

test('out-of-order getChat responses for the same chat never roll back the transcript', async () => {
    const wb = memoryWorkbench();
    const pendingGetChat: Array<(chat: WorkbenchChatDocument) => void> = [];
    const service: WorkbenchDocumentService = {
        ...wb.service,
        getChat: (chatId) => {
            wb.calls.push({name: 'getChat', args: [chatId]});
            return new Promise<WorkbenchChatDocument>((resolve) => {pendingGetChat.push(resolve);});
        },
    };
    const snap = (): WorkbenchSnapshot => ({
        workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1', chats: [chatSummary('chat-1')], activeTurns: [], runs: [],
    });
    const chatWith = (blockId: string, text: string): WorkbenchChatDocument => ({
        chatId: 'chat-1', title: 'Chat', blocks: [{kind: 'user_message', blockId, text, createdAt: 1}],
    });
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        assert.equal(pendingGetChat.length, 1, 'initial load requested the chat');
        pendingGetChat[0]?.(chatWith('b1', 'version one'));
        await flush();
        assert.match(bodyText(fixture), /version one/);

        fixture.handle.setWorkbenchSnapshot(snap());
        fixture.handle.setWorkbenchSnapshot(snap());
        assert.equal(pendingGetChat.length, 3, 'each pushed snapshot refreshes the chat');
        pendingGetChat[2]?.(chatWith('b3', 'version three'));
        await flush();
        pendingGetChat[1]?.(chatWith('b2', 'version two'));
        await flush();
        assert.match(bodyText(fixture), /version three/);
        assert.doesNotMatch(bodyText(fixture), /version two/, 'the older response can never roll back the newer one');
    } finally {
        fixture.cleanup();
    }
});

test('a stale internal snapshot response never overwrites a newer pushed snapshot', async () => {
    const wb = memoryWorkbench();
    let turnState: 'running' | 'paused' = 'running';
    const snapshot = (): WorkbenchSnapshot => ({
        workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1', chats: [chatSummary('chat-1')],
        activeTurns: [{chatId: 'chat-1', sessionId: 'session-1', state: turnState, resumable: true}],
        runs: [],
    });
    let deferredSnapshots: Array<(value: WorkbenchSnapshot) => void> | null = null;
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => {
            wb.calls.push({name: 'snapshot', args: []});
            if (deferredSnapshots === null) {return Promise.resolve(snapshot());}
            return new Promise<WorkbenchSnapshot>((resolve) => {deferredSnapshots?.push(resolve);});
        },
        pauseChatTurn: (sessionId) => {
            wb.calls.push({name: 'pauseChatTurn', args: [sessionId]});
            turnState = 'paused';
            return Promise.resolve({sessionId, state: 'paused', resumable: true});
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        deferredSnapshots = [];
        clickAction(fixture, 'pause-chat-turn');
        await flush();
        assert.equal(deferredSnapshots.length, 1, 'the pause completion issued one internal snapshot');

        fixture.handle.setWorkbenchSnapshot(snapshot());
        await flush();
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="resume-chat-turn"]'), 'the pushed snapshot shows the paused turn');

        turnState = 'running';
        deferredSnapshots[0]?.(snapshot());
        await flush();
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="resume-chat-turn"]'), 'the stale internal snapshot is dropped');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="pause-chat-turn"]'), null);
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
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Automation: Submit weekly report']);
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

        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Automation: Submit weekly report'], 'no run tab');
        assert.match(composerText(fixture), /no longer exists/);
    } finally {
        fixture.cleanup();
    }
});

test('dirty Script Run freezes the exact current buffer without saving or loading the persisted automation', async () => {
    const wb = memoryWorkbench();
    const saves: string[] = [];
    const persisted = 'output result = "saved"\n';
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source: persisted, savedSource: persisted, revision: 'rev-saved', analysis: null}),
        createDraft: () => ({automationName: 'invoice', source: persisted, savedSource: persisted, revision: 'rev-saved', analysis: null}),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: () => Promise.resolve({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
        saveProgram: (document: ProgramDocumentState) => {saves.push(document.source); return Promise.resolve(document);},
    };
    const fixture = mount(idleView(), {workbenchDocuments: wb.service, programDocuments});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const dirty = 'output result = "unsaved current buffer"\n';
        editor.value = dirty;
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));
        const toggle = fixture.shadow.querySelector('[data-rpa-product-action="toggle-breakpoint:1"]') as HTMLButtonElement;
        toggle.click();
        assert.ok(fixture.shadow.querySelector('[data-rpa-editor-breakpoint="true"]'), 'gutter click enables a persistent line breakpoint');
        editor.setSelectionRange(0, 0);
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'F9', bubbles: true, cancelable: true}));
        assert.equal(fixture.shadow.querySelector('[data-rpa-editor-breakpoint="true"]'), null, 'F9 removes the breakpoint at the caret line');
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'F9', bubbles: true, cancelable: true}));
        assert.ok(fixture.shadow.querySelector('[data-rpa-editor-breakpoint="true"]'), 'F9 restores the breakpoint at the caret line');

        const restored = fixture.shadow.querySelector('[data-rpa-product-action="toggle-breakpoint:1"]') as HTMLButtonElement;
        restored.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 30, clientY: 30}));
        const conditionMenu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        const addCondition = Array.from(conditionMenu.querySelectorAll('button')).find((button) => button.textContent === 'Add Condition…') as HTMLButtonElement;
        assert.ok(addCondition, 'breakpoint context menu exposes a conditional breakpoint editor');
        addCondition.click();
        const conditionInput = fixture.shadow.querySelector('[data-rpa-product-field="breakpoint-condition"]') as HTMLInputElement;
        assert.ok(conditionInput);
        assert.equal(conditionInput.closest('.rpa-editor-breakpoint-condition')?.hasAttribute('hidden'), false);
        conditionInput.value = 'eq(input.ready, true)';
        conditionInput.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
        const conditional = fixture.shadow.querySelector('[data-rpa-editor-breakpoint-condition="eq(input.ready, true)"]') as HTMLButtonElement;
        assert.ok(conditional);
        assert.ok(conditional.classList.contains('rpa-editor-breakpoint-slot--conditional'), 'conditional breakpoint uses a distinct diamond glyph');

        conditional.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 30, clientY: 30}));
        const disableMenu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        const disable = Array.from(disableMenu.querySelectorAll('button')).find((button) => button.textContent === 'Disable Breakpoint') as HTMLButtonElement;
        assert.ok(disable, 'breakpoint context menu exposes Disable without deleting the breakpoint');
        disable.click();
        const disabled = fixture.shadow.querySelector('[data-rpa-editor-breakpoint="disabled"]') as HTMLButtonElement;
        assert.ok(disabled);
        assert.equal(disabled.getAttribute('data-rpa-editor-breakpoint-enabled'), 'false');
        assert.equal(disabled.getAttribute('data-rpa-editor-breakpoint-condition'), 'eq(input.ready, true)');
        assert.ok(disabled.classList.contains('rpa-editor-breakpoint-slot--disabled'));
        const run = fixture.shadow.querySelector('[data-rpa-product-action="test-run"]') as HTMLButtonElement;
        assert.ok(run, 'dirty Script still exposes Run');
        assert.equal(run.disabled, false, 'dirty state alone never disables Run');

        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'F5', bubbles: true, cancelable: true,
        }));
        await flush();
        assert.deepEqual(chatCalls(wb, 'startRunSource').map((call) => call.args), [[dirty, 'sha256:test', 'invoice', []]], 'F5 runs the exact analyzed dirty buffer and excludes disabled breakpoints');
        assert.equal(chatCalls(wb, 'startRun').length, 0, 'current-buffer Run never reloads the saved artifact');
        assert.deepEqual(saves, [], 'Run does not persist the current buffer');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');
        assert.equal(Array.from(wb.runs.values()).at(-1)?.automation.revision, 'sha256:test');

        clickTab(fixture, 'script');
        const returned = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(returned, editor, 'Run and breakpoint rerenders keep the same editor node');
        assert.equal(returned.value, dirty);
        const stillDisabled = fixture.shadow.querySelector('[data-rpa-editor-breakpoint="disabled"]') as HTMLButtonElement;
        assert.ok(stillDisabled, 'disabled state remains attached to this Script identity');
        stillDisabled.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 30, clientY: 30}));
        const enableMenu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        const enable = Array.from(enableMenu.querySelectorAll('button')).find((button) => button.textContent === 'Enable Breakpoint') as HTMLButtonElement;
        assert.ok(enable);
        enable.click();
        assert.ok(fixture.shadow.querySelector('[data-rpa-editor-breakpoint="true"]'));

        (fixture.shadow.querySelector('[data-rpa-product-action="test-run"]') as HTMLButtonElement).click();
        await flush();
        assert.deepEqual(chatCalls(wb, 'startRunSource').map((call) => call.args), [
            [dirty, 'sha256:test', 'invoice', []],
            [dirty, 'sha256:test', 'invoice', [{line: 1, condition: 'eq(input.ready, true)'}]],
        ], 're-enabled conditional breakpoint is frozen into the next Run');
        clickTab(fixture, 'script');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'), 'Run leaves the editor buffer dirty');
    } finally {
        fixture.cleanup();
    }
});

test('Run current Script reports input-aware preflight diagnostics without creating a Run', async () => {
    const wb = memoryWorkbench();
    const sourceHash = 'sha256:run-input' as const;
    wb.startResults.push({
        status: 'preflight_rejected',
        sourceHash,
        diagnostics: [{
            code: 'ERR_DSL_INPUT_REF_NOT_FOUND',
            message: 'DSL input ref is not provided: input.value',
            path: 'body.0.expr',
        }],
    });
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source: '', savedSource: '', analysis: null}),
        createDraft: () => ({source: '', savedSource: '', analysis: null}),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: () => Promise.resolve({sourceHash, executable: true, diagnostics: []}),
        saveProgram: (document: ProgramDocumentState) => Promise.resolve(document),
    };
    const fixture = mount(idleView(), {workbenchDocuments: wb.service, programDocuments});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const source = 'output ok = input.value\n';
        editor.value = source;
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));

        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'F5', bubbles: true, cancelable: true,
        }));
        await flush();

        assert.deepEqual(chatCalls(wb, 'startRunSource').map((call) => call.args), [[source, sourceHash, undefined, []]]);
        assert.equal(wb.runs.size, 0, 'preflight rejection creates no Run record');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'script', 'preflight rejection keeps the Script document active');
        assert.match(composerText(fixture), /DSL input ref is not provided: input\.value/u);
    } finally {
        fixture.cleanup();
    }
});

test('Run current Script never reaches Run start when ProgramAnalysis rejects the current source', async () => {
    const wb = memoryWorkbench();
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source: '', savedSource: '', analysis: null}),
        createDraft: () => ({source: '', savedSource: '', analysis: null}),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: () => Promise.resolve({
            sourceHash: 'sha256:invalid' as const,
            executable: false,
            diagnostics: [{severity: 'error' as const, message: 'backend authoritative diagnostic'}],
        }),
        saveProgram: (document: ProgramDocumentState) => Promise.resolve(document),
    };
    const fixture = mount(idleView(), {workbenchDocuments: wb.service, programDocuments});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        editor.value = 'let broken = 1\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'F5', bubbles: true, cancelable: true,
        }));
        await flush();

        assert.equal(chatCalls(wb, 'startRunSource').length, 0);
        assert.equal(wb.runs.size, 0);
        assert.match(fixture.shadow.querySelector('.rpa-editor-global-diagnostics')?.textContent ?? '', /backend authoritative diagnostic/u);
    } finally {
        fixture.cleanup();
    }
});

test('an unnamed Script draft can Run from the Composer without acquiring a persisted name', async () => {
    const wb = memoryWorkbench();
    const saves: string[] = [];
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source: '', savedSource: '', revision: 'rev-1', analysis: null}),
        createDraft: () => ({source: '', savedSource: '', analysis: null}),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: () => Promise.resolve({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
        saveProgram: (document: ProgramDocumentState) => {saves.push(document.source); return Promise.resolve(document);},
    };
    const fixture = mount(idleView(), {workbenchDocuments: wb.service, programDocuments});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const source = 'output draft = input.value\n';
        editor.value = source;
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        (fixture.shadow.querySelector('[data-rpa-product-mode="run"]') as HTMLButtonElement).click();
        const runComposer = fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement;
        assert.equal(runComposer.hidden, true, 'Run mode hides free text until a typed Run input contract exists');
        assert.equal(runComposer.placeholder.includes('Run inputs'), false, 'Run mode never suggests discarded free-text inputs');
        const runPrimary = fixture.shadow.querySelector('[data-rpa-product-action="send"]') as HTMLButtonElement;
        const editorRun = fixture.shadow.querySelector('[data-rpa-product-action="test-run"]') as HTMLButtonElement;
        assert.equal(runPrimary.getAttribute('aria-label'), 'Run current script');
        assert.equal(runPrimary.querySelector('path')?.getAttribute('d'), editorRun.querySelector('path')?.getAttribute('d'),
            'Run mode uses the same play glyph as the Script Run action instead of a message-send arrow');
        clickAction(fixture, 'send');
        await flush();
        assert.deepEqual(chatCalls(wb, 'startRunSource').map((call) => call.args), [[source, 'sha256:test', undefined, []]]);
        assert.equal(chatCalls(wb, 'startRun').length, 0);
        assert.deepEqual(saves, []);
    } finally {
        fixture.cleanup();
    }
});

test('Build authors an unnamed local Script draft without saving or falling back to Agent task execution', async () => {
    const wb = memoryWorkbench();
    const saves: string[] = [];
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source: '', savedSource: '', revision: 'rev-1', analysis: null}),
        createDraft: () => ({source: '', savedSource: '', analysis: null}),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: () => Promise.resolve({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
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
        assert.match(fixture.shadow.querySelector('.rpa-build-review-summary')?.textContent ?? '', /Adds built output\./u);
        clickAction(fixture, 'review-build-diff');
        assert.match(fixture.shadow.querySelector('.rpa-build-diff')?.textContent ?? '', /\+ output built = input\.value/u);
        clickAction(fixture, 'reveal-build-change');
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), 'output built = input.value');
        clickAction(fixture, 'undo-build-change');
        const afterUndo = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(afterUndo, editor, 'Build undo keeps the persistent editor node');
        assert.equal(afterUndo.value, '', 'Build undo restores the exact pre-Build source');
        assert.equal(fixture.shadow.querySelector('.rpa-build-review:not([hidden])'), null, 'completed undo clears the Build review bar');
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
        openProgram: (name: string) => Promise.resolve({automationName: name, source: '', savedSource: '', revision: 'rev-1', analysis: null}),
        createDraft: () => ({source: '', savedSource: '', analysis: null}),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: () => Promise.resolve({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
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

test('Run source locations navigate to the persistent Script editor and Script returns to the latest Run', async () => {
    const wb = memoryWorkbench();
    const source = 'let vendors = input.vendors\nfor vendor in vendors\n  output invoice = vendor\n';
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source, savedSource: source, revision: 'rev-source', analysis: null}),
        createDraft: () => ({automationName: 'invoice', source, savedSource: source, revision: 'rev-source', analysis: null}),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: () => Promise.resolve({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
        saveProgram: (document: ProgramDocumentState) => Promise.resolve(document),
    };
    const completed = {
        id: 'main:body.0',
        path: 'body.0',
        kind: 'statement' as const,
        label: 'Prepare vendors',
        children: [] as string[],
        lifecycle: 'completed' as const,
        source: {line: 1, column: 1, endLine: 1, endColumn: 27},
    };
    const loop = {
        id: 'main:body.1',
        path: 'body.1',
        kind: 'loop' as const,
        label: 'For each vendor',
        children: [] as string[],
        lifecycle: 'pending' as const,
        source: {line: 2, column: 1, endLine: 2, endColumn: 22},
    };
    const service: WorkbenchDocumentService = {
        ...wb.service,
        startRunSource: (runSource, sourceHash, automationName, breakpointLines) => {
            wb.calls.push({name: 'startRunSource', args: [runSource, sourceHash, automationName, breakpointLines]});
            const run: WorkbenchAutomationRun = {
                runId: 'run-source-nav',
                automation: {id: automationName ?? 'draft', ...(automationName ? {name: automationName} : {}), revision: sourceHash},
                status: 'paused',
                startedAt: 1000,
                sourceLocation: loop.source,
                program: {nodes: [completed, loop]},
                currentNode: completed,
                controls: {pause: {supported: false}, resume: {supported: true}, stepInto: {supported: true}, stepOver: {supported: true}, stepOut: {supported: true}, restart: {supported: true}, stop: {supported: true}},
            };
            wb.runs.set(run.runId, run);
            return Promise.resolve({status: 'started' as const, run});
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service, programDocuments});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const before = editor;
        clickAction(fixture, 'test-run');
        await flush();
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');

        clickTab(fixture, 'script');
        const current = fixture.shadow.querySelector('[data-rpa-editor-current-instruction="true"][data-rpa-editor-line="2"]');
        assert.ok(current, 'Script projects the runtime instruction pointer, not the last completed Program node');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="script-source"]'), before, 'current-instruction projection never remounts the editor');
        clickAction(fixture, 'open-latest-run');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');

        clickAction(fixture, 'run-source:main:body.1');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
        const returned = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(returned, before, 'Run-to-Script navigation reuses the persistent editor node');
        assert.equal(returned.value.slice(returned.selectionStart, returned.selectionEnd), 'for vendor in vendors');
        assert.equal(fixture.shadow.activeElement, returned, 'source navigation focuses the Script editor');

        clickAction(fixture, 'open-latest-run');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="run:run-source-nav"]'));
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
            controls: {pause: {supported: false}, resume: {supported: false}, ...unsupportedStepControls, stop: {supported: true}},
        },
    });
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);
        const runContext = fixture.shadow.querySelector('[data-rpa-composer-context="Run: For each vendor"]');
        assert.ok(runContext, 'Composer projects the current Run node as compact human-readable context');
        assert.equal(runContext.textContent.includes('run-tree'), false, 'Run context never exposes runId');
        const program = fixture.shadow.querySelector('[data-rpa-product-block="run-program"]') as HTMLElement;
        assert.ok(program);
        assert.match(program.textContent, /For each vendor/);
        assert.match(program.textContent, /Download invoice/);
        assert.match(program.textContent, /Line 2/);
        assert.ok(program.querySelector('[aria-current="step"]'));
        assert.ok(program.querySelector('[data-rpa-product-lifecycle="skipped"]'));
        const unselectedChild = program.querySelector('[data-rpa-product-program-node="main:body.0.body.0"]') as HTMLElement;
        assert.equal(unselectedChild.getAttribute('aria-selected'), 'false');
        unselectedChild.focus();
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')], activeTurns: [],
            runs: [wb.runs.get('run-tree') as WorkbenchAutomationRun],
        });
        await flush();
        const unselectedAfterRefresh = fixture.shadow.querySelector('[data-rpa-product-program-node="main:body.0.body.0"]');
        assert.equal(fixture.shadow.activeElement, unselectedAfterRefresh,
            'streaming preserves keyboard focus on a Program row even before the user selects it');
        const toggles = program.querySelectorAll<HTMLButtonElement>('.rpa-run-program-toggle:not(:disabled)');
        assert.equal(toggles.length, 2, 'the sequence and loop expose real disclosure controls');
        toggles[1].click();
        const collapsedProgram = fixture.shadow.querySelector('[data-rpa-product-block="run-program"]') as HTMLElement;
        assert.equal(collapsedProgram.textContent.includes('Download invoice'), false, 'the user can collapse a Program branch');
        const focusedNode = collapsedProgram.querySelector('[aria-selected="true"]') as HTMLElement;
        focusedNode.focus();
        assert.equal(fixture.shadow.activeElement, focusedNode);

        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')],
            activeTurns: [],
            runs: [{
                runId: 'run-tree',
                automation: {id: 'Submit weekly report', name: 'Submit weekly report', revision: 'rev-tree'},
                status: 'paused',
                startedAt: 1000,
                program: {nodes: [root, {...loop, lifecycle: 'completed'}, {...child, lifecycle: 'running'}]},
                currentNode: {...child, lifecycle: 'running'},
                controls: {pause: {supported: false}, resume: {supported: true}, ...unsupportedStepControls, stop: {supported: true}},
            }],
        });
        await flush();
        const updatedProgram = fixture.shadow.querySelector('[data-rpa-product-block="run-program"]') as HTMLElement;
        assert.equal(updatedProgram.textContent.includes('Download invoice'), false, 'streaming preserves the collapsed branch');
        const selectedAfterStreaming = updatedProgram.querySelector('[aria-selected="true"]') as HTMLElement;
        assert.match(selectedAfterStreaming.textContent, /For each vendor/,
            'streaming preserves the user-selected Program node instead of following current');
        assert.equal(fixture.shadow.activeElement, selectedAfterStreaming,
            'streaming preserves keyboard focus on the selected Program node');
        const updatedToggles = updatedProgram.querySelectorAll<HTMLButtonElement>('.rpa-run-program-toggle:not(:disabled)');
        updatedToggles[1].click();
        const reopenedProgram = fixture.shadow.querySelector('[data-rpa-product-block="run-program"]') as HTMLElement;
        assert.match(reopenedProgram.querySelector('[aria-current="step"]')?.textContent ?? '', /Download invoice/,
            'reopening the branch reveals the new truthful current node');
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
            controls: {pause: {supported: false}, resume: {supported: true}, ...unsupportedStepControls, stop: {supported: true}},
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

test('multiple Run compare stays inside the Run document and compares only authoritative projections', async () => {
    const wb = memoryWorkbench();
    const controls = {
        pause: {supported: false}, resume: {supported: false},
        stepInto: {supported: false}, stepOver: {supported: false}, stepOut: {supported: false},
        restart: {supported: false}, stop: {supported: false},
    } as const;
    const first: WorkbenchAutomationRun = {
        runId: 'opaque-run-a',
        automation: {id: 'weekly', name: 'Submit weekly report', revision: 'sha256:aaaa111111'},
        status: 'completed', startedAt: 100, endedAt: 200,
        output: 'result = one', controls,
        program: {nodes: [
            {id: 'a-0', path: 'body.0', kind: 'statement', label: 'Prepare report', children: [], lifecycle: 'completed'},
            {id: 'a-1', path: 'body.1', kind: 'output', label: 'Publish result', children: [], lifecycle: 'completed'},
        ]},
    };
    const second: WorkbenchAutomationRun = {
        runId: 'opaque-run-b',
        automation: {id: 'weekly', name: 'Submit weekly report', revision: 'sha256:aaaa111111'},
        status: 'failed', startedAt: 300, endedAt: 400,
        output: 'result = two', failure: {code: 'E_OUTPUT', message: 'Output validation failed'}, controls,
        program: {nodes: [
            {id: 'b-0', path: 'body.0', kind: 'statement', label: 'Prepare report', children: [], lifecycle: 'failed'},
            {id: 'b-2', path: 'body.2', kind: 'statement', label: 'Recovery step', children: [], lifecycle: 'skipped'},
        ]},
    };
    wb.startResults.push({status: 'started', run: first}, {status: 'started', run: second});
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);
        await startAutomationRun(fixture);
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');
        assert.deepEqual(
            tabLabels(fixture).slice(-2),
            ['Submit weekly report · #opaq…un-a', 'Submit weekly report · #opaq…un-b'],
            'same Automation revision remains distinguishable by stable execution identity',
        );
        const firstRunTab = fixture.shadow.querySelector('[data-rpa-product-tab="run:opaque-run-a"]') as HTMLElement;
        const secondRunTab = fixture.shadow.querySelector('[data-rpa-product-tab="run:opaque-run-b"]') as HTMLElement;
        assert.equal(firstRunTab.querySelector('.rpa-tab-label')?.textContent, 'Submit weekly report');
        assert.equal(firstRunTab.querySelector('.rpa-tab-discriminator')?.textContent, ' · #opaq…un-a');
        assert.equal(secondRunTab.querySelector('.rpa-tab-label')?.textContent, 'Submit weekly report');
        assert.equal(secondRunTab.querySelector('.rpa-tab-discriminator')?.textContent, ' · #opaq…un-b');

        clickAction(fixture, 'compare-run');
        const menu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        assert.ok(menu, 'Run comparison uses a transient candidate menu');
        const candidate = Array.from(menu.querySelectorAll('button')).find((button) =>
            button.textContent.includes('#opaq…un-a'));
        assert.ok(candidate, 'candidate includes a stable execution discriminator even for the same Automation revision');
        assert.match(candidate.textContent, /rev aaaa11111/u);
        candidate.click();

        const compare = fixture.shadow.querySelector('[data-rpa-product-run-compare="true"]') as HTMLElement;
        assert.ok(compare);
        const compareText = compare.textContent;
        assert.match(compareText, /rev aaaa11111/);
        assert.match(compareText, /#opaq…un-a/u);
        assert.match(compareText, /#opaq…un-b/u);
        assert.match(compareText, /Failed/);
        assert.match(compareText, /Completed/);
        assert.match(compareText, /result = two/);
        assert.match(compareText, /result = one/);
        assert.match(compareText, /The run could not complete “Prepare report”/u);
        assert.match(compareText, /Developer mode/u);
        assert.doesNotMatch(compareText, /E_OUTPUT|Output validation failed/u);
        assert.match(compareText, /body\.0/);
        assert.match(compareText, /body\.1/);
        assert.match(compareText, /body\.2/);
        assert.match(compareText, /Only in compared Run|Only in current Run/);
        assert.doesNotMatch(bodyText(fixture), /opaque-run-[ab]/, 'raw run ids never become product-visible compare labels');
        assert.deepEqual(chatCalls(wb, 'stopRun'), []);
        assert.deepEqual(chatCalls(wb, 'restartRun'), []);

        clickAction(fixture, 'compare-run');
        const stopMenu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        const stopComparing = Array.from(stopMenu.querySelectorAll('button')).find((button) => button.textContent === 'Stop comparing') as HTMLButtonElement;
        assert.ok(stopComparing);
        stopComparing.click();
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-run-compare="true"]'), null);
        assert.equal(tabLabels(fixture).filter((label) => label.startsWith('Submit weekly report · #opaq…un-')).length, 2, 'compare never merges or closes Run tabs');

        const closeFirst = fixture.shadow.querySelector('[data-rpa-product-tab-close="run:opaque-run-a"]') as HTMLButtonElement;
        assert.ok(closeFirst);
        closeFirst.click();
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-action="compare-run"]'),
            null,
            'closing a service Run releases its cached projection so it is no longer a compare candidate',
        );
    } finally {
        fixture.cleanup();
    }
});

test('Run Program overview renders the exact backend node-link graph and shares selection with the tree', async () => {
    const wb = memoryWorkbench();
    const root = {id: 'graph-root', path: '', kind: 'sequence' as const, label: 'Program', children: ['graph-loop'], lifecycle: 'completed' as const};
    const loop = {id: 'graph-loop', path: 'body.0', kind: 'loop' as const, label: 'For each vendor', parentId: 'graph-root', children: ['graph-child'], lifecycle: 'running' as const, source: {line: 2, column: 1, endLine: 4, endColumn: 1}};
    const child = {id: 'graph-child', path: 'body.0.body.0', kind: 'statement' as const, label: 'Download invoice', parentId: 'graph-loop', children: [] as string[], lifecycle: 'skipped' as const, source: {line: 3, column: 3, endLine: 3, endColumn: 24}};
    wb.startResults.push({
        status: 'started',
        run: {
            runId: 'run-overview',
            automation: {id: 'Submit weekly report', name: 'Submit weekly report', revision: 'rev-overview'},
            status: 'running', startedAt: 1000,
            program: {nodes: [root, loop, child]}, currentNode: loop,
            controls: {pause: {supported: false}, resume: {supported: false}, ...unsupportedStepControls, stop: {supported: true}},
        },
    });
    const fixture = mount(libraryView(), {workbenchDocuments: wb.service});
    try {
        await flush();
        openPanel(fixture);
        await startAutomationRun(fixture);

        let overview = fixture.shadow.querySelector('[data-rpa-product-block="run-overview"]') as HTMLDetailsElement;
        assert.ok(overview);
        assert.equal(overview.open, true);
        assert.match(overview.querySelector('.rpa-run-overview-count')?.textContent ?? '', /3 nodes · 1 running · 0 failed · 1 skipped/);
        assert.equal(overview.querySelectorAll('[data-rpa-product-graph-node]').length, 3, 'one overview node per backend Program node');
        assert.equal(overview.querySelectorAll('[data-rpa-product-graph-edge="true"]').length, 2, 'edges come only from the two backend parent links');
        assert.match(overview.querySelector('[aria-current="step"]')?.getAttribute('aria-label') ?? '', /For each vendor, running/);
        assert.ok(overview.querySelector('[data-rpa-product-lifecycle="skipped"]'));

        const overviewSummary = overview.querySelector('summary') as HTMLElement;
        overviewSummary.focus();
        assert.equal(fixture.shadow.activeElement, overviewSummary);
        overview.open = false;
        overview.dispatchEvent(new fixture.dom.window.Event('toggle'));
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1', chats: [chatSummary('chat-1')], activeTurns: [],
            runs: [{
                runId: 'run-overview',
                automation: {id: 'Submit weekly report', name: 'Submit weekly report', revision: 'rev-overview'},
                status: 'paused', startedAt: 1000,
                program: {nodes: [root, {...loop, lifecycle: 'completed'}, {...child, lifecycle: 'running'}]},
                currentNode: {...child, lifecycle: 'running'},
                controls: {pause: {supported: false}, resume: {supported: true}, ...unsupportedStepControls, stop: {supported: true}},
            }],
        });
        await flush();
        overview = fixture.shadow.querySelector('[data-rpa-product-block="run-overview"]') as HTMLDetailsElement;
        assert.equal(overview.open, false, 'overview disclosure survives streaming rerender');
        assert.equal(fixture.shadow.activeElement, overview.querySelector('summary'),
            'overview summary keeps keyboard focus across streaming rerender');
        assert.match(overview.querySelector('[aria-current="step"]')?.getAttribute('aria-label') ?? '', /Download invoice, running/,
            'overview current node follows the authoritative updated Program projection');

        overview.open = true;
        overview.dispatchEvent(new fixture.dom.window.Event('toggle'));
        (overview.querySelector('[data-rpa-product-graph-node="graph-child"]') as SVGGElement).dispatchEvent(
            new fixture.dom.window.MouseEvent('click', {bubbles: true}),
        );
        const tree = fixture.shadow.querySelector('[data-rpa-product-block="run-program"]') as HTMLElement;
        assert.match(tree.querySelector('[aria-selected="true"]')?.textContent ?? '', /Download invoice/,
            'overview selection is the same Program selection used by the tree');
        assert.match(tree.textContent, /Download invoice/, 'overview selection expands ancestors so the selected node is visible');
        assert.doesNotMatch(bodyText(fixture), /run-overview|graph-child|graph-loop/, 'opaque Run/Program ids stay out of visible overview copy');
    } finally {
        fixture.cleanup();
    }
});

test('a stale Chat rename completion cannot write into another selected Chat', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {
        chatId: 'chat-a', title: 'Primary', blocks: [{kind: 'assistant_message', blockId: 'a', text: 'Primary answer', status: 'complete', startedAt: 1}],
    };
    const secondary: WorkbenchChatDocument = {
        chatId: 'chat-b', title: 'Secondary', blocks: [{kind: 'assistant_message', blockId: 'b', text: 'Secondary answer', status: 'complete', startedAt: 1}],
    };
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const pendingRename = deferred<WorkbenchChatDocument>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(chatSnapshot('chat-a', ['chat-a', 'chat-b'])),
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            if (!chat) {return Promise.reject(new Error('missing chat'));}
            return Promise.resolve(chat);
        },
        renameChat: (chatId, title) => {
            wb.calls.push({name: 'renameChat', args: [chatId, title]});
            return pendingRename.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'rename-chat');
        const rename = fixture.shadow.querySelector<HTMLInputElement>('.rpa-chat-rename-input');
        assert.ok(rename);
        rename.value = 'Primary renamed';
        rename.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));

        const select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();

        pendingRename.resolve({...primary, title: 'Primary renamed'});
        await flush();

        assert.equal(select.value, 'chat-b');
        assert.match(bodyText(fixture), /Secondary answer/u);
        assert.doesNotMatch(bodyText(fixture), /Primary renamed/u, 'the old Chat rename never replaces the current Chat');
    } finally {
        fixture.cleanup();
    }
});

test('stale Chat edit and regenerate completions cannot write into another selected Chat', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {
        chatId: 'chat-a',
        title: 'Primary',
        turns: [{turnId: 'turn-a', userMessageId: 'user-a', assistantMessageId: 'assistant-a'}],
        blocks: [
            {kind: 'user_message', blockId: 'user-a', text: 'Original A', createdAt: 1},
            {kind: 'assistant_message', blockId: 'assistant-a', text: 'Primary answer', status: 'complete', startedAt: 2},
        ],
    };
    const secondary: WorkbenchChatDocument = {
        chatId: 'chat-b', title: 'Secondary', blocks: [{kind: 'assistant_message', blockId: 'b', text: 'Secondary answer', status: 'complete', startedAt: 1}],
    };
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const pendingEdit = deferred<Awaited<ReturnType<NonNullable<WorkbenchDocumentService['editUserMessage']>>>>();
    const pendingRegenerate = deferred<Awaited<ReturnType<NonNullable<WorkbenchDocumentService['regenerateAssistant']>>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(chatSnapshot('chat-a', ['chat-a', 'chat-b'])),
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            if (!chat) {return Promise.reject(new Error('missing chat'));}
            return Promise.resolve(chat);
        },
        editUserMessage: (chatId, turnId, text) => {
            wb.calls.push({name: 'editUserMessage', args: [chatId, turnId, text]});
            return pendingEdit.promise;
        },
        regenerateAssistant: (chatId, turnId) => {
            wb.calls.push({name: 'regenerateAssistant', args: [chatId, turnId]});
            return pendingRegenerate.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'edit-user:user-a');
        const editor = fixture.shadow.querySelector<HTMLTextAreaElement>('.rpa-chat-message-editor');
        assert.ok(editor);
        editor.value = 'Edited A';
        clickAction(fixture, 'save-edit-user:user-a');

        let select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        pendingEdit.resolve({chat: {...primary, blocks: [{kind: 'user_message', blockId: 'edited-a', text: 'Edited A', createdAt: 1}]}, turnId: 'turn-edit'});
        await flush();
        assert.equal(select.value, 'chat-b');
        assert.match(bodyText(fixture), /Secondary answer/u);
        assert.doesNotMatch(bodyText(fixture), /Edited A/u, 'the old edit never replaces the current Chat');

        select.value = 'chat-a';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        clickAction(fixture, 'regenerate-assistant:assistant-a');
        select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        pendingRegenerate.resolve({chat: {...primary, blocks: [{kind: 'assistant_message', blockId: 'regenerated-a', text: 'Regenerated A', status: 'complete', startedAt: 2}]}, turnId: 'turn-regenerated'});
        await flush();
        assert.equal(select.value, 'chat-b');
        assert.match(bodyText(fixture), /Secondary answer/u);
        assert.doesNotMatch(bodyText(fixture), /Regenerated A/u, 'the old regeneration never replaces the current Chat');
    } finally {
        fixture.cleanup();
    }
});

test('a pending New Chat does not reclaim selection after the user switches Chat', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {chatId: 'chat-a', title: 'Primary', blocks: []};
    const secondary: WorkbenchChatDocument = {chatId: 'chat-b', title: 'Secondary', blocks: [{kind: 'assistant_message', blockId: 'b', text: 'Secondary answer', status: 'complete', startedAt: 1}]};
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const pendingCreate = deferred<WorkbenchChatDocument>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(chatSnapshot('chat-a', ['chat-a', 'chat-b'])),
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            if (!chat) {return Promise.reject(new Error('missing chat'));}
            return Promise.resolve(chat);
        },
        createChat: () => {
            wb.calls.push({name: 'createChat', args: [undefined]});
            return pendingCreate.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'new-chat');
        const select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();

        pendingCreate.resolve({chatId: 'chat-c', title: 'Created Chat', blocks: []});
        await flush();

        assert.equal(select.value, 'chat-b');
        assert.match(bodyText(fixture), /Secondary answer/u);
        assert.doesNotMatch(bodyText(fixture), /Created Chat/u, 'an old create intent never reclaims the current Chat');
    } finally {
        fixture.cleanup();
    }
});

test('rapid New Chat completions honor intent order rather than resolve order', async () => {
    const wb = memoryWorkbench();
    const firstCreate = deferred<WorkbenchChatDocument>();
    const secondCreate = deferred<WorkbenchChatDocument>();
    const pendingCreates = [firstCreate, secondCreate];
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(chatSnapshot('chat-a', ['chat-a'])),
        createChat: () => {
            wb.calls.push({name: 'createChat', args: [undefined]});
            const pending = pendingCreates.shift();
            assert.ok(pending);
            return pending.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'new-chat');
        clickAction(fixture, 'new-chat');
        assert.equal(chatCalls(wb, 'createChat').length, 2);

        secondCreate.resolve({chatId: 'chat-d', title: 'Fourth Chat', updatedAt: 4, lastSeq: 0, blocks: []});
        await flush();
        firstCreate.resolve({chatId: 'chat-c', title: 'Third Chat', updatedAt: 3, lastSeq: 0, blocks: []});
        await flush();

        assert.equal((fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement).value, 'chat-d');
    } finally {
        fixture.cleanup();
    }
});

test('archive completion cannot replace a Chat selected during its two awaits', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {chatId: 'chat-a', title: 'Primary', blocks: []};
    const secondary: WorkbenchChatDocument = {chatId: 'chat-b', title: 'Secondary', blocks: [{kind: 'assistant_message', blockId: 'b', text: 'Secondary answer', status: 'complete', startedAt: 1}]};
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const pendingArchive = deferred<boolean>();
    const pendingSnapshot = deferred<WorkbenchSnapshot>();
    const snapshots = [Promise.resolve(chatSnapshot('chat-a', ['chat-a', 'chat-b'])), pendingSnapshot.promise];
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => {
            wb.calls.push({name: 'snapshot', args: []});
            const next = snapshots.shift();
            assert.ok(next);
            return next;
        },
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            if (!chat) {return Promise.reject(new Error('missing chat'));}
            return Promise.resolve(chat);
        },
        archiveChat: (chatId) => {
            wb.calls.push({name: 'archiveChat', args: [chatId]});
            return pendingArchive.promise;
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'archive-chat');
        pendingArchive.resolve(true);
        await flush();
        assert.equal(chatCalls(wb, 'snapshot').length, 2, 'archive completion waits for its replacement snapshot');

        const select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();

        pendingSnapshot.resolve(chatSnapshot('chat-a', ['chat-a']));
        await flush();

        assert.equal(select.value, 'chat-b');
        const transcript = fixture.shadow.querySelector('.rpa-chat-transcript')?.textContent ?? '';
        assert.match(transcript, /Secondary answer/u);
        assert.doesNotMatch(transcript, /Primary/u, 'archive fallback cannot reclaim a Chat selected during either await');
    } finally {
        fixture.cleanup();
    }
});

test('resolveChatId routes a message to the Chat selected while its snapshot is pending', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {chatId: 'chat-a', title: 'Primary', blocks: []};
    const secondary: WorkbenchChatDocument = {chatId: 'chat-b', title: 'Secondary', blocks: []};
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const initialSnapshot = deferred<WorkbenchSnapshot>();
    const sendSnapshot = deferred<WorkbenchSnapshot>();
    const snapshots = [initialSnapshot.promise, sendSnapshot.promise];
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => {
            wb.calls.push({name: 'snapshot', args: []});
            const next = snapshots.shift();
            assert.ok(next);
            return next;
        },
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            if (!chat) {return Promise.reject(new Error('missing chat'));}
            return Promise.resolve(chat);
        },
        appendUserMessage: (chatId, text, attachments) => {
            if (attachments?.length) {wb.calls.push({name: 'appendUserMessage', args: [chatId, text, attachments]});}
            else {wb.calls.push({name: 'appendUserMessage', args: [chatId, text]});}
            return Promise.resolve({chat: chats.get(chatId) as WorkbenchChatDocument, turnId: 'turn-send'});
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        openPanel(fixture);
        typeIntoComposer(fixture, 'Send to the selected Chat');
        clickAction(fixture, 'send');
        await flush();

        fixture.handle.setWorkbenchSnapshot(chatSnapshot('chat-b', ['chat-a', 'chat-b']));
        await flush();
        sendSnapshot.resolve(chatSnapshot('chat-a', ['chat-a', 'chat-b']));
        await flush();

        assert.deepEqual(chatCalls(wb, 'appendUserMessage').map((call) => call.args), [['chat-b', 'Send to the selected Chat']]);
        assert.equal((fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement).value, 'chat-b');
    } finally {
        fixture.cleanup();
    }
});

test('stale Build transcript completions cannot write into another selected Chat', async () => {
    const wb = memoryWorkbench();
    const primary: WorkbenchChatDocument = {chatId: 'chat-a', title: 'Primary', blocks: [{kind: 'assistant_message', blockId: 'a', text: 'A transcript', status: 'complete', startedAt: 1}]};
    const secondary: WorkbenchChatDocument = {chatId: 'chat-b', title: 'Secondary', blocks: [{kind: 'assistant_message', blockId: 'b', text: 'B transcript', status: 'complete', startedAt: 1}]};
    const chats = new Map([[primary.chatId, primary], [secondary.chatId, secondary]]);
    const pendingProposal = deferred<Awaited<ReturnType<WorkbenchDocumentService['buildPropose']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: () => Promise.resolve(chatSnapshot('chat-a', ['chat-a', 'chat-b'])),
        getChat: (chatId) => {
            const chat = chats.get(chatId);
            if (!chat) {return Promise.reject(new Error('missing chat'));}
            return Promise.resolve(chat);
        },
        buildPropose: (chatId, source, instruction, programName) => {
            wb.calls.push({name: 'buildPropose', args: [chatId, source, instruction, programName]});
            return pendingProposal.promise;
        },
        buildCommit: (proposalId) => {
            wb.calls.push({name: 'buildCommit', args: [proposalId]});
            return Promise.resolve({...primary, blocks: [{kind: 'assistant_message', blockId: 'committed-a', text: 'A committed transcript', status: 'complete', startedAt: 1}]});
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-mode="build"]') as HTMLButtonElement).click();
        typeIntoComposer(fixture, 'Build for A');
        clickAction(fixture, 'send');
        await flush();

        clickTab(fixture, 'chat');
        const select = fixture.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        select.value = 'chat-b';
        select.dispatchEvent(new fixture.dom.window.Event('change', {bubbles: true}));
        await flush();
        pendingProposal.resolve({
            proposalId: 'proposal-a',
            chat: primary,
            source: 'output = input',
            semanticChangeSummary: 'Build A.',
            changed: true,
        });
        await flush();
        await flush();

        assert.equal(select.value, 'chat-b');
        assert.match(bodyText(fixture), /B transcript/u);
        assert.doesNotMatch(bodyText(fixture), /A transcript|A committed transcript/u, 'Build transcript results keep their original Chat ownership');
    } finally {
        fixture.cleanup();
    }
});

test('Chat renders Retry alongside Model Settings on model failure and re-submits the failed prompt', async () => {
    const wb = memoryWorkbench();
    const failedChat: WorkbenchChatDocument = {
        chatId: 'chat-1',
        title: 'Chat',
        blocks: [
            {kind: 'user_message', blockId: 'u-1', text: 'Summarize the orders table', createdAt: 1},
            {
                kind: 'assistant_message',
                blockId: 'a-1',
                text: '',
                status: 'failed',
                startedAt: 2,
                error: {
                    code: 'ERR_AGENT_MODEL_REQUEST_FAILED',
                    message: 'Model authentication was rejected. Check the API key in Model Settings.',
                },
            },
        ],
    };
    const appended: string[] = [];
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: async () => ({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1', 'Chat', 2, 2)],
            activeTurns: [],
            runs: [],
        }),
        getChat: async () => failedChat,
        appendUserMessage: async (_chatId, text) => {
            appended.push(text);
            return {
                chat: {
                    ...failedChat,
                    blocks: [...failedChat.blocks, {kind: 'user_message', blockId: 'u-2', text, createdAt: 3}],
                },
                turnId: 'turn-retry',
            };
        },
    };
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        const renameBtn = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="rename-chat"]');
        assert.equal(renameBtn?.title, 'Rename Chat', 'Rename Chat icon button has a title tooltip');
        const retryBtn = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="retry-chat-model-error"]');
        const settingsBtn = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="open-model-settings-from-chat"]');
        assert.ok(retryBtn, 'failed model turn renders Retry button');
        assert.ok(settingsBtn, 'failed model turn renders Model Settings button');
        retryBtn.click();
        await flush();
        assert.deepEqual(appended, ['Summarize the orders table'], 'Retry re-submits the failed user prompt');
    } finally {
        fixture.cleanup();
    }
});

test('Script tab shows a non-intrusive Build generating indicator while buildBusy is true without remounting CodeMirror', async () => {
    const wb = memoryWorkbench();
    const localeStore = createMemoryWorkbenchLocaleStore('en');
    const pendingProposal = deferred<Awaited<ReturnType<WorkbenchDocumentService['buildPropose']>>>();
    const service: WorkbenchDocumentService = {
        ...wb.service,
        buildPropose: (chatId, source, instruction, programName) => {
            wb.calls.push({name: 'buildPropose', args: [chatId, source, instruction, programName]});
            return pendingProposal.promise;
        },
    };
    const programDocuments = {
        available: true,
        openProgram: (name: string) => Promise.resolve({automationName: name, source: '', savedSource: '', revision: 'rev-1', analysis: null}),
        createDraft: () => ({source: '', savedSource: '', analysis: null}),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: () => Promise.resolve({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
        saveProgram: (document: ProgramDocumentState) => Promise.resolve(document),
    };
    const fixture = mount(idleView(), {workbenchDocuments: service, programDocuments, locale: localeStore});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editorBefore = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]');
        assert.ok(editorBefore, 'CodeMirror editor mounted');
        const banner = fixture.shadow.querySelector<HTMLElement>('[data-rpa-build-generating="true"]');
        assert.ok(banner, 'Build generating banner exists in Script document');
        assert.equal(banner.hidden, true, 'banner is hidden while idle');

        (fixture.shadow.querySelector('[data-rpa-product-mode="build"]') as HTMLButtonElement).click();
        typeIntoComposer(fixture, 'Collect table rows');
        clickAction(fixture, 'send');
        await flush();

        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
        assert.equal(banner.hidden, false, 'banner becomes visible while buildBusy is true');
        assert.match(banner.textContent, /Generating script for this page…/u);
        assert.ok(banner.querySelector('.rpa-chat-tool-spinner'), 'banner includes a subtle spinner');
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') === editorBefore,
            'entering buildBusy never remounts CodeMirror',
        );

        await localeStore.write('zh-CN');
        assert.match(banner.textContent, /正在根据当前页面生成脚本…/u);
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') === editorBefore,
            'switching locale during buildBusy never remounts CodeMirror',
        );

        pendingProposal.resolve({
            proposalId: 'prop-gen',
            chat: {chatId: 'chat-1', title: 'Chat', blocks: []},
            source: 'output rows = []\n',
            semanticChangeSummary: 'Added rows output.',
            changed: true,
        });
        await flush();
        await flush();

        assert.equal(banner.hidden, true, 'banner hides immediately once buildBusy completes');
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') === editorBefore,
            'finishing buildBusy never remounts CodeMirror',
        );
    } finally {
        fixture.cleanup();
        setLocale('en');
    }
});

test('service Run panel localizes Overview, status, node counts and frozen Script errors in zh-CN and en', async () => {
    const wb = memoryWorkbench();
    const localeStore = createMemoryWorkbenchLocaleStore('en');
    const runId = 'run-i18n-1';
    const rootNode = {
        id: 'n-root',
        parentId: undefined,
        path: 'root',
        kind: 'sequence' as const,
        label: 'Invoice flow',
        lifecycle: 'running' as const,
        children: ['n-step'],
    };
    const stepNode = {
        id: 'n-step',
        parentId: 'n-root',
        path: 'root/step',
        kind: 'statement' as const,
        label: 'Read rows',
        lifecycle: 'completed' as const,
        children: [],
        source: {line: 2, column: 1, endLine: 2, endColumn: 12},
    };
    const currentRun: WorkbenchAutomationRun = {
        runId,
        automation: {id: 'auto-1', name: 'Invoice flow', revision: 'sha256:abcdef123456'},
        status: 'running',
        startedAt: 1000,
        program: {nodes: [rootNode, stepNode]},
        currentNode: rootNode,
    };
    const service: WorkbenchDocumentService = {
        ...wb.service,
        snapshot: async () => ({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1', 'Chat', 1, 0)],
            activeTurns: [],
            runs: [currentRun],
        }),
        getRun: async () => currentRun,
        startRunSource: async () => ({
            status: 'source_conflict' as const,
            expectedSourceHash: 'sha256:abc' as const,
            actualSourceHash: 'sha256:def' as const,
        }),
    };
    const fixture = mount(idleView(), {
        workbenchDocuments: service,
        locale: localeStore,
        programDocuments: {
            available: true,
            openProgram: async (name) => ({automationName: name, source: 'output ok = true\n', savedSource: 'output ok = true\n', revision: 'rev-1', analysis: null}),
            createDraft: () => ({source: 'output ok = true\n', savedSource: '', analysis: {sourceHash: 'sha256:abc', executable: true, diagnostics: []}}),
            loadDraft: async () => ({source: 'output ok = true\n', savedSource: '', analysis: {sourceHash: 'sha256:abc', executable: true, diagnostics: []}}),
            updateDraft: async (source) => ({source, savedSource: '', analysis: {sourceHash: 'sha256:abc', executable: true, diagnostics: []}}),
            discardDraft: async () => ({source: '', savedSource: '', analysis: null}),
            validateProgram: async () => ({sourceHash: 'sha256:abc', executable: true, diagnostics: []}),
            saveProgram: async (doc) => doc,
        },
    });
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        clickAction(fixture, 'test-run');
        await flush();
        await flush();
        assert.match(composerText(fixture), /The frozen Script changed before Run started\./u);

        await localeStore.write('zh-CN');
        assert.match(composerText(fixture), /运行启动前脚本快照已变更。/u);

        clickTab(fixture, `run:${runId}`);
        const zhText = bodyText(fixture);
        assert.match(zhText, /总览/u);
        assert.match(zhText, /2 个节点 · 1 运行中 · 0 失败 · 0 已跳过/u);
        assert.match(zhText, /运行中/u);
        assert.match(zhText, /第 2 行/u);

        await localeStore.write('en');
        const enText = bodyText(fixture);
        assert.match(enText, /Overview/u);
        assert.match(enText, /2 nodes · 1 running · 0 failed · 0 skipped/u);
        assert.match(enText, /Running/u);
        assert.match(enText, /Line 2/u);
    } finally {
        fixture.cleanup();
        setLocale('en');
    }
});

test('Teach and Annotate authoring overlays receive matching body padding styles', () => {
    assert.match(
        productStyles,
        /\.rpa-body\[data-rpa-product-document='teach-overlay'\],\s*\.rpa-body\[data-rpa-product-document='annotate-overlay'\]\s*\{\s*padding:\s*12px 14px 18px;\s*\}/u,
    );
});
