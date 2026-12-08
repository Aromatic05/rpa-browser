import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bodyText,
    flush,
    idleView,
    keydown,
    mount,
    openPanel,
    runningTask,
    runningView,
    waitingView,
    typeInto,
} from "../../shell/__tests__/harness";
import type { AgentTaskView, InteractionRequest } from "../../contracts/product";
import { createMemoryWorkbenchLocaleStore } from "../../i18n/index.js";
import type { WorkbenchChatDocument, WorkbenchDocumentService } from "../../shell/workbenchDocuments";

const stubWorkbenchService = (
    chat: WorkbenchChatDocument,
    hooks?: {
        onAppend?: (text: string) => void;
        onRegenerate?: (turnId: string) => void;
    },
): WorkbenchDocumentService => {
    const unsupported = (): Promise<never> => Promise.reject(new Error('unused in chat test'));
    return {
        snapshot: async () => ({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: chat.chatId,
            chats: [{
                chatId: chat.chatId,
                title: chat.title,
                updatedAt: 100,
                lastSeq: chat.blocks.length,
                activeBranchId: 'main',
                branchCount: 1,
                turnCount: chat.turns?.length ?? 1,
            }],
            activeTurns: [],
            runs: [],
        }),
        openChat: async () => chat,
        createChat: async () => chat,
        renameChat: async () => chat,
        archiveChat: async () => true,
        getChat: async () => chat,
        chatEvents: async () => ({
            chatId: chat.chatId,
            afterSeq: chat.blocks.length,
            lastSeq: chat.blocks.length,
            title: chat.title,
            updatedAt: 100,
            activeBranchId: 'main',
            status: 'unchanged',
            branchUpserts: [],
            turnUpserts: [],
            blockUpserts: [],
        }),
        appendUserMessage: async (_chatId, text) => {
            hooks?.onAppend?.(text);
            return {chat, turnId: 'turn-retry'};
        },
        amendChatTurn: async () => ({ok: false, reason: 'no_active_turn'}),
        regenerateAssistant: async (_chatId, turnId) => {
            hooks?.onRegenerate?.(turnId);
            return {chat, turnId: 'turn-regen'};
        },
        pauseChatTurn: async () => null,
        resumeChatTurn: async () => null,
        stopChatTurn: async () => null,
        buildPropose: unsupported,
        buildCommit: unsupported,
        buildDiscard: unsupported,
        openResource: unsupported,
        updateResourceDraft: unsupported,
        validateResource: unsupported,
        saveResource: unsupported,
        renameResource: unsupported,
        reloadResource: unsupported,
        closeResource: unsupported,
        revealEntity: unsupported,
        startRun: unsupported,
        startRunSource: unsupported,
        getRun: async () => null,
        runHistory: async () => ({items: [], hasMore: false}),
        runEvents: async () => [],
        pauseRun: unsupported,
        resumeRun: unsupported,
        stepIntoRun: unsupported,
        stepOverRun: unsupported,
        stepOutRun: unsupported,
        approveRun: unsupported,
        denyRun: unsupported,
        restartRun: unsupported,
        stopRun: unsupported,
    };
};

test('an empty Chat shows a minimal ready state, never a welcome page', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        assert.equal(fixture.body.dataset.rpaProductDocument, 'chat');
        assert.match(bodyText(fixture), /Ask or tell the agent/);
        assert.equal(fixture.body.querySelector('.rpa-card'), null, 'no hero cards');
    } finally {
        fixture.cleanup();
    }
});

test('Chat projects user and assistant messages as a Codex-style transcript', () => {
    const fixture = mount(runningView());
    try {
        openPanel(fixture);
        const transcript = fixture.shadow.querySelector('.rpa-chat-transcript') as HTMLElement;
        assert.ok(transcript, 'transcript rendered');
        assert.equal(transcript.getAttribute('role'), 'log');
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        const text = transcript.textContent ?? '';
        assert.match(text, /Fill the order form and submit the delivery address/);
        assert.match(text, /On it — filling the form\./);
    } finally {
        fixture.cleanup();
    }
});

test('raw tool rows, durations and phases never enter the Chat transcript', () => {
    const task: AgentTaskView = runningTask({
        timeline: [
            { kind: 'task_created', summary: 'Fill the order form', at: 1000 },
            { kind: 'phase_changed', phase: 'executing', at: 1500 },
            { kind: 'tool_started', callIndex: 1, toolName: 'browser.fill', classification: 'effect', at: 2000 },
            { kind: 'tool_finished', callIndex: 1, toolName: 'browser.fill', status: 'succeeded', durationMs: 812, at: 2500 },
            { kind: 'effect_applied', summary: 'Filled field "Delivery address"', status: 'ok', at: 3000 },
            { kind: 'world_conflict', summary: 'Expected order id differs from actual', at: 3500 },
        ],
    });
    const fixture = mount(runningView(task));
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Filled field "Delivery address"/, 'semantic browser action is rendered');
        assert.match(text, /Expected order id differs from actual/, 'world conflict is a system notice');
        for (const banned of ['browser.fill', '812', '{"a":1}', 'Executing', 'tool']) {
            assert.equal(text.includes(banned), false, `chat must not expose ${banned}`);
        }
        assert.equal(fixture.shadow.querySelector('.rpa-timeline'), null, 'the old tool timeline is gone');
    } finally {
        fixture.cleanup();
    }
});

test('control transitions replace fake Working progress with explicit states', () => {
    const pausing = mount({ ...runningView(), taskControl: 'pausing' });
    try {
        openPanel(pausing);
        assert.match(bodyText(pausing), /Pausing at the next safe point/);
        assert.equal(bodyText(pausing).includes('Working…'), false);
        const pausePending = pausing.shadow.querySelector('[data-rpa-product-action="pausing-task"]') as HTMLButtonElement;
        assert.equal(pausePending.disabled, true);
        assert.ok(pausing.shadow.querySelector('[data-rpa-product-action="stop"]'), 'Stop remains available while pausing');
    } finally {
        pausing.cleanup();
    }

    const resuming = mount({ ...runningView({ status: 'paused', resumable: true }), taskControl: 'resuming' });
    try {
        openPanel(resuming);
        assert.match(bodyText(resuming), /Resuming/);
        const resumePending = resuming.shadow.querySelector('[data-rpa-product-action="resuming-task"]') as HTMLButtonElement;
        assert.equal(resumePending.disabled, true);
    } finally {
        resuming.cleanup();
    }
});

test('two-step Stop: Stop arms, Confirm stop emits stopTask, Escape disarms', () => {
    const fixture = mount(runningView());
    try {
        openPanel(fixture);
        const stop = fixture.shadow.querySelector('[data-rpa-product-action="stop"]') as HTMLButtonElement;
        assert.ok(stop);
        stop.click();
        assert.equal(fixture.calls.some((call) => call.name === 'stopTask'), false, 'no stop before confirm');
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-action="confirm-stop"]'),
            'button re-labels to Confirm stop',
        );

        keydown(fixture, 'Escape');
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-action="stop"]'),
            'Escape disarms the two-step stop',
        );
        assert.equal(fixture.calls.some((call) => call.name === 'stopTask'), false);

        (fixture.shadow.querySelector('[data-rpa-product-action="stop"]') as HTMLButtonElement).click();
        (fixture.shadow.querySelector('[data-rpa-product-action="confirm-stop"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'stopTask'), true);
    } finally {
        fixture.cleanup();
    }
});

test('waiting_for_user without an interaction shows no fabricated card', () => {
    const task: AgentTaskView = runningTask({ status: 'waiting_for_user', interaction: undefined });
    const fixture = mount(runningView(task));
    try {
        openPanel(fixture);
        assert.match(bodyText(fixture), /Waiting for you/);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-card]'), null, 'no card while preparing');
    } finally {
        fixture.cleanup();
    }
});

test('ordinary content approval hides authoritative semantics and only opens trusted confirmation', () => {
    const interaction: InteractionRequest = {
        kind: 'approval',
        interactionToken: 'tok-1',
        effectName: 'Publish order to ERP',
        risk: 'This action cannot be undone. It was prepared from the current page state.',
        evidence: 'expected vendor + line items',
    };
    const fixture = mount(waitingView(interaction));
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Confirmation required/);
        for (const privateSemantic of [interaction.effectName, interaction.risk, interaction.evidence ?? '']) {
            assert.equal(text.includes(privateSemantic), false, `ordinary content must hide ${privateSemantic}`);
        }
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="approve"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="deny"]'), null);
        (fixture.shadow.querySelector('[data-rpa-product-action="open-interaction-confirmation"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'openInteractionConfirmation'), true);
    } finally {
        fixture.cleanup();
    }
});

test('trusted extension approval renders authoritative semantics and final approve/deny controls', () => {
    const interaction: InteractionRequest = {
        kind: 'approval',
        interactionToken: 'tok-1',
        effectName: 'Publish order to ERP',
        risk: 'This action cannot be undone. It was prepared from the current page state.',
        evidence: 'expected vendor + line items',
    };
    const fixture = mount(waitingView(interaction), {trustedInteractionSurface: true});
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Approval needed/);
        assert.match(text, /Publish order to ERP/);
        assert.match(text, /expected vendor \+ line items/);

        (fixture.shadow.querySelector('[data-rpa-product-action="approve"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'approve'), true);

        (fixture.shadow.querySelector('[data-rpa-product-action="deny"]') as HTMLButtonElement).click();
        typeInto(fixture, 'deny-reason', '   ');
        (fixture.shadow.querySelector('[data-rpa-product-action="submit-denial"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'deny'), false, 'empty reason must not emit deny');
        assert.match(bodyText(fixture), /Reason is required\./);

        typeInto(fixture, 'deny-reason', 'The vendor is wrong');
        typeInto(fixture, 'deny-alternative', 'Use the secondary vendor');
        (fixture.shadow.querySelector('[data-rpa-product-action="submit-denial"]') as HTMLButtonElement).click();
        const denyCall = fixture.calls.find((call) => call.name === 'deny');
        assert.ok(denyCall);
        assert.deepEqual(denyCall.args, ['The vendor is wrong', 'Use the secondary vendor']);
    } finally {
        fixture.cleanup();
    }
});

test('clarification validates against the schema before emitting an answer', () => {
    const interaction: InteractionRequest = {
        kind: 'clarification',
        interactionToken: 'tok-2',
        question: 'Which delivery date should we target?',
        schema: { field: 'deliveryDate', type: 'text', maxLength: 8 },
    };
    const fixture = mount(waitingView(interaction));
    try {
        openPanel(fixture);
        assert.match(bodyText(fixture), /Which delivery date should we target\?/);

        typeInto(fixture, 'clarification', '2026-09-30');
        (fixture.shadow.querySelector('[data-rpa-product-action="submit-answer"]') as HTMLButtonElement).click();
        assert.match(bodyText(fixture), /Must be at most 8 characters\./);
        assert.equal(fixture.calls.some((call) => call.name === 'answerClarification'), false);

        typeInto(fixture, 'clarification', 'Sep 30');
        (fixture.shadow.querySelector('[data-rpa-product-action="submit-answer"]') as HTMLButtonElement).click();
        const answerCall = fixture.calls.find((call) => call.name === 'answerClarification');
        assert.ok(answerCall);
        assert.deepEqual(answerCall.args, ['Sep 30']);
    } finally {
        fixture.cleanup();
    }
});

test('trusted extension recovery renders only authoritative backend options with final choose control', () => {
    const interaction: InteractionRequest = {
        kind: 'recovery_decision',
        interactionToken: 'tok-3',
        failureSummary: '"Confirm order" could not be verified.',
        evidence: 'expected order id differs from actual',
        options: [
            { id: 'retry-1', kind: 'retry', label: 'Retry', eligible: true },
            { id: 'rollback-1', kind: 'rollback', label: 'Rollback', eligible: false, block: 'irreversible effects' },
            { id: 'end-1', kind: 'terminate', label: 'End task as failed', eligible: true },
        ],
        recommendedOptionId: 'retry-1',
    };
    const fixture = mount(waitingView(interaction), {trustedInteractionSurface: true});
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Recovery decision/);
        assert.match(text, /"Confirm order" could not be verified\./);
        assert.match(text, /End task as failed/);
        assert.match(text, /Blocked: irreversible effects/);
        assert.equal(text.includes('recompute'), false);
        assert.equal(text.includes('abort'), false);

        const rollback = fixture.shadow.querySelector(
            'input[data-rpa-product-field="recovery-option"][value="rollback-1"]',
        ) as HTMLInputElement;
        assert.equal(rollback.disabled, true, 'non-eligible option is disabled');

        (fixture.shadow.querySelector('[data-rpa-product-action="choose-recovery"]') as HTMLButtonElement).click();
        const chooseCall = fixture.calls.find((call) => call.name === 'chooseRecovery');
        assert.ok(chooseCall);
        assert.deepEqual(chooseCall.args, ['retry-1']);
    } finally {
        fixture.cleanup();
    }
});

test('ordinary content recovery hides failure/evidence/options and only opens trusted confirmation', () => {
    const interaction: InteractionRequest = {
        kind: 'recovery_decision',
        interactionToken: 'tok-3',
        failureSummary: '"Confirm order" could not be verified.',
        evidence: 'expected order id differs from actual',
        options: [
            { id: 'retry-1', kind: 'retry', label: 'Retry payment', eligible: true },
            { id: 'end-1', kind: 'terminate', label: 'End task as failed', eligible: true },
        ],
        recommendedOptionId: 'retry-1',
    };
    const fixture = mount(waitingView(interaction));
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Recovery confirmation required/);
        for (const privateSemantic of [interaction.failureSummary, interaction.evidence ?? '', 'Retry payment', 'End task as failed']) {
            assert.equal(text.includes(privateSemantic), false, `ordinary content must hide ${privateSemantic}`);
        }
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="recovery-option"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="choose-recovery"]'), null);
        (fixture.shadow.querySelector('[data-rpa-product-action="open-interaction-confirmation"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'openInteractionConfirmation'), true);
    } finally {
        fixture.cleanup();
    }
});

test('takeover card renders only backend-approved guidance modes and Return Control when active', () => {
    const offered: InteractionRequest = {
        kind: 'takeover',
        interactionToken: 'tok-4',
        reason: 'The checkout flow requires 2FA that only a human can complete.',
        scope: 'workspace',
        guidanceModes: ['manual', 'teach'],
    };
    const fixture = mount(waitingView(offered));
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Manual control needed/);
        assert.match(text, /Take Over/);
        assert.match(text, /Teach by example/);
        assert.equal(text.includes('Annotate page'), false, 'annotate mode not offered by the backend');

        (fixture.shadow.querySelector('[data-rpa-product-action="guidance-manual"]') as HTMLButtonElement).click();
        const guidanceCall = fixture.calls.find((call) => call.name === 'beginHumanGuidance');
        assert.ok(guidanceCall);
        assert.deepEqual(guidanceCall.args, ['manual']);

        fixture.handle.setView(
            waitingView({ ...offered, activeMode: 'manual' }),
        );
        assert.match(bodyText(fixture), /You are in control/);
        (fixture.shadow.querySelector('[data-rpa-product-action="return-control"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'returnControl'), true);
    } finally {
        fixture.cleanup();
    }
});

test('a terminal task settles in place with an outcome notice, never a Result page', () => {
    const fixture = mount(runningView({
        status: 'completed',
        result: { outcome: 'completed', output: 'Done.', effectsCount: 3, reportAvailable: false, saveEligible: false },
    }));
    try {
        openPanel(fixture);
        assert.equal(fixture.body.dataset.rpaProductDocument, 'chat');
        assert.match(bodyText(fixture), /Task completed/);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="stop"]'), null, 'no controls after settle');
    } finally {
        fixture.cleanup();
    }
});

test('failed assistant messages render structured Markdown safely and never swallow block.error.message', async () => {
    const retriedPrompts: string[] = [];
    const failedChat: WorkbenchChatDocument = {
        chatId: 'chat-fail-md',
        title: 'GitHub Check',
        turns: [{turnId: 'turn-1', userMessageId: 'u-1', assistantMessageId: 'a-1'}],
        blocks: [
            {kind: 'user_message', blockId: 'u-1', text: 'Inspect GitHub repository PRs', createdAt: 1},
            {
                kind: 'assistant_message',
                blockId: 'a-1',
                text: [
                    '## Failure Report',
                    '',
                    '| Check | Result |',
                    '| --- | --- |',
                    '| **Auth** | `ok` |',
                    '| PR List | <script>evil()</script> |',
                    '',
                    '```json',
                    '{"step": 3}',
                    '```',
                ].join('\n'),
                status: 'failed',
                startedAt: 2,
                finishedAt: 3,
                error: {
                    code: 'ERR_MAX_RECOVERY_ATTEMPTS',
                    message: 'Execution stopped after reaching max-recovery-attempts (3).',
                },
            },
        ],
    };

    const fixture = mount(idleView(), {
        workbenchDocuments: stubWorkbenchService(failedChat, {
            onAppend: (prompt) => {retriedPrompts.push(prompt);},
        }),
        locale: createMemoryWorkbenchLocaleStore('en'),
    });
    try {
        await flush();
        openPanel(fixture);

        const failedBlock = fixture.shadow.querySelector('.rpa-chat-block--failed');
        assert.ok(failedBlock, 'failed assistant block rendered');

        const markdownBody = failedBlock.querySelector('.rpa-chat-text.rpa-chat-text--markdown');
        assert.ok(markdownBody, 'failed assistant block renders Markdown container');
        assert.equal(markdownBody.querySelector('h2.rpa-md-h')?.textContent, 'Failure Report');
        assert.ok(markdownBody.querySelector('table.rpa-md-table'), 'renders markdown table instead of raw pipes');
        assert.equal(markdownBody.querySelector('pre.rpa-md-pre > code')?.textContent, '{"step": 3}');
        assert.equal(markdownBody.querySelector('script'), null, 'failed markdown must remain XSS-safe');
        assert.equal(markdownBody.textContent.includes('| --- |'), false, 'no raw table separator');

        const reasonBanner = failedBlock.querySelector('.rpa-chat-failure-reason');
        assert.ok(reasonBanner, 'renders failure-reason footer when block.error.message is not already in text');
        assert.equal(reasonBanner.querySelector('.rpa-chat-failure-reason-label')?.textContent, 'Failure reason');
        assert.equal(
            reasonBanner.querySelector('.rpa-chat-failure-reason-text')?.textContent,
            'Execution stopped after reaching max-recovery-attempts (3).',
        );
        assert.equal(
            reasonBanner.querySelector('.rpa-chat-failure-reason-code')?.textContent,
            'ERR_MAX_RECOVERY_ATTEMPTS',
        );

        const retryBtn = failedBlock.querySelector<HTMLButtonElement>('[data-rpa-product-action="retry-chat-turn"]');
        assert.ok(retryBtn, 'non-model failed turn shows Retry button');
        assert.equal(
            failedBlock.querySelector('[data-rpa-product-action="open-model-settings-from-chat"]'),
            null,
            'non-model failure does not show Model Settings button',
        );
        retryBtn.click();
        await flush();
        assert.deepEqual(retriedPrompts, ['Inspect GitHub repository PRs']);
    } finally {
        fixture.cleanup();
    }
});

test('failed assistant failure-reason footer localizes in zh-CN and avoids duplicating an error already in text', async () => {
    const zhChat: WorkbenchChatDocument = {
        chatId: 'chat-fail-zh',
        title: '治理停止',
        blocks: [
            {kind: 'user_message', blockId: 'u-1', text: '提交表单', createdAt: 1},
            {
                kind: 'assistant_message',
                blockId: 'a-1',
                text: '正在尝试点击提交按钮…',
                status: 'failed',
                startedAt: 2,
                error: {
                    code: 'ERR_GOVERNANCE_STOP',
                    message: 'Reached max-recovery-attempts',
                },
            },
            {
                kind: 'assistant_message',
                blockId: 'a-2',
                text: '## 失败摘要\n\nReached max-recovery-attempts',
                status: 'failed',
                startedAt: 3,
                error: {
                    code: 'ERR_GOVERNANCE_STOP',
                    message: 'Reached max-recovery-attempts',
                },
            },
        ],
    };

    const fixture = mount(idleView(), {
        workbenchDocuments: stubWorkbenchService(zhChat),
        locale: createMemoryWorkbenchLocaleStore('zh-CN'),
    });
    try {
        await flush();
        openPanel(fixture);

        const firstFailed = fixture.shadow.querySelector('[data-rpa-chat-block-id="a-1"]');
        assert.ok(firstFailed, 'first failed block rendered');
        const reason = firstFailed.querySelector('.rpa-chat-failure-reason');
        assert.ok(reason, 'first failed block displays failure-reason footer');
        assert.equal(reason.querySelector('.rpa-chat-failure-reason-label')?.textContent, '失败原因');
        assert.equal(reason.querySelector('.rpa-chat-failure-reason-text')?.textContent, 'Reached max-recovery-attempts');

        const secondFailed = fixture.shadow.querySelector('[data-rpa-chat-block-id="a-2"]');
        assert.ok(secondFailed, 'second failed block rendered');
        assert.equal(
            secondFailed.querySelector('.rpa-chat-failure-reason'),
            null,
            'does not duplicate failure-reason footer when block.text already contains error message',
        );
    } finally {
        fixture.cleanup();
    }
});

test('assistant messages strip leaked thinking tags from DOM and Copy payload while keeping fenced code intact', async () => {
    const copied: string[] = [];
    const chat: WorkbenchChatDocument = {
        chatId: 'chat-think',
        title: 'SauceDemo',
        blocks: [
            {kind: 'user_message', blockId: 'u-1', text: 'Sort products high to low', createdAt: 1},
            {
                kind: 'assistant_message',
                blockId: 'a-done',
                text: [
                    '<thinking>Now stage 2: select hilo in dropdown...</thinking>',
                    'Sorted by **Price (high to low)**.',
                    '',
                    '```xml',
                    '<thinking>example kept in code</thinking>',
                    '```',
                ].join('\n'),
                status: 'complete',
                startedAt: 2,
                finishedAt: 3,
            },
            {
                kind: 'assistant_message',
                blockId: 'a-stream',
                text: 'Checking cart.\n<think>inspecting badge count...',
                status: 'streaming',
                startedAt: 4,
            },
        ],
    };

    const fixture = mount(idleView(), {
        workbenchDocuments: stubWorkbenchService(chat),
        locale: createMemoryWorkbenchLocaleStore('en'),
    });
    try {
        Object.defineProperty(fixture.dom.window.navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: async (value: string): Promise<void> => {
                    copied.push(value);
                },
            },
        });
        await flush();
        openPanel(fixture);

        const doneBlock = fixture.shadow.querySelector('[data-rpa-chat-block-id="a-done"]');
        assert.ok(doneBlock, 'completed assistant block rendered');
        const doneText = doneBlock.querySelector('.rpa-chat-text--markdown');
        assert.ok(doneText, 'markdown body rendered');
        assert.equal(doneText.textContent.includes('Now stage 2'), false, 'leaked thinking stripped from prose');
        assert.equal(doneText.querySelector('strong')?.textContent, 'Price (high to low)');
        assert.equal(
            doneText.querySelector('pre.rpa-md-pre > code')?.textContent,
            '<thinking>example kept in code</thinking>',
            'fenced code block keeps literal thinking tag',
        );

        const copyBtn = doneBlock.querySelector<HTMLButtonElement>('[data-rpa-product-action="copy-assistant:a-done"]');
        assert.ok(copyBtn, 'copy action exists');
        copyBtn.click();
        await flush();
        assert.equal(copied.length, 1);
        assert.equal(copied[0].includes('Now stage 2'), false, 'Copy excludes leaked thinking tags');
        assert.match(copied[0], /Sorted by \*\*Price \(high to low\)\*\*\./u);
        assert.match(copied[0], /<thinking>example kept in code<\/thinking>/u);

        const streamBlock = fixture.shadow.querySelector('[data-rpa-chat-block-id="a-stream"]');
        assert.ok(streamBlock, 'streaming assistant block rendered');
        const streamText = streamBlock.querySelector('.rpa-chat-text--markdown');
        assert.ok(streamText);
        assert.match(streamText.textContent, /Checking cart\./u);
        assert.equal(
            streamText.textContent.includes('inspecting badge count'),
            false,
            'unclosed trailing think block hidden while streaming',
        );
    } finally {
        fixture.cleanup();
    }
});

test('failed assistant with empty text renders failure-reason banner or interrupted fallback and regenerates via turnId', async () => {
    const regeneratedTurns: string[] = [];
    const copied: string[] = [];
    const chat: WorkbenchChatDocument = {
        chatId: 'chat-fail-empty',
        title: 'Empty Failure',
        turns: [{turnId: 'turn-only', userMessageId: 'u-missing', assistantMessageId: 'a-err'}],
        blocks: [
            {
                kind: 'assistant_message',
                blockId: 'a-err',
                text: '<thinking>hidden only</thinking>',
                status: 'failed',
                startedAt: 1,
                error: {
                    code: 'ERR_TURN_TIMEOUT',
                    message: 'Turn timed out waiting for page.',
                },
            },
            {
                kind: 'assistant_message',
                blockId: 'a-interrupted',
                text: '',
                status: 'failed',
                startedAt: 2,
            },
        ],
    };

    const fixture = mount(idleView(), {
        workbenchDocuments: stubWorkbenchService(chat, {
            onRegenerate: (turnId) => {regeneratedTurns.push(turnId);},
        }),
        locale: createMemoryWorkbenchLocaleStore('en'),
    });
    try {
        Object.defineProperty(fixture.dom.window.navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: async (value: string): Promise<void> => {
                    copied.push(value);
                },
            },
        });
        await flush();
        openPanel(fixture);

        const errBlock = fixture.shadow.querySelector('[data-rpa-chat-block-id="a-err"]');
        assert.ok(errBlock);
        assert.equal(errBlock.querySelector('.rpa-chat-text'), null, 'no empty markdown body when only thinking + error');
        const reason = errBlock.querySelector('.rpa-chat-failure-reason');
        assert.ok(reason, 'renders failure-reason banner directly');
        assert.equal(reason.querySelector('.rpa-chat-failure-reason-text')?.textContent, 'Turn timed out waiting for page.');
        assert.equal(reason.querySelector('.rpa-chat-failure-reason-code')?.textContent, 'ERR_TURN_TIMEOUT');

        const copyBtn = errBlock.querySelector<HTMLButtonElement>('[data-rpa-product-action="copy-assistant:a-err"]');
        assert.ok(copyBtn);
        copyBtn.click();
        await flush();
        assert.deepEqual(copied, ['Failure reason: Turn timed out waiting for page. (ERR_TURN_TIMEOUT)']);

        const retryBtn = errBlock.querySelector<HTMLButtonElement>('[data-rpa-product-action="retry-chat-turn"]');
        assert.ok(retryBtn, 'renders Retry when turnId is available even without failedPrompt');
        retryBtn.click();
        await flush();
        assert.deepEqual(regeneratedTurns, ['turn-only']);

        const interruptedBlock = fixture.shadow.querySelector('[data-rpa-chat-block-id="a-interrupted"]');
        assert.ok(interruptedBlock);
        assert.match(interruptedBlock.textContent, /This Agent turn was interrupted\./u);
        assert.equal(interruptedBlock.querySelector('.rpa-chat-failure-reason'), null);
        assert.equal(
            interruptedBlock.querySelector('[data-rpa-product-action="retry-chat-turn"]'),
            null,
            'no Retry button when neither failedPrompt nor turnId is available',
        );
    } finally {
        fixture.cleanup();
    }
});
