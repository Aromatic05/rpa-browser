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

const openAutomationFromQuickOpen = (fixture: ReturnType<typeof mount>): void => {
    clickAction(fixture, 'open-palette');
    const item = fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement;
    assert.ok(item, 'Quick Open lists the automation');
    item.click();
};

const pressSave = (fixture: ReturnType<typeof mount>, editor: HTMLTextAreaElement): void => {
    editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
        key: 's',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
    }));
};

test('without a program document service Script is still an editor plane, never a chooser or welcome page', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.ok(editor, 'Script opens directly into the source plane');
        assert.equal(editor.value, '');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="open-automation"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="new-draft"]'), null);
    } finally {
        fixture.cleanup();
    }
});

test('without a program document service Quick Open falls back to the automation reference document', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        openAutomationFromQuickOpen(fixture);
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Automation: Submit weekly report']);
        assert.equal(fixture.body.dataset.rpaProductDocument, 'resource');
    } finally {
        fixture.cleanup();
    }
});

test('with a program document service Script is a continuous-validation editor with Ctrl/Cmd+S', async () => {
    const service = memoryProgramService();
    const fixture = mount(libraryView(), { programDocuments: service });
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        openAutomationFromQuickOpen(fixture);
        await flush();

        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
        assert.deepEqual(tabLabels(fixture).slice(0, 2), ['Script · Submit weekly report', 'Chat']);
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.ok(editor);
        assert.equal(editor.value, 'prepare\nreport\n');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="save-script"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="validate-script"]'), null);

        editor.value = 'prepare\nfor page in pages\nreport\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));

        editor.value = 'prepare\nerror here\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 360));
        await flush();
        const diagnosticLine = fixture.shadow.querySelector('[data-rpa-editor-line="2"]') as HTMLElement;
        assert.match(diagnosticLine.title, /Unexpected token/);

        pressSave(fixture, editor);
        await flush();
        assert.equal(service.saved.length, 1);
        assert.equal(service.saved[0]?.source, 'prepare\nerror here\n');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'), null);
    } finally {
        fixture.cleanup();
    }
});

test('a new Script starts as an immediately editable draft without a second-level chooser or action row', () => {
    const service = memoryProgramService();
    const fixture = mount(idleView(), { programDocuments: service });
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        assert.deepEqual(tabLabels(fixture).slice(0, 2), ['Script · Untitled', 'Chat']);
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.ok(editor);
        assert.equal(editor.value, '');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="new-draft"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="save-script"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="validate-script"]'), null);

        editor.value = 'prepare\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));
    } finally {
        fixture.cleanup();
    }
});

test('a failing Ctrl/Cmd+S reports the conflict and keeps the source buffer dirty', async () => {
    const service = memoryProgramService({
        saveProgram: () => Promise.reject(new Error('revision conflict')),
    });
    const fixture = mount(libraryView(), { programDocuments: service });
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        openAutomationFromQuickOpen(fixture);
        await flush();
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        editor.value = 'changed\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
        pressSave(fixture, editor);
        await flush();
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));
        assert.match(fixture.shadow.querySelector('.rpa-editor-global-diagnostics')?.textContent ?? '', /revision conflict/);
    } finally {
        fixture.cleanup();
    }
});
