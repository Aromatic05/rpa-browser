import test from 'node:test';
import assert from 'node:assert/strict';
import {
    clickAction,
    clickTab,
    flush,
    idleView,
    libraryView,
    mount,
    openPanel,
    tabLabels,
    typeInto,
} from './harness.js';
import type { ProgramDocumentService, ProgramDocumentState } from '../model/programDocument.js';

const memoryProgramService = (overrides: Partial<ProgramDocumentService> = {}): ProgramDocumentService & {
    saved: Array<{ name?: string; source: string }>;
} => {
    const saved: Array<{ name?: string; source: string }> = [];
    return {
        available: true,
        saved,
        openProgram: (name) => Promise.resolve<ProgramDocumentState>({
            automationName: name,
            source: `prepare\nreport\n`,
            savedSource: `prepare\nreport\n`,
            revision: 'rev-1',
            compileState: 'valid',
            diagnostics: [],
        }),
        createDraft: () => ({ source: '', savedSource: '', compileState: 'idle', diagnostics: [] }),
        validateProgram: (source) => Promise.resolve(
            source.includes('error')
                ? [{ severity: 'error' as const, message: 'Unexpected token', line: 2, column: 4 }]
                : [],
        ),
        saveProgram: (document, name) => {
            saved.push({ name, source: document.source });
            return Promise.resolve<ProgramDocumentState>({
                ...document,
                automationName: name ?? document.automationName,
                savedSource: document.source,
                compileState: 'valid',
                diagnostics: [],
            });
        },
        ...overrides,
    };
};

test('without a program document service the Script tab shows a minimal empty state, never a welcome page', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        const text = fixture.body.textContent ?? '';
        assert.match(text, /No automation open\./);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="open-automation"]'), 'automations can be opened from the empty state');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="new-draft"]'), null, 'no fake draft without a service');
    } finally {
        fixture.cleanup();
    }
});

test('without a program document service, opening an automation falls back to its resource document', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        clickAction(fixture, 'open-automation');
        assert.deepEqual(tabLabels(fixture), ['Script', 'Chat', 'Automation: Submit weekly report']);
        assert.equal(fixture.body.dataset.rpaProductDocument, 'resource');
    } finally {
        fixture.cleanup();
    }
});

test('with a program document service the Script tab is a real editor host', async () => {
    const service = memoryProgramService();
    const fixture = mount(libraryView(), { programDocuments: service });
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        clickAction(fixture, 'open-automation');
        await flush();

        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.ok(editor, 'the source editor renders');
        assert.equal(editor.value, 'prepare\nreport\n');
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        assert.match(fixture.body.textContent ?? '', /Submit weekly report/);
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        assert.match(fixture.body.textContent ?? '', /Saved/);

        // Editing marks the buffer dirty and the tab shows the unsaved marker.
        editor.value = 'prepare\nfor page in pages\nreport\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'),
            'dirty marker on the Script tab',
        );

        // Validate surfaces real diagnostics at source positions.
        editor.value = 'prepare\nerror here\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
        clickAction(fixture, 'validate-script');
        await flush();
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        assert.match(fixture.body.textContent ?? '', /2:4 · Unexpected token/);

        // Save goes through the service and clears the dirty state.
        clickAction(fixture, 'save-script');
        await flush();
        assert.equal(service.saved.length, 1);
        assert.equal(service.saved[0]?.source, 'prepare\nerror here\n');
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'),
            null,
            'saved buffer is clean',
        );
    } finally {
        fixture.cleanup();
    }
});

test('a new draft requires an explicit name and save', async () => {
    const service = memoryProgramService();
    const fixture = mount(idleView(), { programDocuments: service });
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        clickAction(fixture, 'new-draft');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.ok(editor);
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        assert.match(fixture.body.textContent ?? '', /Untitled draft/);

        editor.value = 'prepare\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));

        const save = fixture.shadow.querySelector('[data-rpa-product-action="save-script"]') as HTMLButtonElement;
        assert.equal(save.disabled, true, 'a draft without a name cannot be saved');

        typeInto(fixture, 'draft-name', 'monthly invoices');
        assert.equal(save.disabled, true, 'names with spaces are rejected');
        typeInto(fixture, 'draft-name', 'monthly-invoices');
        clickAction(fixture, 'save-script');
        await flush();
        assert.deepEqual(service.saved[0], { name: 'monthly-invoices', source: 'prepare\n' });
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        assert.match(fixture.body.textContent ?? '', /monthly-invoices/);

        // Test Run becomes available for a clean, named automation.
        const testRun = fixture.shadow.querySelector('[data-rpa-product-action="test-run"]') as HTMLButtonElement;
        assert.ok(testRun);
        assert.equal(testRun.disabled, false);
        testRun.click();
        assert.deepEqual(fixture.calls.at(-1), { name: 'runAutomation', args: ['monthly-invoices'] });
    } finally {
        fixture.cleanup();
    }
});

test('a failing save reports the truth and keeps the buffer dirty', async () => {
    const service = memoryProgramService({
        saveProgram: () => Promise.reject(new Error('revision conflict')),
    });
    const fixture = mount(libraryView(), { programDocuments: service });
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        clickAction(fixture, 'open-automation');
        await flush();
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        editor.value = 'changed\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
        clickAction(fixture, 'save-script');
        await flush();
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'),
            'buffer stays dirty after a conflict',
        );
    } finally {
        fixture.cleanup();
    }
});
