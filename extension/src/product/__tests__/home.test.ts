import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyText, idleView, mount, openPanel, runningView, type MountResult } from './harness.js';

const typeComposer = (fixture: MountResult, value: string): void => {
    const textarea = fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement;
    textarea.value = value;
    textarea.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
};

test('Home composer emits only a typed startTask intent with the trimmed prompt', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const start = fixture.shadow.querySelector('[data-rpa-product-action="start"]') as HTMLButtonElement;
        assert.equal(start.disabled, true, 'Start disabled while the prompt is empty');
        assert.match(bodyText(fixture), /Describe the task first\./);

        typeComposer(fixture, '  Fill the order form  ');
        assert.equal(start.disabled, false);
        start.click();

        const startCall = fixture.calls.find((call) => call.name === 'startTask');
        assert.ok(startCall, 'startTask intent emitted');
        assert.deepEqual(startCall.args, ['Fill the order form']);
    } finally {
        fixture.cleanup();
    }
});

test('Enter in the composer starts the task', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const textarea = fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement;
        typeComposer(fixture, 'Summarize this page');
        textarea.dispatchEvent(
            new fixture.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        );
        assert.equal(fixture.calls.some((call) => call.name === 'startTask'), true);
    } finally {
        fixture.cleanup();
    }
});

test('an unconfigured model is a first-run setup state, not a fake service outage', () => {
    const fixture = mount({...idleView(), modelConfigured: false});
    try {
        openPanel(fixture);
        const textarea = fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement;
        const start = fixture.shadow.querySelector('[data-rpa-product-action="start"]') as HTMLButtonElement;
        const settings = fixture.shadow.querySelector('[data-rpa-product-action="model-settings"]') as HTMLButtonElement;
        assert.equal(textarea.disabled, false, 'prompt remains writable before setup');
        typeComposer(fixture, 'Summarize this page');
        assert.equal(textarea.value, 'Summarize this page');
        assert.equal(start.disabled, true);
        assert.match(bodyText(fixture), /Connect a model once/);
        assert.ok(settings, 'model setup is reachable from the composer');
        assert.equal(
            fixture.shadow.querySelectorAll('[data-rpa-product-action="model-settings"]').length,
            1,
            'first-run Home exposes one model-settings action, not duplicate header/body controls',
        );
        settings.click();
        assert.equal(fixture.calls.some((call) => call.name === 'openModelSettings'), true);
        assert.equal(bodyText(fixture).includes('Agent service is not reachable'), false);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="teach"]'));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="annotate"]'));
    } finally {
        fixture.cleanup();
    }
});

test('Teach and Annotate are first-class entry cards from Home', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        assert.match(bodyText(fixture), /Teach a workflow/);
        assert.match(bodyText(fixture), /Annotate this page/);

        const teach = fixture.shadow.querySelector('[data-rpa-product-action="teach"]') as HTMLButtonElement;
        teach.click();
        assert.equal(fixture.calls.some((call) => call.name === 'openTeach'), true);
        assert.equal(fixture.body.dataset.rpaProductSurface, 'teach', 'Teach setup is a product surface');
        assert.match(bodyText(fixture), /Reusable business procedure/);
        assert.match(bodyText(fixture), /Basic demonstration/);
    } finally {
        fixture.cleanup();
    }
});

test('no provider/model/session/execution-mode terms appear in the default product UI', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const text = bodyText(fixture).toLowerCase();
        for (const term of ['provider', 'executionmode', 'sessionid', 'runid', 'continuationid', 'recompute', 'abort', 'revision']) {
            assert.equal(text.includes(term), false, `internal term must not render: ${term}`);
        }
        fixture.handle.setView(runningView());
        const runningText = bodyText(fixture).toLowerCase();
        for (const term of ['provider', 'executionmode', 'sessionid', 'runid', 'continuationid']) {
            assert.equal(runningText.includes(term), false, `internal term must not render while running: ${term}`);
        }
    } finally {
        fixture.cleanup();
    }
});

test('active workspace activity disables conflicting authoring and shows the guard', () => {
    const fixture = mount(runningView());
    try {
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-nav="home"]') as HTMLButtonElement).click();
        const guard = fixture.shadow.querySelector('[data-rpa-product-guard]');
        assert.ok(guard, 'activity guard is shown');
        assert.match(bodyText(fixture), /This workspace is already in use\./);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-composer]'), null, 'no composer while busy');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="start"]'), null, 'no Start while busy');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="teach"]'), null, 'no Teach while busy');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="annotate"]'), null, 'no Annotate while busy');

        const openCurrent = fixture.shadow.querySelector('[data-rpa-product-action="open-current"]') as HTMLButtonElement;
        openCurrent.click();
        assert.equal(fixture.calls.some((call) => call.name === 'openCurrentActivity'), true);
    } finally {
        fixture.cleanup();
    }
});

test('Teach setup distinguishes Structured Teach from Basic Demonstration', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-action="teach"]') as HTMLButtonElement).click();
        const text = bodyText(fixture);
        assert.match(text, /Reusable business procedure/);
        assert.match(text, /Basic demonstration/);
        assert.match(text, /Structured teaching saves a reusable Procedure or Recovery/);

        const recovery = fixture.shadow.querySelector('input[data-rpa-product-field="teach-kind"][value="recovery"]') as HTMLInputElement;
        recovery.checked = true;
        recovery.dispatchEvent(new fixture.dom.window.Event('change', { bubbles: true }));
        assert.match(bodyText(fixture), /Structured teaching saves a reusable Procedure or Recovery/);

        const demonstration = fixture.shadow.querySelector('input[data-rpa-product-field="teach-kind"][value="demonstration"]') as HTMLInputElement;
        demonstration.checked = true;
        demonstration.dispatchEvent(new fixture.dom.window.Event('change', { bubbles: true }));
        assert.match(bodyText(fixture), /Basic demonstration is the secondary path/);
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-field="business-area"]'),
            null,
            'no business area for a basic demonstration',
        );

        (fixture.shadow.querySelector('[data-rpa-product-action="start-teach"]') as HTMLButtonElement).click();
        const startTeach = fixture.calls.find((call) => call.name === 'startTeach');
        assert.ok(startTeach);
        assert.deepEqual(startTeach.args, ['demonstration', undefined]);
    } finally {
        fixture.cleanup();
    }
});

test('an active Teach activity takes over the surface instead of coexisting with setup controls', () => {
    const fixture = mount({
        ...idleView(),
        reservation: 'teach',
        authoring: {
            teach: {
                teachKind: 'procedure',
                phase: 'recording',
                stepCount: 3,
                businessAreas: [],
                unsavedAsset: true,
            },
        },
    });
    try {
        openPanel(fixture);
        assert.equal(fixture.body.dataset.rpaProductSurface, 'teach');
        assert.match(bodyText(fixture), /Teaching · 3 actions/);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="stop-teach"]'));
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="start-teach"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="teach-kind"]'), null);
        assert.equal(bodyText(fixture).includes('What are you teaching?'), false);
    } finally {
        fixture.cleanup();
    }
});

test('Teach review takes over the surface and exposes only review/save/discard actions', () => {
    const fixture = mount({
        ...idleView(),
        reservation: 'teach',
        authoring: {
            teach: {
                teachKind: 'procedure',
                phase: 'review',
                stepCount: 2,
                businessAreas: [],
                unsavedAsset: true,
                review: {
                    summary: '2 actions recorded',
                    stepSummaries: ['Open orders', 'Submit form'],
                    canSave: true,
                },
            },
        },
    });
    try {
        openPanel(fixture);
        assert.match(bodyText(fixture), /Ready to save/);
        assert.match(bodyText(fixture), /Open orders/);
        assert.match(bodyText(fixture), /Submit form/);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="save-teach"]'));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="discard-teach"]'));
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="start-teach"]'), null);
    } finally {
        fixture.cleanup();
    }
});

test('active Annotate takes over the surface and makes unsaved state and discard semantics explicit', () => {
    const fixture = mount({
        ...idleView(),
        reservation: 'annotate',
        authoring: {
            annotate: {
                active: true,
                canvasOpen: true,
                stage: 'edit',
                dirty: true,
            },
        },
    });
    try {
        openPanel(fixture);
        assert.equal(fixture.body.dataset.rpaProductSurface, 'annotate');
        assert.match(bodyText(fixture), /Annotating on the page/);
        assert.match(bodyText(fixture), /Unsaved changes/);
        assert.match(bodyText(fixture), /Closing now discards changes/);
        const close = fixture.shadow.querySelector('[data-rpa-product-action="close-annotator"]') as HTMLButtonElement;
        assert.match(close.textContent, /Discard & Close/);
        close.click();
        assert.equal(fixture.calls.some((call) => call.name === 'closeAnnotate'), true);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="open-annotator"]'), null,
            'an already-open canvas does not show a redundant Open button');
    } finally {
        fixture.cleanup();
    }
});

test('active Annotate with a closed canvas offers Reopen without restoring the idle launcher copy', () => {
    const fixture = mount({
        ...idleView(),
        reservation: 'annotate',
        authoring: {
            annotate: {
                active: true,
                canvasOpen: false,
                dirty: false,
            },
        },
    });
    try {
        openPanel(fixture);
        assert.match(bodyText(fixture), /Annotation is active, but the canvas is closed/);
        const reopen = fixture.shadow.querySelector('[data-rpa-product-action="open-annotator"]') as HTMLButtonElement;
        assert.match(reopen.textContent, /Reopen Annotator/);
        assert.equal(bodyText(fixture).includes('Open the annotator canvas to label'), false);
    } finally {
        fixture.cleanup();
    }
});