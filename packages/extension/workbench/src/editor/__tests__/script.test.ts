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
} from "../../shell/__tests__/harness";
import {createScriptDocumentView} from "../script";
import type {DocumentContext, DocumentView} from "../../shell/context";
import type { ProgramDocumentService, ProgramDocumentState } from "../../shell/programDocument";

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
            analysis: null,
        }),
        createDraft: () => ({ source: '', savedSource: '', analysis: null }),
        loadDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        updateDraft: (source: string) => Promise.resolve({source, savedSource: '', analysis: null}),
        discardDraft: () => Promise.resolve({source: '', savedSource: '', analysis: null}),
        validateProgram: (source) => {
            const diagnostics = source.includes('error')
                ? [{severity: 'error' as const, message: 'Unexpected token', line: 2, column: 4}]
                : [];
            return Promise.resolve({
                sourceHash: 'sha256:test' as const,
                executable: diagnostics.length === 0,
                diagnostics,
            });
        },
        saveProgram: (document, name) => {
            saved.push({ name, source: document.source });
            return Promise.resolve<ProgramDocumentState>({
                ...document,
                automationName: name ?? document.automationName,
                savedSource: document.source,
                analysis: null,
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

const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((complete, fail) => {resolve = complete; reject = fail;});
    return {promise, resolve, reject};
};

const scriptContextProbe = () => {
    const current: {value: DocumentContext | null} = {value: null};
    return {
        pages: {
            createScriptDocumentView: (ctx: DocumentContext) => {
                current.value = ctx;
                const view = createScriptDocumentView(ctx) as Extract<DocumentView, {kind: 'script'}>;
                return {
                    ...view,
                    update: (next: DocumentContext) => {
                        current.value = next;
                        view.update(next);
                    },
                };
            },
        },
        current: (): DocumentContext => {
            assert.ok(current.value, 'Script context is mounted');
            return current.value;
        },
    };
};

const openNamedAutomation = (fixture: ReturnType<typeof mount>, name: string): void => {
    clickAction(fixture, 'open-palette');
    const item = fixture.shadow.querySelector(`[data-rpa-product-palette-item="automation:${name}"]`) as HTMLButtonElement;
    assert.ok(item, `Quick Open lists ${name}`);
    item.click();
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
        const save = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="save-script"]');
        assert.equal(save?.getAttribute('aria-label'), 'Save Script');
        assert.equal(save.disabled, true, 'a clean named Script has no pending save');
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
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-action="save-script"]')?.getAttribute('aria-label'),
            'Save Script As',
        );
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="validate-script"]'), null);

        editor.value = 'prepare\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', { bubbles: true }));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));
    } finally {
        fixture.cleanup();
    }
});

test('Untitled Script Ctrl/Cmd+S names and persists the current buffer through Save As', async () => {
    const service = memoryProgramService();
    const fixture = mount(idleView(), {programDocuments: service});
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const source = 'output draft = input.value\n';
        editor.value = source;
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));

        const save = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="save-script"]');
        assert.equal(save?.getAttribute('aria-label'), 'Save Script As');
        pressSave(fixture, editor);
        await flush();

        const name = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="script-save-name"]');
        const confirm = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="confirm-save-script-as"]');
        assert.ok(name);
        assert.ok(confirm);
        assert.equal(name.closest('.rpa-script-save-as')?.hasAttribute('hidden'), false, 'Ctrl/Cmd+S opens the Save As surface');
        assert.equal(fixture.shadow.activeElement, name);

        name.value = 'bad name';
        name.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(confirm.disabled, true);
        assert.equal(
            fixture.shadow.querySelector('.rpa-script-save-as-validation')?.hasAttribute('hidden'),
            false,
            'invalid Automation names are explained before persistence',
        );

        name.value = 'invoice-draft';
        name.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(confirm.disabled, false);
        confirm.click();
        await flush();

        assert.deepEqual(service.saved, [{name: 'invoice-draft', source}]);
        assert.deepEqual(tabLabels(fixture).slice(0, 2), ['Script · invoice-draft', 'Chat']);
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-action="save-script"]')?.getAttribute('aria-label'),
            'Save Script',
        );
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'), null);

        const changedSource = 'output draft = "changed"\n';
        editor.value = changedSource;
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        await flush();
        const namedSave = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="save-script"]');
        assert.equal(namedSave?.disabled, false, 'editing the newly named Script immediately enables ordinary Save');
        namedSave.click();
        await flush();
        assert.deepEqual(service.saved.at(-1), {name: 'invoice-draft', source: changedSource});
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'), null);

        editor.value = 'output draft = "temporary"\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(namedSave.disabled, false);
        editor.value = changedSource;
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(namedSave.disabled, true, 'reverting exactly to the saved source disables the no-op Save again');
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

test('Untitled Script restores from backend draft storage and a later mount sees the latest typed source', async () => {
    let durableSource = 'output restored = input.value\n';
    const updates: string[] = [];
    const service: ProgramDocumentService = {
        available: true,
        openProgram: async (name) => ({automationName: name, source: '', savedSource: '', revision: 'rev-1', analysis: null}),
        createDraft: () => ({source: '', savedSource: '', analysis: null}),
        loadDraft: async () => ({source: durableSource, savedSource: '', analysis: null}),
        updateDraft: async (source) => {
            updates.push(source);
            durableSource = source;
            return {source, savedSource: '', analysis: null};
        },
        discardDraft: async () => {
            durableSource = '';
            return {source: '', savedSource: '', analysis: null};
        },
        validateProgram: async () => ({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
        saveProgram: async (document) => document,
    };

    const first = mount(idleView(), {programDocuments: service});
    try {
        await flush();
        openPanel(first);
        clickTab(first, 'script');
        const editor = first.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(editor.value, 'output restored = input.value\n');
        editor.value = 'output latest = input.value\n';
        editor.dispatchEvent(new first.dom.window.Event('input', {bubbles: true}));
        await flush();
        assert.deepEqual(updates, ['output latest = input.value\n']);
    } finally {
        first.cleanup();
    }

    const second = mount(idleView(), {programDocuments: service});
    try {
        await flush();
        openPanel(second);
        clickTab(second, 'script');
        const editor = second.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(editor.value, 'output latest = input.value\n');
        assert.ok(second.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));
    } finally {
        second.cleanup();
    }
});

test('late Untitled hydration never overwrites source typed after mount', async () => {
    let release!: (document: ProgramDocumentState) => void;
    const load = new Promise<ProgramDocumentState>((resolve) => {release = resolve;});
    let durableSource = '';
    const service: ProgramDocumentService = {
        available: true,
        openProgram: async (name) => ({automationName: name, source: '', savedSource: '', revision: 'rev-1', analysis: null}),
        createDraft: () => ({source: '', savedSource: '', analysis: null}),
        loadDraft: async () => await load,
        updateDraft: async (source) => {
            durableSource = source;
            return {source, savedSource: '', analysis: null};
        },
        discardDraft: async () => ({source: '', savedSource: '', analysis: null}),
        validateProgram: async () => ({sourceHash: 'sha256:test' as const, executable: true, diagnostics: []}),
        saveProgram: async (document) => document,
    };
    const fixture = mount(idleView(), {programDocuments: service});
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        editor.value = 'output user = input.value\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        release({source: 'output stale = input.value\n', savedSource: '', analysis: null});
        await flush();
        assert.equal(editor.value, 'output user = input.value\n');
        assert.equal(durableSource, 'output user = input.value\n');
    } finally {
        fixture.cleanup();
    }
});

test('a late Script Save completion preserves source typed after the save request', async () => {
    const pending = deferred<ProgramDocumentState>();
    const submitted: {value: ProgramDocumentState | null} = {value: null};
    const service = memoryProgramService({
        saveProgram: (document) => {
            submitted.value = document;
            return pending.promise;
        },
    });
    const fixture = mount(libraryView(), {programDocuments: service});
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        openAutomationFromQuickOpen(fixture);
        await flush();
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        const sourceA = 'output saved = input.a\n';
        const sourceB = 'output newer = input.b\n';
        editor.value = sourceA;
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        pressSave(fixture, editor);
        const submittedDocument = submitted.value;
        assert.ok(submittedDocument);
        assert.equal(submittedDocument.source, sourceA);

        editor.value = sourceB;
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        pending.resolve({
            ...submittedDocument,
            source: sourceA,
            savedSource: sourceA,
            revision: 'rev-2',
            analysis: null,
        });
        await flush();

        assert.equal(editor.value, sourceB, 'Save(A) completion must not replace local source B');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'),
            'newer source remains dirty relative to newly persisted source A');
    } finally {
        fixture.cleanup();
    }
});

test('Script Problems and inline diagnostics use only authoritative ProgramAnalysis', async () => {
    const probe = scriptContextProbe();
    const languageService = {
        analyze: async () => ({
            diagnostics: [{severity: 'error' as const, message: 'local Tree-sitter diagnostic'}],
            symbols: [],
            folds: [],
            definitionAt: () => null,
            referencesAt: () => [],
            renameAt: () => [],
            selectionRangesAt: () => [],
            breadcrumbsAt: () => [],
            completionsAt: () => [],
        }),
        dispose: () => undefined,
    };
    let validationCount = 0;
    const service = memoryProgramService({
        validateProgram: async () => {
            validationCount += 1;
            return validationCount === 1
                ? {sourceHash: 'sha256:clean', executable: true, diagnostics: []}
                : {
                    sourceHash: 'sha256:backend-error',
                    executable: false,
                    diagnostics: [{severity: 'error', message: 'backend authoritative diagnostic'}],
                };
        },
    });
    const fixture = mount(libraryView(), {
        programDocuments: service,
        languageService: Promise.resolve(languageService),
        pages: probe.pages,
    });
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        openAutomationFromQuickOpen(fixture);
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 380));
        await flush();

        clickAction(fixture, 'editor-problems');
        assert.equal(fixture.shadow.querySelector('.rpa-editor-auxiliary-title')?.textContent, 'Problems · 0');
        assert.match(fixture.shadow.querySelector('.rpa-editor-auxiliary-body')?.textContent ?? '', /No problems in this buffer/u);
        assert.equal(fixture.shadow.textContent.includes('local Tree-sitter diagnostic'), false,
            'Tree-sitter diagnostics do not participate in Script validity');
        assert.equal(probe.current().script?.analysis?.executable, true);

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        editor.value = 'backend-error';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        await new Promise((resolve) => setTimeout(resolve, 380));
        await flush();

        assert.equal(probe.current().script?.analysis?.sourceHash, 'sha256:backend-error');
        assert.equal(fixture.shadow.querySelector('.rpa-editor-auxiliary-title')?.textContent, 'Problems · 1');
        assert.match(fixture.shadow.querySelector('.rpa-editor-auxiliary-body')?.textContent ?? '', /backend authoritative diagnostic/u);
        assert.match(fixture.shadow.querySelector('.rpa-editor-global-diagnostics')?.textContent ?? '', /backend authoritative diagnostic/u,
            'the same authoritative diagnostic is rendered inline');
        assert.equal(fixture.shadow.textContent.includes('local Tree-sitter diagnostic'), false);
    } finally {
        fixture.cleanup();
    }
});

test('a late explicit Script validation never attaches source A diagnostics to edited source B', async () => {
    const validation = deferred<Awaited<ReturnType<ProgramDocumentService['validateProgram']>>>();
    const probe = scriptContextProbe();
    const service = memoryProgramService({validateProgram: () => validation.promise});
    const fixture = mount(libraryView(), {programDocuments: service, pages: probe.pages});
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        openAutomationFromQuickOpen(fixture);
        await flush();
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        editor.value = 'output error = input.a\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        probe.current().actions.validateScript();
        editor.value = 'output clean = input.b\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));

        validation.resolve({sourceHash: 'sha256:source-a', executable: false, diagnostics: [{severity: 'error', message: 'A-only diagnostic', line: 1, column: 1}]});
        await flush();
        const current = probe.current().script;
        assert.ok(current);
        assert.equal(current.source, 'output clean = input.b\n');
        assert.equal(current.analysis, null, 'stale validation result is discarded');
    } finally {
        fixture.cleanup();
    }
});

test('a late Script Reload completion cannot discard edits made after Reload was requested', async () => {
    const reload = deferred<ProgramDocumentState>();
    const probe = scriptContextProbe();
    let openCount = 0;
    const service = memoryProgramService({
        openProgram: (name) => {
            openCount += 1;
            if (openCount === 1) {
                return Promise.resolve({
                    automationName: name,
                    source: 'output persisted = input.old\n',
                    savedSource: 'output persisted = input.old\n',
                    revision: 'rev-1',
                    analysis: null,
                });
            }
            return reload.promise;
        },
    });
    const fixture = mount(libraryView(), {programDocuments: service, pages: probe.pages});
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        openAutomationFromQuickOpen(fixture);
        await flush();
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        probe.current().actions.reloadScript();
        editor.value = 'output post_reload_edit = input.new\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        reload.resolve({
            automationName: 'Submit weekly report',
            source: 'output persisted = input.server\n',
            savedSource: 'output persisted = input.server\n',
            revision: 'rev-2',
            analysis: null,
        });
        await flush();

        assert.equal(editor.value, 'output post_reload_edit = input.new\n');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-dirty'));
        assert.equal(probe.current().scriptBusy, null);
    } finally {
        fixture.cleanup();
    }
});

test('out-of-order Automation opens keep the newest requested Script', async () => {
    const openA = deferred<ProgramDocumentState>();
    const openB = deferred<ProgramDocumentState>();
    const service = memoryProgramService({
        openProgram: (name) => name === 'Automation A' ? openA.promise : openB.promise,
    });
    const base = libraryView();
    const view = {
        ...base,
        librarySummary: {
            ...base.librarySummary,
            automations: [
                {name: 'Automation A', description: 'First'},
                {name: 'Automation B', description: 'Second'},
            ],
        },
    };
    const fixture = mount(view, {programDocuments: service});
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        openNamedAutomation(fixture, 'Automation A');
        openNamedAutomation(fixture, 'Automation B');
        openB.resolve({automationName: 'Automation B', source: 'output b = input.b\n', savedSource: 'output b = input.b\n', revision: 'b', analysis: null});
        await flush();
        assert.equal((fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement).value, 'output b = input.b\n');

        openA.resolve({automationName: 'Automation A', source: 'output a = input.a\n', savedSource: 'output a = input.a\n', revision: 'a', analysis: null});
        await flush();
        assert.equal((fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement).value, 'output b = input.b\n',
            'late Open(A) must not overwrite already accepted Open(B)');
        assert.match(tabLabels(fixture)[0] ?? '', /Automation B/);
    } finally {
        fixture.cleanup();
    }
});

test('a late cross-Automation Reveal completion cannot replace source edited after reveal started', async () => {
    const revealLoad = deferred<ProgramDocumentState>();
    const probe = scriptContextProbe();
    const service = memoryProgramService({openProgram: () => revealLoad.promise});
    const fixture = mount(idleView(), {programDocuments: service, pages: probe.pages});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        probe.current().actions.revealScriptLocation({line: 1, column: 1, endLine: 1, endColumn: 4}, 'Other Automation');
        editor.value = 'output local = input.new\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        revealLoad.resolve({
            automationName: 'Other Automation',
            source: 'output remote = input.old\n',
            savedSource: 'output remote = input.old\n',
            revision: 'remote',
            analysis: null,
        });
        await flush();

        assert.equal(editor.value, 'output local = input.new\n');
        assert.equal(probe.current().script?.automationName, undefined);
        assert.equal(probe.current().scriptBusy, null);
    } finally {
        fixture.cleanup();
    }
});

test('empty Script editor displays a non-intrusive placeholder that disappears when typing', async () => {
    const service = memoryProgramService();
    const fixture = mount(idleView(), {programDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        clickTab(fixture, 'script');
        const placeholderNode = fixture.shadow.querySelector<HTMLElement>('.cm-placeholder');
        assert.ok(placeholderNode, 'empty Script editor renders CodeMirror placeholder');
        assert.match(placeholderNode.textContent, /Build mode/u);

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="script-source"]') as HTMLTextAreaElement;
        assert.equal(editor.classList.contains('cm-lineWrapping'), true, 'CodeMirror wraps placeholder and long lines cleanly');
        assert.equal(editor.value, '', 'placeholder does not pollute document value');
        editor.value = 'output ok = true\n';
        editor.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        assert.equal(fixture.shadow.querySelector('.cm-placeholder'), null, 'placeholder disappears once source has text');
    } finally {
        fixture.cleanup();
    }
});
