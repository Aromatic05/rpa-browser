import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bodyText,
    clickAction,
    clickTab,
    libraryView,
    mount,
    openPanel,
    runningTask,
    tabLabels,
    typeInto,
} from './harness.js';
import type { WorkspaceProductView } from '../model/contracts.js';

const openPalette = (fixture: ReturnType<typeof mount>): void => {
    clickAction(fixture, 'open-palette');
    assert.equal(fixture.body.dataset.rpaProductDocument, 'palette');
};

test('the palette replaces the Library page and opens every resource kind as a document tab', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        openPalette(fixture);
        for (const key of [
            'automation:Submit weekly report',
            'procedure:Ensure login',
            'recovery:Renew session',
            'demonstration:New vendor onboarding',
            'page_knowledge:orders',
        ]) {
            assert.ok(
                fixture.shadow.querySelector(`[data-rpa-product-palette-item="${key}"]`),
                `palette lists ${key}`,
            );
        }

        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        assert.deepEqual(tabLabels(fixture), ['Script', 'Chat', 'Procedure: Ensure login']);
        const header = fixture.shadow.querySelector('[data-rpa-product-block="resource-header"]');
        assert.match(header?.textContent ?? '', /Procedure/);
        assert.match(header?.textContent ?? '', /Ensure login/);
        assert.match(header?.textContent ?? '', /Needs review/);
    } finally {
        fixture.cleanup();
    }
});

test('the palette filter narrows by title and Teach/Annotate stay reachable as authoring operations', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        openPalette(fixture);
        typeInto(fixture, 'palette-filter', 'renew');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-palette-item="recovery:Renew session"]'));
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]'),
            null,
            'non-matching resources are filtered out',
        );
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="teach"]'), 'Teach is a palette authoring action');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="annotate"]'), 'Annotate is a palette authoring action');
    } finally {
        fixture.cleanup();
    }
});

test('an unavailable resource projection says so instead of faking completeness', () => {
    const fixture = mount({ ...libraryView(), libraryUnavailable: true });
    try {
        openPanel(fixture);
        openPalette(fixture);
        assert.match(bodyText(fixture), /does not expose a Library projection/);
    } finally {
        fixture.cleanup();
    }
});

test('resource documents expose real actions: Replay, Annotate/Edit and Teach again', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="demonstration:New vendor onboarding"]') as HTMLButtonElement).click();
        const fields = fixture.shadow.querySelector('.rpa-resource-fields');
        assert.match(fields?.textContent ?? '', /Steps/);
        assert.match(fields?.textContent ?? '', /12/);
        clickAction(fixture, 'replay-demonstration');
        assert.deepEqual(fixture.calls.at(-1), { name: 'replayDemonstration', args: ['New vendor onboarding'] });

        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="page_knowledge:orders"]') as HTMLButtonElement).click();
        assert.deepEqual(tabLabels(fixture).at(-1), 'Page: orders');
        clickAction(fixture, 'edit-page-knowledge');
        assert.deepEqual(fixture.calls.at(-1), { name: 'editPageKnowledge', args: [{ profileName: 'orders' }] });

        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="recovery:Renew session"]') as HTMLButtonElement).click();
        clickAction(fixture, 'teach');
        assert.deepEqual(fixture.calls.at(-1), { name: 'openTeach', args: [] });
    } finally {
        fixture.cleanup();
    }
});

test('resource actions pause while another activity owns the workspace', () => {
    const busy: WorkspaceProductView = {
        ...libraryView('task'),
        activeTask: runningTask(),
    };
    const fixture = mount(busy);
    try {
        openPanel(fixture);
        openPalette(fixture);
        assert.match(bodyText(fixture), /workspace is in use/i);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement).click();
        const run = fixture.shadow.querySelector('[data-rpa-product-action="run-automation"]') as HTMLButtonElement;
        assert.equal(run.disabled, true, 'Run is disabled while busy');
    } finally {
        fixture.cleanup();
    }
});

test('a resource document for a vanished asset says so truthfully', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        assert.match(bodyText(fixture), /Ensure login/);
        fixture.handle.setView({ ...libraryView(), librarySummary: { automations: [], procedures: [], recoveries: [], demonstrations: [], pageKnowledge: [] } });
        clickTab(fixture, 'resource:procedure:Ensure login');
        assert.match(bodyText(fixture), /not in the current workspace projection/);
    } finally {
        fixture.cleanup();
    }
});
