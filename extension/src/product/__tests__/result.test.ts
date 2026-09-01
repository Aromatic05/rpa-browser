import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bodyText,
    idleView,
    libraryView,
    mount,
    openPanel,
    runningTask,
} from './harness.js';
import type { AgentTaskView, WorkspaceProductView } from '../model/contracts.js';

const terminalTask = (status: 'completed' | 'failed' | 'cancelled' | 'interrupted'): AgentTaskView =>
    runningTask({
        status,
        title: 'Place order',
        result: {
            outcome: status,
            output: status === 'completed' ? 'Order #A-102 placed with vendor.' : undefined,
            errorMessage: status === 'failed' ? 'The vendor API rejected the request.' : undefined,
            effectsCount: 3,
            reportAvailable: status === 'completed',
            saveEligible: status === 'completed',
        },
    });

const terminalView = (task: AgentTaskView): WorkspaceProductView => ({
    workspace: 'ws-1',
    reservation: 'idle',
    connection: 'connected',
    activeTask: task,
    librarySummary: {
        automations: [],
        procedures: [],
        recoveries: [],
        demonstrations: [],
        pageKnowledge: [],
    },
    history: [],
});

test('completed result shows output, effect count and Save Automation only when eligible', () => {
    const fixture = mount(terminalView(terminalTask('completed')));
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Task completed/);
        assert.match(text, /Order #A-102 placed with vendor\./);
        assert.match(text, /Effects applied: 3/);

        (fixture.shadow.querySelector('[data-rpa-product-action="save-automation"]') as HTMLButtonElement).click();
        const name = fixture.shadow.querySelector('[data-rpa-product-field="automation-name"]') as HTMLInputElement;
        assert.ok(name, 'saving opens an explicit naming step instead of firing a no-op');
        const saveButton = fixture.shadow.querySelector('[data-rpa-product-action="confirm-save-automation"]') as HTMLButtonElement;
        name.value = '   ';
        name.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(saveButton.disabled, true, 'an empty automation name is invalid before submission');
        assert.match(bodyText(fixture), /spaces are not allowed\./);
        name.value = 'Place order automation';
        name.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(saveButton.disabled, true, 'a name rejected by the artifact boundary never reaches the backend');
        name.value = 'place-order-automation';
        name.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(saveButton.disabled, false, 'typing a name enables Save without a silent no-op');
        saveButton.click();
        const saveCall = fixture.calls.find((call) => call.name === 'saveAutomation');
        assert.deepEqual(saveCall?.args, ['place-order-automation']);

        (fixture.shadow.querySelector('[data-rpa-product-action="new-task"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'newTask'), true);
    } finally {
        fixture.cleanup();
    }
});

test('completed task without backend eligibility hides Save Automation', () => {
    const task = terminalTask('completed');
    task.result = { ...task.result!, saveEligible: false };
    const fixture = mount(terminalView(task));
    try {
        openPanel(fixture);
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-action="save-automation"]'),
            null,
            'no Save Automation without eligibility',
        );
    } finally {
        fixture.cleanup();
    }
});

test('interrupted result states non-resumable and never offers Resume', () => {
    const fixture = mount(terminalView(terminalTask('interrupted')));
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Task interrupted/);
        assert.match(text, /not resumable/);
        assert.equal(text.includes('Resume'), false, 'no Resume for a non-resumable task');
    } finally {
        fixture.cleanup();
    }
});

test('failed result points to Developer mode instead of dumping the raw report', () => {
    const fixture = mount(terminalView(terminalTask('failed')));
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Task failed/);
        assert.match(text, /See Developer mode for the full report\./);
        assert.equal(text.includes('sessionId'), false);
        (fixture.shadow.querySelector('[data-rpa-product-action="retry-task"]') as HTMLButtonElement).click();
        const retry = fixture.calls.find((call) => call.name === 'retryTask');
        assert.deepEqual(retry?.args, ['task-1']);
    } finally {
        fixture.cleanup();
    }
});

test('model request failures are identified as model-service problems in the ordinary result UI', () => {
    const task = terminalTask('failed');
    task.error = {
        code: 'ERR_AGENT_MODEL_REQUEST_FAILED',
        message: 'connect ECONNREFUSED 127.0.0.1:43179',
    };
    const fixture = mount(terminalView(task));
    try {
        openPanel(fixture);
        const text = bodyText(fixture);
        assert.match(text, /model service could not complete this request/i);
        assert.match(text, /Model settings/);
        const settings = fixture.body.querySelector('[data-rpa-product-action="model-settings"]') as HTMLButtonElement;
        assert.ok(settings, 'model failures expose a direct recovery action');
        settings.click();
        assert.equal(fixture.calls.some((call) => call.name === 'openModelSettings'), true);
        assert.equal(text.includes('ECONNREFUSED'), false, 'transport internals stay out of the ordinary product surface');
    } finally {
        fixture.cleanup();
    }
});

test('History exposes explicit Open actions and reports the pinned task state truthfully', () => {
    const view: WorkspaceProductView = {
        ...libraryView('task'),
        activeTask: runningTask({ status: 'waiting_for_user' }),
        history: [
            { taskId: 'task-old-2', outcome: 'failed', title: 'Book meeting', endedAt: 86_400_000 },
            { taskId: 'task-old-1', outcome: 'completed', title: 'Place order', endedAt: 7_200_000 },
        ],
    };
    const fixture = mount(view);
    try {
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-nav="history"]') as HTMLButtonElement).click();
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-history-pinned]'), 'active task is pinned');
        assert.match(bodyText(fixture), /Place order/);
        assert.match(bodyText(fixture), /Book meeting/);
        assert.match(bodyText(fixture), /Waiting for you/, 'pinned status is not hard-coded to Running');
        const open = fixture.shadow.querySelector('[data-rpa-product-action="open-history-task"]') as HTMLButtonElement;
        open.click();
        const openCall = fixture.calls.find((call) => call.name === 'openHistoryTask');
        assert.deepEqual(openCall?.args, ['task-old-2']);
    } finally {
        fixture.cleanup();
    }
});

test('historical Result shows bounded output/error evidence and can Retry as a new Task', () => {
    const detail = terminalTask('failed');
    const fixture = mount({
        ...libraryView(),
        history: [{taskId: detail.taskId, outcome: 'failed', title: detail.title, endedAt: 10_000}],
        historyDetail: detail,
    });
    try {
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-nav="history"]') as HTMLButtonElement).click();
        assert.match(bodyText(fixture), /Task failed/);
        assert.match(bodyText(fixture), /The vendor API rejected the request\./);
        assert.equal(bodyText(fixture).includes('sessionId'), false);
        (fixture.shadow.querySelector('[data-rpa-product-action="retry-task"]') as HTMLButtonElement).click();
        assert.deepEqual(fixture.calls.find((call) => call.name === 'retryTask')?.args, [detail.taskId]);
        (fixture.shadow.querySelector('[data-rpa-product-action="close-history-task"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'closeHistoryTask'), true);
    } finally {
        fixture.cleanup();
    }
});

test('a saved automation offers Open in Library and Run it as real follow-up actions', () => {
    const view = terminalView(terminalTask('completed'));
    const fixture = mount(view);
    try {
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-action="save-automation"]') as HTMLButtonElement).click();
        fixture.handle.setView({...view, automationSave: {status: 'saved', name: 'Place order automation'}});
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="open-saved-automation"]'));
        const run = fixture.shadow.querySelector('[data-rpa-product-action="run-saved-automation"]') as HTMLButtonElement;
        assert.ok(run);
        run.click();
        assert.deepEqual(fixture.calls.find((call) => call.name === 'runAutomation')?.args, ['Place order automation']);
        assert.equal(fixture.body.dataset.rpaProductSurface, 'library');
    } finally {
        fixture.cleanup();
    }
});

test('History empty state offers a New Task CTA', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-nav="history"]') as HTMLButtonElement).click();
        assert.match(bodyText(fixture), /No completed tasks yet\./);
        (fixture.shadow.querySelector('[data-rpa-product-action="new-task"]') as HTMLButtonElement).click();
        assert.equal(fixture.calls.some((call) => call.name === 'newTask'), true);
    } finally {
        fixture.cleanup();
    }
});