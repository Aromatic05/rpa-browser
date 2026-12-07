import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bodyText,
    clickAction,
    clickTab,
    flush,
    idleView,
    libraryView,
    mount,
    openPanel,
    runningTask,
    runningView,
    tabLabels,
    typeInto,
    waitingView,
} from "../../shell/__tests__/harness";
import { createMemoryWorkbenchLocaleStore, setLocale } from "../../i18n/index.js";
import type { WorkspaceProductView } from "../../contracts/product";

/** Start an automation run from the workbench, then deliver the running projection. */
const startRun = (fixture: ReturnType<typeof mount>): void => {
    clickAction(fixture, 'open-palette');
    const automation = fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement;
    assert.ok(automation, 'automation listed in the palette');
    automation.click();
    assert.equal(fixture.body.dataset.rpaProductDocument, 'resource', 'automation opens as a resource document');
    clickAction(fixture, 'run-automation');
    assert.deepEqual(fixture.calls.at(-1), { name: 'runAutomation', args: ['Submit weekly report'] });
    fixture.handle.setView(runningView());
};

test('starting an automation run from the workbench opens a Run tab bound to the live instance', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        startRun(fixture);
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Automation: Submit weekly report', 'Submit weekly report']);
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run', 'the new Run tab activates');
        const dot = fixture.shadow.querySelector('[data-rpa-product-tab="run:task-1"] .rpa-tab-run-dot');
        assert.ok(dot, 'the running instance carries a low-noise status dot');
    } finally {
        fixture.cleanup();
    }
});

test('the Run document is a structured status view, not a chat transcript', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        startRun(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Order form fill/, 'run title renders');
        assert.match(text, /Running/);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="pause-task"]'), 'Pause control');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="stop"]'), 'Stop control');
        assert.equal(fixture.shadow.querySelector('.rpa-chat-transcript'), null, 'no chat blocks inside a Run document');

        fixture.handle.setView(runningView({ phase: 'executing' }));
        assert.match(bodyText(fixture), /Current stage: Executing/, 'the real backend phase is the only progress signal');

        const pause = fixture.shadow.querySelector('[data-rpa-product-action="pause-task"]') as HTMLButtonElement;
        pause.click();
        assert.deepEqual(fixture.calls.at(-1), { name: 'pauseTask', args: [] });
    } finally {
        fixture.cleanup();
    }
});

test('a content Run tab anchors HITL without exposing final approval semantics or controls', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        startRun(fixture);
        fixture.handle.setView(waitingView({
            kind: 'approval',
            interactionToken: 'tok-9',
            effectName: 'Submit order #A19382',
            risk: 'This action cannot be undone.',
        }));
        const text = bodyText(fixture);
        assert.match(text, /Confirmation required/);
        assert.equal(text.includes('Submit order #A19382'), false);
        assert.equal(text.includes('This action cannot be undone.'), false);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="approve"]'), null);
        (fixture.shadow.querySelector('[data-rpa-product-action="open-interaction-confirmation"]') as HTMLButtonElement).click();
        assert.deepEqual(fixture.calls.at(-1), { name: 'openInteractionConfirmation', args: [] });
    } finally {
        fixture.cleanup();
    }
});

test('a completed run settles in place with outputs and offers Save Automation when eligible', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        startRun(fixture);
        fixture.handle.setView(runningView({
            status: 'completed',
            result: {
                outcome: 'completed',
                output: 'Sent weekly report.',
                effectsCount: 4,
                reportAvailable: true,
                saveEligible: true,
            },
        }));
        const text = bodyText(fixture);
        assert.match(text, /Completed/);
        assert.match(text, /Sent weekly report\./);
        assert.match(text, /effects4/);
        assert.match(text, /reportavailable/);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="stop"]'), null, 'terminal runs have no controls');

        clickAction(fixture, 'save-automation');
        typeInto(fixture, 'automation-name', 'weekly-report');
        (fixture.shadow.querySelector('[data-rpa-product-action="confirm-save-automation"]') as HTMLButtonElement).click();
        assert.deepEqual(fixture.calls.at(-1), { name: 'saveAutomation', args: ['weekly-report'] });
    } finally {
        fixture.cleanup();
    }
});

test('a failed run reports truthfully and points to Developer mode, and can Retry as a new run', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        startRun(fixture);
        fixture.handle.setView({ ...runningView({
            status: 'failed',
            error: { code: 'ERR_AGENT_MODEL_REQUEST_FAILED', message: 'model request failed' },
        }), activity: {revision: 2, kind: 'idle', humanControl: 'none'} });
        const text = bodyText(fixture);
        assert.match(text, /Failed/);
        assert.match(text, /model service could not complete/i);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="retry-task"]'));
        clickAction(fixture, 'retry-task');
        assert.deepEqual(fixture.calls.at(-1), { name: 'retryTask', args: ['task-1'] });
    } finally {
        fixture.cleanup();
    }
});

test('closing a Run tab closes only the view and never stops the runtime', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        startRun(fixture);
        const close = fixture.shadow.querySelector('[data-rpa-product-tab-close="run:task-1"]') as HTMLButtonElement;
        assert.ok(close, 'run tabs are closable');
        close.click();
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Automation: Submit weekly report']);
        assert.equal(fixture.calls.some((call) => call.name === 'stopTask'), false, 'close never stops the run');
    } finally {
        fixture.cleanup();
    }
});

test('a run started elsewhere never auto-opens a tab; agent turns stay in Chat', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        fixture.handle.setView(runningView());
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat'], 'no Run tab without an explicit run action');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'chat');
    } finally {
        fixture.cleanup();
    }
});

test('a history entry reopens as a read-only Run document and closing it clears the selection', () => {
    const historyView: WorkspaceProductView = {
        ...idleView(),
        history: [{ taskId: 'task-old', outcome: 'completed', title: 'Weekly invoice run', endedAt: 5000 }],
    };
    const fixture = mount(historyView, { now: () => 60_000 });
    try {
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        const entry = fixture.shadow.querySelector('[data-rpa-product-palette-item="run:task-old"]') as HTMLButtonElement;
        assert.ok(entry, 'recent runs are listed in the palette');
        entry.click();
        assert.deepEqual(fixture.calls.at(-1), { name: 'openHistoryTask', args: ['task-old'] });

        fixture.handle.setView({
            ...historyView,
            historyDetail: runningTask({
                taskId: 'task-old',
                status: 'completed',
                title: 'Weekly invoice run',
                result: { outcome: 'completed', effectsCount: 128, reportAvailable: true, saveEligible: false },
            }),
        });
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Weekly invoice run']);
        const text = bodyText(fixture);
        assert.match(text, /Completed/);
        assert.match(text, /effects128/);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="stop"]'), null, 'history runs are read-only');

        const close = fixture.shadow.querySelector('[data-rpa-product-tab-close="run:task-old"]') as HTMLButtonElement;
        close.click();
        assert.equal(fixture.calls.some((call) => call.name === 'closeHistoryTask'), true, 'closing a history tab releases the detail');
    } finally {
        fixture.cleanup();
    }
});

test('a live Run tab keeps updating while the user watches another document', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        startRun(fixture);
        clickTab(fixture, 'chat');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'chat');
        fixture.handle.setView(runningView({ status: 'paused' }));
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Automation: Submit weekly report', 'Submit weekly report'], 'run tab survives focus elsewhere');
        clickTab(fixture, 'run:task-1');
        assert.match(bodyText(fixture), /Paused/);
    } finally {
        fixture.cleanup();
    }
});

test('Run panel localizes status and stage labels in zh-CN and restores exact English in en', async () => {
    const localeStore = createMemoryWorkbenchLocaleStore('en');
    const fixture = mount(libraryView(), { locale: localeStore });
    try {
        await flush();
        openPanel(fixture);
        startRun(fixture);
        await localeStore.write('zh-CN');
        fixture.handle.setView(runningView({ status: 'running', phase: 'executing' }));
        assert.match(bodyText(fixture), /运行中/u);
        assert.match(bodyText(fixture), /当前阶段：执行中/u);

        fixture.handle.setView(runningView({
            status: 'completed',
            result: { outcome: 'completed', effectsCount: 1, reportAvailable: false, saveEligible: false },
        }));
        assert.match(bodyText(fixture), /已完成/u);
        assert.match(bodyText(fixture), /运行已成功完成。/u);

        fixture.handle.setView(runningView({ status: 'failed' }));
        assert.match(bodyText(fixture), /失败/u);

        await localeStore.write('en');
        assert.match(bodyText(fixture), /Failed/u);
    } finally {
        fixture.cleanup();
        setLocale('en');
    }
});
