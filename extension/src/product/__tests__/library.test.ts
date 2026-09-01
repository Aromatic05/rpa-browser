import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyText, libraryView, mount, openPanel } from './harness.js';

const openLibrary = (fixture: ReturnType<typeof mount>): void => {
    openPanel(fixture);
    (fixture.shadow.querySelector('[data-rpa-product-nav="library"]') as HTMLButtonElement).click();
};

test('Library never renders Step as an asset and shows dependency metadata only', () => {
    const fixture = mount(libraryView());
    try {
        openLibrary(fixture);
        const text = bodyText(fixture);
        assert.match(text, /Automations/);
        assert.match(text, /Procedures & Recovery/);
        assert.match(text, /Demonstrations/);
        assert.match(text, /Page Knowledge/);

        assert.match(text, /Submit weekly report/);
        assert.match(text, /Ensure login/);
        assert.match(text, /New vendor onboarding/);
        assert.match(text, /Orders page/);

        assert.match(text, /12 recorded actions/);
        assert.match(text, /form · 1 entity/);
        assert.match(text, /needs review/, 'real library health evidence is shown, never a fabricated ready');
        assert.equal(text.includes('/orders'), false, 'raw page-match patterns stay out of the ordinary Library surface');

        assert.equal(/\bstep\b/i.test(text), false, 'Step must never render as an asset in the Library');
        assert.equal(text.includes('dsl'), false);
        assert.equal(text.includes('yaml'), false);
    } finally {
        fixture.cleanup();
    }
});

test('an unavailable Library projection says so instead of faking completeness', () => {
    const fixture = mount(libraryView());
    try {
        openLibrary(fixture);
        const view = { ...libraryView(), libraryUnavailable: true };
        fixture.handle.setView(view);
        const text = bodyText(fixture);
        assert.match(text, /does not expose a Library projection/i);
    } finally {
        fixture.cleanup();
    }
});

test('Library exposes real Run, Replay, Details and Page Knowledge edit actions', () => {
    const fixture = mount(libraryView());
    try {
        openLibrary(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-action="run-automation"]') as HTMLButtonElement).click();
        assert.deepEqual(fixture.calls.find((call) => call.name === 'runAutomation')?.args, ['Submit weekly report']);

        (fixture.shadow.querySelector('[data-rpa-product-action="replay-demonstration"]') as HTMLButtonElement).click();
        assert.deepEqual(fixture.calls.find((call) => call.name === 'replayDemonstration')?.args, ['New vendor onboarding']);

        const details = fixture.shadow.querySelectorAll('[data-rpa-product-action="library-details"]');
        assert.ok(details.length >= 4, 'every asset class has an explicit details affordance');
        (details[1] as HTMLButtonElement).click();
        assert.match(bodyText(fixture), /dependency changed or needs review/i);

        (fixture.shadow.querySelector('[data-rpa-product-action="edit-page-knowledge"]') as HTMLButtonElement).click();
        const editCall = fixture.calls.find((call) => call.name === 'editPageKnowledge');
        assert.ok(editCall);
        assert.deepEqual(editCall.args, [{ profileName: 'orders' }]);
    } finally {
        fixture.cleanup();
    }
});

test('editing is disabled while another workspace activity owns the reservation', () => {
    const fixture = mount(libraryView('task'));
    try {
        openLibrary(fixture);
        const edit = fixture.shadow.querySelector('[data-rpa-product-action="edit-page-knowledge"]') as HTMLButtonElement;
        const run = fixture.shadow.querySelector('[data-rpa-product-action="run-automation"]') as HTMLButtonElement;
        const replay = fixture.shadow.querySelector('[data-rpa-product-action="replay-demonstration"]') as HTMLButtonElement;
        assert.equal(edit.disabled, true, 'Edit disabled under an active reservation');
        assert.equal(run.disabled, true, 'Run disabled under an active reservation');
        assert.equal(replay.disabled, true, 'Replay disabled under an active reservation');
        assert.match(bodyText(fixture), /The workspace is in use\./);
    } finally {
        fixture.cleanup();
    }
});