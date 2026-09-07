import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRpaLanguageService} from '../rpaLanguageService.js';
import type {ProgramDocumentService, ProgramDocumentState} from "@rpa/workbench-shell/programDocument";
import {clickAction, flush, libraryView, mount, openPanel, typeInto} from "@rpa/workbench-shell/__tests__/harness";

const runtimeWasm = fileURLToPath(new URL('../../node_modules/web-tree-sitter/web-tree-sitter.wasm', import.meta.url));
const languageWasm = new URL('../../../../app/agent/tree-sitter-rpa-dsl/tree-sitter-rpa-dsl.wasm', import.meta.url);

const source = [
    'let title = query page title',
    'output result = title',
].join('\n');

const programDocuments = (programSource = source): ProgramDocumentService => ({
    available: true,
    openProgram: (name) => Promise.resolve<ProgramDocumentState>({
        automationName: name,
        source: programSource,
        savedSource: programSource,
        revision: 'rev-1',
        compileState: 'valid',
        diagnostics: [],
    }),
    createDraft: () => ({source: '', savedSource: '', compileState: 'idle', diagnostics: []}),
    loadDraft: () => Promise.resolve({source: '', savedSource: '', compileState: 'idle' as const, diagnostics: []}),
    updateDraft: (source: string) => Promise.resolve({source, savedSource: '', compileState: 'idle' as const, diagnostics: []}),
    discardDraft: () => Promise.resolve({source: '', savedSource: '', compileState: 'idle' as const, diagnostics: []}),
    validateProgram: () => Promise.resolve([]),
    saveProgram: (document) => Promise.resolve(document),
});

const key = (fixture: ReturnType<typeof mount>, input: HTMLTextAreaElement, value: string, options: KeyboardEventInit = {}): void => {
    input.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
        key: value,
        bubbles: true,
        cancelable: true,
        ...options,
    }));
};

test('Script editor uses the Tree-sitter language service for definition, references, selection and safe rename', async () => {
    const language = await createRpaLanguageService({runtimeWasm, languageWasm});
    const fixture = mount(libraryView(), {
        programDocuments: programDocuments(),
        languageService: Promise.resolve(language),
    });
    try {
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement).click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 20));

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const definitionOffset = source.indexOf('title');
        const referenceOffset = source.lastIndexOf('title');

        editor.setSelectionRange(referenceOffset + 1, referenceOffset + 1);
        key(fixture, editor, 'F12');
        assert.deepEqual([editor.selectionStart, editor.selectionEnd], [definitionOffset, definitionOffset + 'title'.length]);

        key(fixture, editor, 'F12', {shiftKey: true});
        assert.deepEqual([editor.selectionStart, editor.selectionEnd], [referenceOffset, referenceOffset + 'title'.length]);

        editor.setSelectionRange(referenceOffset + 1, referenceOffset + 1);
        key(fixture, editor, 'ArrowRight', {altKey: true, shiftKey: true});
        assert.ok(editor.selectionStart <= referenceOffset);
        assert.ok(editor.selectionEnd >= referenceOffset + 'title'.length);

        editor.setSelectionRange(referenceOffset + 1, referenceOffset + 1);
        clickAction(fixture, 'open-palette');
        assert.match(fixture.shadow.querySelector('.rpa-palette-hint')?.textContent ?? '', />/u);
        typeInto(fixture, 'palette-filter', '>rename');
        const renameCommand = fixture.shadow.querySelector('[data-rpa-product-palette-item="command:rename-symbol"]') as HTMLButtonElement;
        assert.ok(renameCommand, 'Command Palette makes language operations discoverable');
        renameCommand.click();
        await flush();
        const rename = fixture.shadow.querySelector('[data-rpa-product-field="language-rename"]') as HTMLInputElement;
        assert.ok(rename);
        assert.equal(rename.value, 'title');
        assert.equal(rename.closest('.rpa-editor-rename')?.hasAttribute('hidden'), false);
        rename.value = 'pageTitle';
        rename.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));

        assert.equal(editor.value, [
            'let pageTitle = query page title',
            'output result = pageTitle',
        ].join('\n'));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));
    } finally {
        fixture.cleanup();
        language.dispose();
    }
});

test('Tree-sitter folding ranges drive real CodeMirror folds without changing canonical source', async () => {
    const foldSource = [
        'use entity_rules "orders" as entity',
        'let rows = query entity "orders" {status: input.status}',
        'for item in rows:',
        '  let selected = compute eq(item.id, input.id)',
        '  click entity.formMain.submit',
        'output result = rows',
    ].join('\n');
    const language = await createRpaLanguageService({runtimeWasm, languageWasm});
    const fixture = mount(libraryView(), {
        programDocuments: programDocuments(foldSource),
        languageService: Promise.resolve(language),
    });
    try {
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement).click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 120));

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const before = editor;
        const foldMarker = Array.from(fixture.shadow.querySelectorAll('.cm-foldGutter span'))
            .find((marker) => marker.getAttribute('title') === 'Fold line') as HTMLElement | undefined;
        assert.ok(foldMarker, 'Tree-sitter fold range is exposed through the CodeMirror fold gutter');
        foldMarker.click();
        await flush();

        const unfoldMarker = Array.from(fixture.shadow.querySelectorAll('.cm-foldGutter span'))
            .find((marker) => marker.getAttribute('title') === 'Unfold line');
        assert.ok(unfoldMarker, 'folding is retained by CodeMirror foldState rather than deleting source lines');
        assert.equal(editor.value, foldSource, 'folding never removes text from the canonical document');

        fixture.handle.setView(libraryView());
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="script-source"]'), before, 'streaming/rerender keeps the same CodeMirror view');
        assert.ok(Array.from(fixture.shadow.querySelectorAll('.cm-foldGutter span'))
            .some((marker) => marker.getAttribute('title') === 'Unfold line'), 'fold state survives document rerender');
        assert.equal(editor.value, foldSource);

    } finally {
        fixture.cleanup();
        language.dispose();
    }
});

test('Tree-sitter cursor path drives shared clickable breadcrumbs without reparsing source in the editor', async () => {
    const nestedSource = [
        'let rows = query page tabs',
        'for item in rows:',
        '  if item.ready:',
        '    output result = item',
    ].join('\n');
    const language = await createRpaLanguageService({runtimeWasm, languageWasm});
    const fixture = mount(libraryView(), {
        programDocuments: programDocuments(nestedSource),
        languageService: Promise.resolve(language),
    });
    try {
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement).click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 120));

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const outputOffset = nestedSource.indexOf('item', nestedSource.indexOf('output'));
        editor.setSelectionRange(outputOffset + 1, outputOffset + 1);

        const breadcrumb = fixture.shadow.querySelector('[data-rpa-editor-breadcrumb="true"]') as HTMLElement;
        assert.ok(breadcrumb);
        assert.equal(breadcrumb.hasAttribute('hidden'), false);
        assert.deepEqual(
            Array.from(breadcrumb.querySelectorAll('.rpa-editor-breadcrumb-item')).map((node) => node.textContent),
            ['Program', 'for item', 'if', 'output result'],
        );

        const forCrumb = breadcrumb.querySelector('[data-rpa-editor-breadcrumb-kind="for"]') as HTMLButtonElement;
        forCrumb.click();
        assert.equal(editor.selectionStart, nestedSource.indexOf('for item'));
        assert.ok(editor.selectionEnd > nestedSource.indexOf('output result'), 'breadcrumb selects the AST range for navigation');
    } finally {
        fixture.cleanup();
        language.dispose();
    }
});

test('semantic completions keep loop/local symbols scoped and expose DSL operators', async () => {
    const completionSource = [
        'let rows = query page tabs',
        'for item in rows:',
        '  let local = query page title',
        '  output inside = item',
        'output outside = rows',
    ].join('\n');
    const language = await createRpaLanguageService({runtimeWasm, languageWasm});
    try {
        const snapshot = await language.analyze(completionSource);
        const insideOffset = completionSource.indexOf('item', completionSource.indexOf('output inside')) + 'item'.length;
        const inside = snapshot.completionsAt(insideOffset).map((item) => item.label);
        assert.ok(inside.includes('rows'));
        assert.ok(inside.includes('item'));
        assert.ok(inside.includes('local'));
        assert.ok(inside.includes('input'));
        assert.ok(inside.includes('eq'));
        assert.ok(inside.includes('output'));

        const outsideOffset = completionSource.length;
        const outside = snapshot.completionsAt(outsideOffset).map((item) => item.label);
        assert.ok(outside.includes('rows'));
        assert.equal(outside.includes('item'), false, 'loop variable does not escape its Tree-sitter body scope');
        assert.equal(outside.includes('local'), false, 'loop-local variable does not escape its Tree-sitter body scope');
    } finally {
        language.dispose();
    }
});

test('Ctrl+Space opens CodeMirror completion UI from the current Tree-sitter snapshot', async () => {
    const completionSource = 'let rows = query page tabs\n';
    const language = await createRpaLanguageService({runtimeWasm, languageWasm});
    const fixture = mount(libraryView(), {
        programDocuments: programDocuments(completionSource),
        languageService: Promise.resolve(language),
    });
    try {
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement).click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 120));

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        editor.setSelectionRange(completionSource.length, completionSource.length);
        key(fixture, editor, ' ', {ctrlKey: true, code: 'Space'});
        await new Promise((resolve) => setTimeout(resolve, 80));

        assert.equal(editor.dataset.rpaEditorCompletionState, 'active', 'Ctrl+Space reaches CodeMirror completion state');
        assert.equal(editor.getAttribute('aria-expanded'), 'true');
        assert.ok(Number(editor.dataset.rpaEditorCompletionCount) >= 4, 'semantic completions are available to the active list');
        key(fixture, editor, 'Escape');
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.equal(editor.dataset.rpaEditorCompletionState, 'closed', 'Escape closes the completion transient surface');
    } finally {
        fixture.cleanup();
        language.dispose();
    }
});

test('persistent SourceEditor consumes remapped editor keybindings instead of hard-coded F-keys', async () => {
    const language = await createRpaLanguageService({runtimeWasm, languageWasm});
    const fixture = mount(libraryView(), {
        programDocuments: programDocuments(),
        languageService: Promise.resolve(language),
        keybindings: {
            read: async () => ({'editor.rename': 'F4'}),
            write: async () => undefined,
        },
    });
    try {
        await flush();
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement).click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 120));

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const referenceOffset = source.lastIndexOf('title');
        editor.setSelectionRange(referenceOffset + 1, referenceOffset + 1);
        key(fixture, editor, 'F2');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="language-rename"]')?.closest('.rpa-editor-rename')?.hasAttribute('hidden'), true, 'old binding is inactive');

        key(fixture, editor, 'F4');
        const rename = fixture.shadow.querySelector('[data-rpa-product-field="language-rename"]') as HTMLInputElement;
        assert.equal(rename.closest('.rpa-editor-rename')?.hasAttribute('hidden'), false);
        assert.equal(rename.value, 'title');
    } finally {
        fixture.cleanup();
        language.dispose();
    }
});
