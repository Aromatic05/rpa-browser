import test from 'node:test';
import assert from 'node:assert/strict';
import {
    clickAction,
    clickTab,
    composerInput,
    flush,
    idleView,
    keydown,
    libraryView,
    mount,
    openPanel,
    runningView,
    typeIntoComposer,
} from './harness.js';
import type { MountResult } from './harness.js';
import type { ProgramDocumentService } from '../programDocument.js';
import type { RpaLanguageService } from "../../contracts/language";
import {EMPTY_WORKBENCH_PRESENTATION, type WorkbenchPresentationPreferences} from '../presentation.js';
import {createMemoryWorkbenchAttachmentStagingStore} from '../attachmentStaging.js';
import {productFault} from '@rpa/shared/product';
import {productStyles} from '../../ui/styles.js';
import type {
    WorkbenchChatBlock,
    WorkbenchChatDocument,
    WorkbenchDocumentService,
    WorkbenchResourceDocument,
    WorkbenchSnapshot,
} from '../workbenchDocuments.js';

test('Settings scroll surface uses the Workbench dark scrollbar contract', () => {
    assert.match(productStyles, /\.rpa-menu\s*\{[^}]*color-scheme:\s*dark;/su);
    assert.match(productStyles, /\.rpa-menu\s*\{[^}]*scrollbar-color:\s*rgba\(121,121,121,\.42\) #1e1e1e;/su);
    assert.match(productStyles, /\.rpa-menu\s*\{[^}]*scrollbar-width:\s*thin;/su);
});

const chatSummary = (chatId: string, title = 'Chat', updatedAt = 1, lastSeq = 0) => ({
    chatId, title, updatedAt, lastSeq,
});

const unsupportedRunResult = () => ({
    ok: false as const,
    run: null,
    fault: productFault({
        code: 'ERR_RUN_CONTROL_REJECTED',
        category: 'precondition',
        message: 'This Run control is not available in the current state.',
        owner: 'run',
        retryable: false,
        suggestedActions: [],
    }),
});

/**
 * Deterministic proof of the persistent document lifecycle (spec §4.1): normal
 * state updates — streaming projections, validation rerenders, tab switches
 * and collapse — must never remount the active Script/Resource editor or the
 * shared Composer, so textarea identity, cursor/selection/scroll, draft and
 * focus all survive.
 */

const memoryProgramService = (): ProgramDocumentService => ({
    available: true,
    openProgram: (name) => Promise.resolve({
        automationName: name,
        source: 'prepare\nreport\n',
        savedSource: 'prepare\nreport\n',
        revision: 'rev-1',
        analysis: null,
    }),
    createDraft: () => ({source: '', savedSource: '', analysis: null}),
    loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
    updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
    discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
    validateProgram: () => Promise.resolve({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
    saveProgram: (document) => Promise.resolve(document),
});

const openScriptEditor = (fixture: MountResult): HTMLTextAreaElement => {
    openPanel(fixture);
    clickTab(fixture, 'script');
    const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
    assert.ok(editor, 'Script opens directly into the source plane');
    return editor;
};

const languageService = (): Promise<RpaLanguageService> => Promise.resolve({
    analyze: async (source) => {
        const definition = {
            startOffset: 4, endOffset: 9,
            start: {row: 0, column: 4}, end: {row: 0, column: 9},
        };
        const reference = {
            startOffset: 31, endOffset: 36,
            start: {row: 1, column: 16}, end: {row: 1, column: 21},
        };
        const problem = {
            startOffset: 15, endOffset: 21,
            start: {row: 1, column: 0}, end: {row: 1, column: 6},
        };
        return {
            diagnostics: source.includes('output') ? [{severity: 'error' as const, message: 'Synthetic output problem', range: problem}] : [],
            symbols: source.includes('total') ? [{id: 'variable:total', name: 'total', kind: 'variable' as const, definition, references: [reference]}] : [],
            folds: [],
            definitionAt: () => definition,
            referencesAt: () => [reference],
            renameAt: () => [],
            selectionRangesAt: () => [],
            breadcrumbsAt: () => [],
            completionsAt: () => [],
        };
    },
    dispose: () => undefined,
});

test('Script textarea identity, cursor, selection and scroll survive streaming re-renders', () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.value = 'prepare\nfor page in pages\nreport\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        editor.focus();
        editor.setSelectionRange(9, 14);
        editor.scrollTop = 40;
        const before = editor;

        // An incoming streaming projection re-renders the active document.
        fixture.handle.setView(runningView());

        const after = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(after, before, 'the Script textarea node is never replaced');
        assert.equal(after.value, 'prepare\nfor page in pages\nreport\n', 'the edited buffer is preserved');
        assert.equal(after.selectionStart, 9, 'selection start survives streaming');
        assert.equal(after.selectionEnd, 14, 'selection end survives streaming');
        assert.equal(after.scrollTop, 40, 'scroll position survives streaming');
        assert.equal(fixture.shadow.activeElement, before, 'editor focus survives streaming');
    } finally {
        fixture.cleanup();
    }
});

test('Script replaces the editor model only for a real document switch, not save', async () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const draftEditor = openScriptEditor(fixture);
        clickAction(fixture, 'open-palette');
        const automation = fixture.shadow.querySelector<HTMLButtonElement>(
            '[data-rpa-product-palette-item="automation:Submit weekly report"]',
        );
        assert.ok(automation);
        automation.click();
        await flush();

        const namedEditor = fixture.shadow.querySelector<HTMLTextAreaElement>('[data-rpa-product-field="script-source"]');
        assert.ok(namedEditor);
        assert.notEqual(namedEditor, draftEditor, 'opening another Automation creates a new editor model');
        namedEditor.setSelectionRange(2, 7);
        namedEditor.scrollTop = 19;
        namedEditor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 's', ctrlKey: true, bubbles: true, cancelable: true,
        }));
        await flush();

        const afterSave = fixture.shadow.querySelector<HTMLTextAreaElement>('[data-rpa-product-field="script-source"]');
        assert.equal(afterSave, namedEditor, 'saving metadata/source state never replaces the editor model');
        assert.deepEqual([afterSave.selectionStart, afterSave.selectionEnd], [2, 7]);
        assert.equal(afterSave.scrollTop, 19);
    } finally {
        fixture.cleanup();
    }
});

test('Script undo and redo history survive streaming, tab switches and collapse', () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.focus();
        editor.value = 'prepare\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        editor.value = 'prepare\nreport\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        const before = editor;

        fixture.handle.setView(runningView());
        clickTab(fixture, 'chat');
        clickTab(fixture, 'script');
        clickAction(fixture, 'collapse-panel');
        fixture.launcher.click();

        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'z',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }));
        assert.equal(editor, before, 'undo uses the persistent editor instance');
        assert.equal(editor.value, 'prepare\n', 'undo restores the previous source revision');

        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'y',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }));
        assert.equal(editor.value, 'prepare\nreport\n', 'redo restores the later source revision');
    } finally {
        fixture.cleanup();
    }
});

test('collapse and reopen restore the previous Script editor focus owner', () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.focus();
        editor.value = 'output result = "focus-owner"\n';
        editor.setSelectionRange(3, 7);
        clickAction(fixture, 'collapse-panel');
        fixture.launcher.click();
        assert.equal(fixture.shadow.activeElement, editor, 'reopen restores the connected document/editor focus owner');
        assert.deepEqual([editor.selectionStart, editor.selectionEnd], [3, 7]);
    } finally {
        fixture.cleanup();
    }
});

test('Script supports basic multi-cursor editing through the CodeMirror default keymap', () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.value = 'aa\naa';
        editor.setSelectionRange(1, 1);
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'ArrowDown',
            ctrlKey: true,
            altKey: true,
            bubbles: true,
            cancelable: true,
        }));
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'Backspace',
            bubbles: true,
            cancelable: true,
        }));
        assert.equal(editor.value, 'a\na', 'Backspace applies to both vertical cursors');
    } finally {
        fixture.cleanup();
    }
});

test('Script Find/Replace uses the persistent editor and participates in undo history', () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.value = 'alpha beta alpha';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        const before = editor;

        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'h',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }));
        const find = fixture.shadow.querySelector('[data-rpa-product-field="editor-find"]') as HTMLInputElement;
        const replace = fixture.shadow.querySelector('[data-rpa-product-field="editor-replace"]') as HTMLInputElement;
        assert.ok(find, 'Ctrl+H opens the editor Find/Replace overlay');
        assert.ok(replace, 'Replace input is available without replacing the source editor');
        find.value = 'alpha';
        find.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(editor.selectionStart, 0);
        assert.equal(editor.selectionEnd, 5);
        assert.match(fixture.shadow.querySelector('.rpa-editor-find-status')?.textContent ?? '', /1 \/ 2/u);

        replace.value = 'omega';
        clickAction(fixture, 'replace-current');
        assert.equal(editor, before, 'Replace never remounts the persistent textarea');
        assert.equal(editor.value, 'omega beta alpha');

        clickAction(fixture, 'find-close');
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'z',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }));
        assert.equal(editor.value, 'alpha beta alpha', 'Replace is a normal undoable editor mutation');

        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'h',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }));
        find.value = 'alpha';
        find.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        replace.value = 'omega';
        clickAction(fixture, 'replace-all');
        assert.equal(editor.value, 'omega beta omega');
        clickAction(fixture, 'find-close');
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'z',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }));
        assert.equal(editor.value, 'alpha beta alpha', 'Replace All is one undoable source revision');
    } finally {
        fixture.cleanup();
    }
});

test('Script Problems and Outline navigate the same persistent editor model', async () => {
    const fixture = mount(libraryView(), {
        programDocuments: {
            ...memoryProgramService(),
            validateProgram: async () => ({
                sourceHash: 'sha256:problems',
                executable: false,
                diagnostics: [{severity: 'error', message: 'Synthetic output problem', line: 2, column: 1}],
            }),
        },
        languageService: languageService(),
    });
    try {
        const editor = openScriptEditor(fixture);
        const before = editor;
        editor.value = 'let total = 42\noutput result = total\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        await new Promise((resolve) => setTimeout(resolve, 380));
        await flush();

        clickAction(fixture, 'editor-problems');
        const problemPanel = fixture.shadow.querySelector('.rpa-editor-auxiliary');
        assert.match(problemPanel?.textContent ?? '', /Problems · 1/u);
        assert.match(problemPanel?.textContent ?? '', /Synthetic output problem/u);
        const focusedProblem = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="editor-problem:0"]');
        assert.ok(focusedProblem);
        focusedProblem.focus();
        fixture.handle.setView(runningView());
        await flush();
        const problemAfterRefresh = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="editor-problem:0"]');
        assert.equal(fixture.shadow.activeElement, problemAfterRefresh,
            'background refresh keeps keyboard focus on the current Problems row');
        clickAction(fixture, 'editor-problem:0');
        assert.equal(editor.selectionStart, 15, 'Problem navigation selects the reported source location');
        assert.equal(editor.selectionEnd, 16);

        clickAction(fixture, 'editor-outline');
        const outlinePanel = fixture.shadow.querySelector('.rpa-editor-auxiliary');
        assert.match(outlinePanel?.textContent ?? '', /Outline · 1/u);
        assert.match(outlinePanel?.textContent ?? '', /total/u);
        const focusedSymbol = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="editor-symbol:variable:total"]');
        assert.ok(focusedSymbol);
        focusedSymbol.focus();
        fixture.handle.setView(libraryView());
        await flush();
        const symbolAfterRefresh = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="editor-symbol:variable:total"]');
        assert.equal(fixture.shadow.activeElement, symbolAfterRefresh,
            'background refresh keeps keyboard focus on the current Outline row');
        clickAction(fixture, 'editor-symbol:variable:total');
        assert.equal(editor.selectionStart, 4, 'Outline navigation selects the symbol definition');
        assert.equal(editor.selectionEnd, 9);
        assert.equal(editor, before, 'Problems/Outline never replace the source editor node');
    } finally {
        fixture.cleanup();
    }
});

test('Ctrl/Cmd+Click uses the Tree-sitter definition resolver on the persistent editor', async () => {
    const fixture = mount(libraryView(), {
        programDocuments: memoryProgramService(),
        languageService: languageService(),
    });
    try {
        const editor = openScriptEditor(fixture);
        editor.value = 'let total = 42\noutput result = total\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        await new Promise((resolve) => setTimeout(resolve, 120));
        editor.setSelectionRange(32, 32);
        editor.dispatchEvent(new fixture.dom.window.MouseEvent('mousedown', {
            button: 0,
            ctrlKey: true,
            clientX: -1000,
            clientY: -1000,
            bubbles: true,
            cancelable: true,
        }));
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), 'total');
        assert.equal(editor.selectionStart, 4, 'Ctrl/Cmd+Click jumps to the same definition as F12');
    } finally {
        fixture.cleanup();
    }
});

test('Script textarea state survives repeated validation rerenders and a second streaming push', async () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.value = 'prepare\nreport\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        editor.setSelectionRange(3, 8);
        editor.scrollTop = 25;
        const before = editor;

        // Diagnostics/validation refresh cycles keep the same editor handle.
        fixture.handle.setView(runningView());
        await new Promise((resolve) => setTimeout(resolve, 360));
        await flush();
        fixture.handle.setView(runningView({phase: 'executing'}));

        const after = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(after, before, 'validation rerenders never replace the editor');
        assert.equal(after.selectionStart, 3);
        assert.equal(after.scrollTop, 25);
    } finally {
        fixture.cleanup();
    }
});

test('Script textarea identity and editor state survive a tab switch away and back', () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.value = 'prepare\nreport\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        editor.setSelectionRange(3, 8);
        editor.scrollTop = 25;
        const before = editor;

        clickTab(fixture, 'chat');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'chat', 'the other document is shown');
        clickTab(fixture, 'script');

        const again = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(again, before, 'returning to the tab restores the same textarea node');
        assert.equal(again.selectionStart, 3, 'cursor survives the tab switch');
        assert.equal(again.scrollTop, 25, 'scroll survives the tab switch');
        assert.equal(fixture.body.dataset.rpaProductDocument, 'script');
    } finally {
        fixture.cleanup();
    }
});

test('Script textarea identity and editor state survive collapse and reopen', () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.value = 'prepare\nreport\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        editor.setSelectionRange(3, 8);
        editor.scrollTop = 25;
        const before = editor;

        (fixture.shadow.querySelector('[data-rpa-product-action="collapse-panel"]') as HTMLButtonElement).click();
        assert.equal(fixture.panel.hidden, true, 'collapse hides the panel without unmounting');
        fixture.launcher.click();

        const again = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(again, before, 'reopening restores the same textarea node');
        assert.equal(again.selectionStart, 3, 'cursor survives collapse');
        assert.equal(again.scrollTop, 25, 'scroll survives collapse');
    } finally {
        fixture.cleanup();
    }
});

test('Script textarea identity, selection, scroll and focus survive Quick Open and Settings overlays', async () => {
    const fixture = mount(libraryView(), {programDocuments: memoryProgramService()});
    try {
        const editor = openScriptEditor(fixture);
        editor.value = 'prepare\nreport\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        editor.focus();
        editor.setSelectionRange(2, 7);
        editor.scrollTop = 31;
        const before = editor;

        clickAction(fixture, 'open-palette');
        await flush();
        const palette = fixture.shadow.querySelector('.rpa-palette') as HTMLElement;
        const paletteFilter = fixture.shadow.querySelector('[data-rpa-product-field="palette-filter"]') as HTMLInputElement;
        assert.ok(palette);
        assert.equal(fixture.shadow.activeElement, paletteFilter, 'Quick Open initially owns keyboard focus');
        paletteFilter.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'Tab', shiftKey: true, bubbles: true, cancelable: true,
        }));
        assert.ok(
            fixture.shadow.activeElement instanceof fixture.dom.window.HTMLElement
                && palette.contains(fixture.shadow.activeElement),
            'Shift+Tab from the first Quick Open control stays inside the modal surface',
        );
        keydown(fixture, 'Escape');
        await flush();
        assert.equal(fixture.shadow.querySelector('.rpa-palette'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="script-source"]'), before);
        assert.equal(fixture.shadow.activeElement, before, 'closing Quick Open restores the editor focus owner');
        assert.equal(before.selectionStart, 2);
        assert.equal(before.selectionEnd, 7);
        assert.equal(before.scrollTop, 31);

        clickAction(fixture, 'workbench-menu');
        await flush();
        const menu = fixture.shadow.querySelector('.rpa-menu') as HTMLElement;
        const settingsSearch = fixture.shadow.querySelector('[data-rpa-product-field="settings-search"]') as HTMLInputElement;
        assert.ok(menu);
        assert.equal(fixture.shadow.activeElement, settingsSearch, 'Settings initially owns keyboard focus');
        const closeSettings = fixture.shadow.querySelector('[aria-label="Close Settings"]') as HTMLButtonElement;
        closeSettings.focus();
        closeSettings.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'Tab', shiftKey: true, bubbles: true, cancelable: true,
        }));
        assert.ok(
            fixture.shadow.activeElement instanceof fixture.dom.window.HTMLElement
                && menu.contains(fixture.shadow.activeElement),
            'Shift+Tab from the first Settings control stays inside the modal surface',
        );
        keydown(fixture, 'Escape');
        await flush();
        assert.equal(fixture.shadow.querySelector('.rpa-menu'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="script-source"]'), before);
        assert.equal(fixture.shadow.activeElement, before, 'closing Settings restores the editor focus owner');
        assert.equal(before.selectionStart, 2);
        assert.equal(before.scrollTop, 31);
    } finally {
        fixture.cleanup();
    }
});

test('Settings keeps the active model input node, selection and focus across background refresh', async () => {
    const fixture = mount(idleView(), {
        initialModelSettingsOpen: true,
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
        await flush();
        const model = fixture.shadow.querySelectorAll<HTMLInputElement>('.rpa-settings-field input')[0];
        assert.ok(model);
        model.value = 'reasoning-model-edited';
        model.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        model.focus();
        model.setSelectionRange(4, 12);

        fixture.handle.setView(runningView());
        await flush();

        const after = fixture.shadow.querySelectorAll<HTMLInputElement>('.rpa-settings-field input')[0];
        assert.equal(after, model, 'background refresh keeps the Settings input node mounted');
        assert.equal(after.value, 'reasoning-model-edited');
        assert.equal(after.selectionStart, 4);
        assert.equal(after.selectionEnd, 12);
        assert.equal(fixture.shadow.activeElement, after, 'background refresh does not steal Settings focus');
    } finally {
        fixture.cleanup();
    }
});

test('Quick Open keeps filter identity, focus, selection and keyboard-selected item across background refresh', async () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        await flush();
        const filter = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="palette-filter"]');
        assert.ok(filter);
        filter.focus();
        filter.setSelectionRange(0, 0);
        filter.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
        filter.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
        const selectedBefore = fixture.shadow.querySelector<HTMLElement>('.rpa-palette-item--selected')?.dataset.rpaProductPaletteItem;
        assert.ok(selectedBefore);

        fixture.handle.setView({...libraryView(), connection: 'disconnected'});
        await flush();

        const after = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="palette-filter"]');
        assert.equal(after, filter, 'background refresh keeps the Quick Open filter node mounted');
        assert.equal(fixture.shadow.activeElement, after, 'background refresh keeps Quick Open keyboard focus');
        assert.equal(after.selectionStart, 0);
        assert.equal(after.selectionEnd, 0);
        assert.equal(
            fixture.shadow.querySelector<HTMLElement>('.rpa-palette-item--selected')?.dataset.rpaProductPaletteItem,
            selectedBefore,
            'background refresh keeps the keyboard-selected item instead of resetting to row zero',
        );
    } finally {
        fixture.cleanup();
    }
});

test('Composer keeps its draft, node and focus across streaming, tab switch, mode switch and collapse', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        typeIntoComposer(fixture, 'draft text');
        const composer = composerInput(fixture);
        composer.focus();
        composer.setSelectionRange(5, 5);
        const before = composer;

        // Streaming projection refresh.
        fixture.handle.setView(runningView());
        assert.equal(composerInput(fixture), before, 'the composer textarea node survives streaming');
        assert.equal(before.value, 'draft text', 'the draft survives streaming');
        assert.equal(fixture.shadow.activeElement, before, 'composer focus survives streaming');
        assert.equal(before.selectionStart, 5, 'composer caret survives streaming');

        // Document switch keeps the shared composer mounted.
        clickTab(fixture, 'script');
        assert.equal(composerInput(fixture), before, 'the composer textarea node survives a tab switch');
        assert.equal(before.value, 'draft text', 'the draft survives a tab switch');
        assert.equal(fixture.shadow.activeElement, before, 'composer focus survives a tab switch');

        // Mode switch never rebuilds the composer (spec §2.3).
        (fixture.shadow.querySelector('[data-rpa-product-mode="build"]') as HTMLButtonElement).click();
        assert.equal(composerInput(fixture), before, 'the composer textarea node survives a mode switch');
        assert.equal(before.value, 'draft text', 'the draft survives a mode switch');
        assert.equal(fixture.shadow.activeElement, before, 'composer focus survives a mode switch');

        // Collapse is hide, not unmount (spec §4.3).
        (fixture.shadow.querySelector('[data-rpa-product-action="collapse-panel"]') as HTMLButtonElement).click();
        assert.equal(fixture.panel.hidden, true);
        fixture.launcher.click();
        assert.equal(composerInput(fixture), before, 'the composer textarea node survives collapse');
        assert.equal(before.value, 'draft text', 'the draft survives collapse');
        assert.equal(fixture.shadow.activeElement, before, 'reopen returns focus to the composer');
    } finally {
        fixture.cleanup();
    }
});

const minimalWorkbench = (chatBlocks: WorkbenchChatBlock[]): WorkbenchDocumentService => {
    let chat = {chatId: 'chat-1', title: 'Chat', blocks: chatBlocks};
    const snapshot = (): WorkbenchSnapshot => ({
        workspace: 'ws-1',
        modelConfigured: true,
        defaultChatId: 'chat-1',
        chats: [chatSummary('chat-1')],
        activeTurns: [],
        runs: [],
    });
    return {
        snapshot: () => Promise.resolve(snapshot()),
        openChat: () => Promise.resolve(chat),
        getChat: () => Promise.resolve(chat),
        chatEvents: (_chatId, afterSeq) => Promise.resolve({
            chatId: chat.chatId, afterSeq, lastSeq: afterSeq, title: chat.title,
            updatedAt: 1, activeBranchId: 'main',
            status: 'unchanged', branchUpserts: [], turnUpserts: [], blockUpserts: [],
        }),
        createChat: (title) => {
            chat = {chatId: 'chat-new', title: title ?? 'New Chat', blocks: []};
            return Promise.resolve(chat);
        },
        renameChat: (_chatId, title) => {
            chat = {...chat, title};
            return Promise.resolve(chat);
        },
        archiveChat: () => Promise.resolve(false),
        appendUserMessage: (_chatId, text) => {
            chat = {...chat, blocks: [...chat.blocks, {kind: 'user_message', blockId: 'u', text, createdAt: 1}]};
            return Promise.resolve({chat, turnId: 'turn-1'});
        },
        amendChatTurn: async () => ({ok: false as const, reason: 'no_active_turn' as const}),
        pauseChatTurn: (sessionId) => Promise.resolve({sessionId, state: 'paused', resumable: true}),
        resumeChatTurn: (sessionId) => Promise.resolve({sessionId, state: 'running', resumable: true}),
        stopChatTurn: (sessionId) => Promise.resolve({sessionId, state: 'cancelled', resumable: false}),
        buildPropose: () => Promise.resolve({proposalId: 'p', chat, source: '', semanticChangeSummary: '', changed: false}),
        buildCommit: () => Promise.resolve(chat),
        buildDiscard: () => Promise.resolve(chat),
        openResource: () => Promise.reject(new Error('unused')),
        updateResourceDraft: () => Promise.reject(new Error('unused')),
        validateResource: () => Promise.reject(new Error('unused')),
        saveResource: () => Promise.reject(new Error('unused')),
        renameResource: () => Promise.reject(new Error('unused')),
        reloadResource: () => Promise.reject(new Error('unused')),
        closeResource: () => Promise.resolve({ok: true}),
        revealEntity: () => Promise.resolve({status: 'unresolved', entity: {label: 'unused', resolvable: false}}),
        startRun: () => Promise.resolve({status: 'started', run: {
            runId: 'run-1',
            automation: {id: 'a', revision: 'r0'},
            status: 'running',
            startedAt: 1,
        }}),
        startRunSource: () => Promise.resolve({status: 'started', run: {
            runId: 'run-frozen', automation: {id: 'draft', revision: 'sha256:frozen'}, status: 'running', startedAt: 1,
        }}),
        getRun: () => Promise.resolve(null),
        runHistory: () => Promise.resolve({items: []}),
        runEvents: () => Promise.resolve([]),
        pauseRun: () => Promise.resolve(unsupportedRunResult()),
        resumeRun: () => Promise.resolve(unsupportedRunResult()),
        stepIntoRun: () => Promise.resolve(unsupportedRunResult()),
        stepOverRun: () => Promise.resolve(unsupportedRunResult()),
        stepOutRun: () => Promise.resolve(unsupportedRunResult()),
        approveRun: () => Promise.resolve(unsupportedRunResult()),
        denyRun: () => Promise.resolve(unsupportedRunResult()),
        restartRun: () => Promise.resolve(unsupportedRunResult()),
        stopRun: () => Promise.resolve(unsupportedRunResult()),
    };
};

test('active Chat preference survives remount and stale async loads cannot overwrite it', async () => {
    const chat1: WorkbenchChatDocument = {chatId: 'chat-1', title: 'Primary', blocks: []};
    const chat2: WorkbenchChatDocument = {chatId: 'chat-2', title: 'Secondary', blocks: []};
    let resolvePrimary: ((chat: WorkbenchChatDocument) => void) | undefined;
    const primary = new Promise<WorkbenchChatDocument>((resolve) => {resolvePrimary = resolve;});
    const base = minimalWorkbench([]);
    const service: WorkbenchDocumentService = {
        ...base,
        snapshot: () => Promise.resolve({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1', 'Primary'), chatSummary('chat-2', 'Secondary')], activeTurns: [], runs: [],
        }),
        openChat: (chatId) => chatId === 'chat-1' ? primary : Promise.resolve(chat2),
        getChat: (chatId) => chatId === 'chat-1' ? primary : Promise.resolve(chat2),
    };
    let persisted: WorkbenchPresentationPreferences = {
        ...EMPTY_WORKBENCH_PRESENTATION,
        tabs: {order: ['script', 'chat'], pinned: [], activeChatId: 'chat-2'},
    };
    const store = {
        read: async () => persisted,
        write: async (preferences: typeof persisted) => {persisted = preferences;},
    };

    const first = mount(idleView(), {workbenchDocuments: service, presentation: store});
    try {
        await flush();
        openPanel(first);
        const select = first.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement;
        assert.equal(select.value, 'chat-2', 'stored Chat wins over backend default after startup races settle');
        assert.match(first.shadow.textContent, /Secondary/u);

        resolvePrimary?.(chat1);
        await flush();
        assert.equal(select.value, 'chat-2', 'late backend default load cannot overwrite the selected Chat');

        select.value = 'chat-1';
        select.dispatchEvent(new first.dom.window.Event('change', {bubbles: true}));
        resolvePrimary?.(chat1);
        await flush();
        assert.equal(persisted.tabs.activeChatId, 'chat-1', 'user Chat selection is persisted as presentation state');
    } finally {
        first.cleanup();
    }

    const secondService: WorkbenchDocumentService = {
        ...base,
        snapshot: () => Promise.resolve({
            workspace: 'ws-1', modelConfigured: true, defaultChatId: 'chat-2',
            chats: [chatSummary('chat-1', 'Primary'), chatSummary('chat-2', 'Secondary')], activeTurns: [], runs: [],
        }),
        openChat: (chatId) => Promise.resolve(chatId === 'chat-1' ? chat1 : chat2),
        getChat: (chatId) => Promise.resolve(chatId === 'chat-1' ? chat1 : chat2),
    };
    const second = mount(idleView(), {workbenchDocuments: secondService, presentation: store});
    try {
        await flush();
        openPanel(second);
        assert.equal(
            (second.shadow.querySelector('.rpa-chat-select') as HTMLSelectElement).value,
            'chat-1',
            'remount restores the last explicit Chat instead of the backend default',
        );
    } finally {
        second.cleanup();
    }
});

test('workspace presentation restores width active document composer mode and per-chat text draft across remount', async () => {
    const service = minimalWorkbench([]);
    let persisted: WorkbenchPresentationPreferences = {
        tabs: {order: ['script', 'chat'], pinned: [], activeChatId: 'chat-1'},
        width: 700,
        activeDocumentId: 'script',
        composerMode: 'build' as const,
        drafts: {'chat-1:build': 'persisted build draft'},
        attachmentDrafts: {},
    };
    const store = {
        read: async () => persisted,
        write: async (next: typeof persisted) => {persisted = next;},
    };

    const first = mount(idleView(), {workbenchDocuments: service, presentation: store});
    try {
        await flush();
        openPanel(first);
        assert.equal(first.panel.style.width, '700px');
        assert.equal(first.body.dataset.rpaProductDocument, 'script');
        assert.equal(
            (first.shadow.querySelector('[data-rpa-product-mode="build"]') as HTMLButtonElement).getAttribute('aria-pressed'),
            'true',
        );
        assert.equal(composerInput(first).value, 'persisted build draft');

        clickTab(first, 'chat');
        (first.shadow.querySelector('[data-rpa-product-mode="agent"]') as HTMLButtonElement).click();
        typeIntoComposer(first, 'agent draft survives remount');
        const resize = first.shadow.querySelector('[data-rpa-product-resize]') as HTMLElement;
        resize.dispatchEvent(new first.dom.window.MouseEvent('pointerdown', {clientX: 1000, bubbles: true, cancelable: true}));
        first.dom.window.dispatchEvent(new first.dom.window.MouseEvent('pointermove', {clientX: 3000, bubbles: true}));
        first.dom.window.dispatchEvent(new first.dom.window.MouseEvent('pointerup', {bubbles: true}));
        await flush();
    } finally {
        first.cleanup();
    }

    assert.equal(persisted.width, 360);
    assert.equal(persisted.activeDocumentId, 'chat');
    assert.equal(persisted.composerMode, 'agent');
    assert.equal(persisted.drafts['chat-1:agent'], 'agent draft survives remount');

    const second = mount(idleView(), {workbenchDocuments: service, presentation: store});
    try {
        await flush();
        openPanel(second);
        assert.equal(second.panel.style.width, '360px');
        assert.equal(second.body.dataset.rpaProductDocument, 'chat');
        assert.equal(
            (second.shadow.querySelector('[data-rpa-product-mode="agent"]') as HTMLButtonElement).getAttribute('aria-pressed'),
            'true',
        );
        assert.equal(composerInput(second).value, 'agent draft survives remount');
    } finally {
        second.cleanup();
    }
});

test('attachment draft persists as staged metadata without storing its body in presentation state', async () => {
    const base = minimalWorkbench([]);
    let sentAttachmentText = '';
    const service: WorkbenchDocumentService = {
        ...base,
        appendUserMessage: async (chatId, text, attachments) => {
            const first = attachments?.[0];
            if (first?.kind === 'text') {sentAttachmentText = first.text;}
            return await base.appendUserMessage(chatId, text, attachments);
        },
    };
    const attachmentStaging = createMemoryWorkbenchAttachmentStagingStore();
    let persisted: WorkbenchPresentationPreferences = EMPTY_WORKBENCH_PRESENTATION;
    const store = {
        read: async () => persisted,
        write: async (value: WorkbenchPresentationPreferences) => {persisted = value;},
    };
    const body = 'STAGED_ATTACHMENT_BODY'.repeat(160);
    const first = mount(idleView(), {workbenchDocuments: service, presentation: store, attachmentStaging});
    try {
        await flush();
        openPanel(first);
        const paste = new first.dom.window.Event('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(paste, 'clipboardData', {value: {files: [], getData: () => body}});
        composerInput(first).dispatchEvent(paste);
        await flush();
        assert.ok(first.shadow.querySelector('[data-rpa-composer-attachment]'));
    } finally {
        first.cleanup();
    }

    const serialized = JSON.stringify(persisted);
    assert.equal(serialized.includes(body.slice(0, 80)), false, 'presentation must never persist attachment body bytes/text');
    const persistedAttachments = persisted.attachmentDrafts['chat-1:agent'];
    assert.equal(persistedAttachments.length, 1, 'presentation persists one staged attachment reference');
    assert.ok(persistedAttachments[0].stageId, 'staged attachment reference has an opaque stage id');

    const second = mount(idleView(), {workbenchDocuments: service, presentation: store, attachmentStaging});
    try {
        await flush();
        openPanel(second);
        assert.ok(second.shadow.querySelector('[data-rpa-composer-attachment]'), 'remount restores staged attachment metadata');
        clickAction(second, 'send');
        await flush();
        assert.equal(sentAttachmentText, body, 'send after remount resolves the staged body from the staging owner');
    } finally {
        second.cleanup();
    }
});

test('Chat disclosure and the persistent transcript root survive streaming updates', async () => {
    const service = minimalWorkbench([{
        kind: 'browser_action',
        blockId: 'b1',
        action: {verb: 'Fill', entity: 'Delivery address', state: 'finished', status: 'succeeded'},
        at: 1,
    }]);
    const fixture = mount(idleView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        const tool = fixture.shadow.querySelector('[data-rpa-product-browser-action]') as HTMLDetailsElement;
        assert.ok(tool, 'the Tool Call row is rendered');
        tool.open = true;
        const rootBefore = fixture.body.firstElementChild;

        fixture.handle.setView(runningView());

        assert.equal(fixture.body.firstElementChild, rootBefore, 'the Chat document root is never remounted');
        const again = fixture.shadow.querySelector('[data-rpa-product-browser-action]') as HTMLDetailsElement;
        assert.ok(again);
        assert.equal(again.open, true, 'an expanded Tool Call stays expanded across the streaming update');
    } finally {
        fixture.cleanup();
    }
});

test('a service Run document keeps one persistent root across event streaming', async () => {
    const service = minimalWorkbench([]);
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        (fixture.shadow.querySelector(
            '[data-rpa-product-palette-item="automation:Submit weekly report"]',
        ) as HTMLButtonElement).click();
        clickAction(fixture, 'run-automation');
        await flush();
        assert.equal(fixture.body.dataset.rpaProductDocument, 'run');
        const rootBefore = fixture.body.firstElementChild;

        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [chatSummary('chat-1')],
            activeTurns: [],
            runs: [{
                runId: 'run-1',
                automation: {id: 'Submit weekly report', name: 'Submit weekly report', revision: 'rev-1'},
                status: 'paused',
                startedAt: 1000,
            }],
        });
        await flush();

        assert.equal(fixture.body.firstElementChild, rootBefore, 'the Run document root is never remounted');
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        assert.match(fixture.body.textContent ?? '', /Paused/);
    } finally {
        fixture.cleanup();
    }
});

const resourceService = (initial: {draftSource: string}): WorkbenchDocumentService => {
    let document: WorkbenchResourceDocument = {
        documentId: 'resource-doc-1',
        kind: 'procedure',
        name: 'Ensure login',
        title: 'Ensure login',
        persistedRevision: 'rev-1',
        edit: {kind: 'dsl_source'},
        draftSource: initial.draftSource,
        inputs: ['ready'],
        outputs: ['ready'],
        dirty: false,
        diagnostics: [],
        saveConflict: null,
    };
    const chat = {chatId: 'chat-1', title: 'Chat', blocks: [] as const};
    const snapshot = (): WorkbenchSnapshot => ({
        workspace: 'ws-1',
        modelConfigured: true,
        defaultChatId: 'chat-1',
        chats: [chatSummary('chat-1')],
        activeTurns: [],
        runs: [],
    });
    return {
        snapshot: () => Promise.resolve(snapshot()),
        openChat: () => Promise.resolve(chat),
        getChat: () => Promise.resolve(chat),
        chatEvents: (_chatId, afterSeq) => Promise.resolve({
            chatId: chat.chatId, afterSeq, lastSeq: afterSeq, title: chat.title,
            updatedAt: 1, activeBranchId: 'main',
            status: 'unchanged', branchUpserts: [], turnUpserts: [], blockUpserts: [],
        }),
        createChat: (title) => Promise.resolve({
            chatId: 'chat-new',
            title: title ?? 'New Chat',
            blocks: [],
        }),
        renameChat: (_chatId, title) => Promise.resolve({...chat, title}),
        archiveChat: () => Promise.resolve(false),
        appendUserMessage: () => Promise.resolve({chat, turnId: 'turn-1'}),
        amendChatTurn: async () => ({ok: false as const, reason: 'no_active_turn' as const}),
        pauseChatTurn: (sessionId) => Promise.resolve({sessionId, state: 'paused', resumable: true}),
        resumeChatTurn: (sessionId) => Promise.resolve({sessionId, state: 'running', resumable: true}),
        stopChatTurn: (sessionId) => Promise.resolve({sessionId, state: 'cancelled', resumable: false}),
        buildPropose: () => Promise.resolve({proposalId: 'p', chat, source: '', semanticChangeSummary: '', changed: false}),
        buildCommit: () => Promise.resolve(chat),
        buildDiscard: () => Promise.resolve(chat),
        openResource: () => Promise.resolve(document),
        updateResourceDraft: (_id, source) => {
            document = {...document, draftSource: source, dirty: true};
            return Promise.resolve(document);
        },
        validateResource: () => Promise.resolve(document),
        saveResource: () => Promise.resolve({ok: true, document}),
        renameResource: (_documentId, newName) => {document = {...document, name: newName}; return Promise.resolve({ok: true, document, referencesChanged: 0, artifactsChanged: 1, changes: []});},
        reloadResource: () => Promise.resolve(document),
        closeResource: () => Promise.resolve({ok: true}),
        revealEntity: () => Promise.resolve({status: 'unresolved', entity: {label: 'unused', resolvable: false}}),
        startRun: () => Promise.resolve({status: 'started', run: {
            runId: 'run-1',
            automation: {id: 'a', revision: 'r0'},
            status: 'running',
            startedAt: 1,
        }}),
        startRunSource: () => Promise.resolve({status: 'started', run: {
            runId: 'run-frozen', automation: {id: 'draft', revision: 'sha256:frozen'}, status: 'running', startedAt: 1,
        }}),
        getRun: () => Promise.resolve(null),
        runHistory: () => Promise.resolve({items: []}),
        runEvents: () => Promise.resolve([]),
        pauseRun: () => Promise.resolve(unsupportedRunResult()),
        resumeRun: () => Promise.resolve(unsupportedRunResult()),
        stepIntoRun: () => Promise.resolve(unsupportedRunResult()),
        stepOverRun: () => Promise.resolve(unsupportedRunResult()),
        stepOutRun: () => Promise.resolve(unsupportedRunResult()),
        approveRun: () => Promise.resolve(unsupportedRunResult()),
        denyRun: () => Promise.resolve(unsupportedRunResult()),
        restartRun: () => Promise.resolve(unsupportedRunResult()),
        stopRun: () => Promise.resolve(unsupportedRunResult()),
    };
};

test('Resource editor textarea identity and cursor survive streaming updates', async () => {
    const fixture = mount(libraryView(), {
        workbenchDocuments: resourceService({draftSource: 'output ready = input.ready'}),
    });
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        (fixture.shadow.querySelector(
            '[data-rpa-product-palette-item="procedure:Ensure login"]',
        ) as HTMLButtonElement).click();
        await flush();
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        assert.ok(editor, 'Procedure exposes its DSL body as a source editor');
        editor.value = 'output ready = input.next';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        editor.setSelectionRange(6, 10);
        const before = editor;

        fixture.handle.setView(runningView());

        const again = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        assert.equal(again, before, 'the Resource editor node is never replaced');
        assert.equal(again.selectionStart, 6, 'cursor survives streaming');
        assert.equal(again.value, 'output ready = input.next');
    } finally {
        fixture.cleanup();
    }
});

test('Resource source editor exposes shared symbol navigation and editor context commands', async () => {
    const source = 'let total = 42\noutput result = total\n';
    const fixture = mount(libraryView(), {
        workbenchDocuments: resourceService({draftSource: source}),
        languageService: languageService(),
    });
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        (fixture.shadow.querySelector(
            '[data-rpa-product-palette-item="procedure:Ensure login"]',
        ) as HTMLButtonElement).click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 120));
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        const before = editor;

        editor.setSelectionRange(32, 32);
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'F12', bubbles: true, cancelable: true}));
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), 'total', 'F12 resolves the Resource symbol definition');
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'F12', shiftKey: true, bubbles: true, cancelable: true}));
        assert.equal(editor.value.slice(editor.selectionStart, editor.selectionEnd), 'total', 'Shift+F12 advances to a Resource reference');
        assert.equal(editor.selectionStart, 31);

        editor.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 100, clientY: 80}));
        const menu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        assert.ok(menu);
        assert.match(menu.textContent, /Go to Definition/);
        assert.match(menu.textContent, /Go to References/);
        assert.match(menu.textContent, /Outline/);
        const outline = Array.from(menu.querySelectorAll('button')).find((button) => button.textContent === 'Outline') as HTMLButtonElement;
        outline.click();
        const auxiliary = fixture.shadow.querySelector('.rpa-editor-auxiliary');
        assert.ok(auxiliary);
        assert.match(auxiliary.textContent, /total/);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]'), before, 'symbol navigation never remounts the Resource editor');
    } finally {
        fixture.cleanup();
    }
});
