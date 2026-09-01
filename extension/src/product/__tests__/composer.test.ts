import test from 'node:test';
import assert from 'node:assert/strict';
import {
    clickTab,
    composerInput,
    idleView,
    mount,
    openPanel,
    runningView,
    typeIntoComposer,
} from './harness.js';

const sendButton = (fixture: ReturnType<typeof mount>): HTMLButtonElement => {
    const node = fixture.shadow.querySelector('[data-rpa-product-action="send"]');
    if (!node) {
        throw new Error('send button not found');
    }
    return node as HTMLButtonElement;
};

test('the shared composer emits only a typed startTask intent with the trimmed prompt', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        typeIntoComposer(fixture, '  Fill the order form  ');
        sendButton(fixture).click();
        assert.deepEqual(fixture.calls, [{ name: 'startTask', args: ['Fill the order form'] }]);
        assert.equal(
            fixture.body.dataset.rpaProductDocument,
            'chat',
            'sending an instruction reveals the Chat document',
        );
    } finally {
        fixture.cleanup();
    }
});

test('Enter sends from the composer; Shift+Enter inserts a newline', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        typeIntoComposer(fixture, 'Summarize this page');
        composerInput(fixture).dispatchEvent(
            new fixture.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        );
        assert.deepEqual(fixture.calls.map((call) => call.name), ['startTask']);

        typeIntoComposer(fixture, 'still drafting');
        composerInput(fixture).dispatchEvent(
            new fixture.dom.window.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }),
        );
        assert.equal(fixture.calls.filter((call) => call.name === 'startTask').length, 1, 'Shift+Enter does not send');
    } finally {
        fixture.cleanup();
    }
});

test('Agent and Build are composer interaction modes, never top-level pages', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const mode = fixture.shadow.querySelector('[data-rpa-product-field="composer-mode"]') as HTMLSelectElement;
        assert.ok(mode, 'the mode selector lives in the composer');
        assert.deepEqual(
            Array.from(mode.options).map((option) => option.value),
            ['agent', 'build'],
        );
        mode.value = 'build';
        mode.dispatchEvent(new fixture.dom.window.Event('change', { bubbles: true }));
        const root = fixture.shadow.querySelector('[data-rpa-product-composer-root]') as HTMLElement;
        assert.equal(root.dataset.rpaProductComposerRoot, 'build');
        // Mode switching never changes the document tabs.
        assert.equal(fixture.body.dataset.rpaProductDocument, 'chat');
    } finally {
        fixture.cleanup();
    }
});

test('the composer stays visible and editable on the Script document', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-composer]'), 'composer is shared across documents');
        typeIntoComposer(fixture, 'Change this to iterate all pages');
        assert.equal(sendButton(fixture).disabled, false);
    } finally {
        fixture.cleanup();
    }
});

test('an unconfigured model is a first-run setup state, not a fake outage', () => {
    const fixture = mount({ ...idleView(), modelConfigured: false });
    try {
        openPanel(fixture);
        typeIntoComposer(fixture, 'Do the thing');
        assert.equal(sendButton(fixture).disabled, true, 'send waits for the model setup');
        const settings = fixture.shadow.querySelector('[data-rpa-product-action="model-settings"]');
        assert.ok(settings, 'the model settings path is offered');
        (settings as HTMLButtonElement).click();
        assert.deepEqual(fixture.calls.at(-1), { name: 'openModelSettings', args: [] });
    } finally {
        fixture.cleanup();
    }
});

test('the mutation guard disables Send while an activity owns the workspace, but the composer stays visible', () => {
    const fixture = mount(runningView());
    try {
        openPanel(fixture);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-composer]'), 'composer remains visible');
        typeIntoComposer(fixture, 'Also do this');
        assert.equal(sendButton(fixture).disabled, true, 'no unordered injection into the active transaction');
        assert.match(
            fixture.shadow.querySelector('.rpa-composer-host')?.textContent ?? '',
            /busy/i,
            'the guard explains itself',
        );
    } finally {
        fixture.cleanup();
    }
});

test('the composer is disabled while disconnected', () => {
    const fixture = mount({ ...idleView(), connection: 'disconnected' });
    try {
        openPanel(fixture);
        typeIntoComposer(fixture, 'Try anyway');
        assert.equal(sendButton(fixture).disabled, true);
    } finally {
        fixture.cleanup();
    }
});

test('no provider/model/session/execution-mode terms appear in the default product UI', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        const text = fixture.panel.textContent ?? '';
        for (const banned of ['provider', 'session', 'executionMode', 'token']) {
            assert.equal(text.toLowerCase().includes(banned.toLowerCase()), false, `default UI must not mention ${banned}`);
        }
    } finally {
        fixture.cleanup();
    }
});
