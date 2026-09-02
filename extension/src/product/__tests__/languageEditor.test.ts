import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRpaLanguageService} from '../language/rpaLanguageService.js';
import type {ProgramDocumentService, ProgramDocumentState} from '../model/programDocument.js';
import {clickAction, flush, libraryView, mount, openPanel, typeInto} from './harness.js';

const runtimeWasm = fileURLToPath(new URL('../../../node_modules/web-tree-sitter/web-tree-sitter.wasm', import.meta.url));
const languageWasm = new URL('../../../../agent/tree-sitter-rpa-dsl/tree-sitter-rpa-dsl.wasm', import.meta.url);

const source = [
    'let title = query page title',
    'output result = title',
].join('\n');

const programDocuments = (): ProgramDocumentService => ({
    available: true,
    openProgram: (name) => Promise.resolve<ProgramDocumentState>({
        automationName: name,
        source,
        savedSource: source,
        revision: 'rev-1',
        compileState: 'valid',
        diagnostics: [],
    }),
    createDraft: () => ({source: '', savedSource: '', compileState: 'idle', diagnostics: []}),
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
