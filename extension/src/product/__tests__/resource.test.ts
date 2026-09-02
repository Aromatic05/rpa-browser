import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bodyText,
    clickAction,
    clickTab,
    flush,
    libraryView,
    mount,
    openPanel,
    runningTask,
    tabLabels,
    typeInto,
} from './harness.js';
import type { WorkspaceProductView } from '../model/contracts.js';
import type {WorkbenchDocumentService, WorkbenchResourceDocument} from '../model/workbenchDocuments.js';

const resourceService = (initial: WorkbenchResourceDocument, calls: string[]): WorkbenchDocumentService => {
    let document = initial;
    const chat = {chatId: 'chat-1', title: 'Chat', blocks: [] as const};
    const emptyRun = {runId: 'run-unused', automation: {id: 'unused', revision: 'r0'}, status: 'completed' as const, startedAt: 1};
    return {
        snapshot: async () => ({workspace: 'ws', modelConfigured: true, defaultChatId: 'chat-1', chats: ['chat-1'], activeTurns: [], runs: []}),
        openChat: async () => chat,
        getChat: async () => chat,
        appendUserMessage: async () => ({chat, turnId: 'turn-1'}),
        buildPropose: async () => ({proposalId: 'unused', chat, source: '', semanticChangeSummary: '', changed: false}),
        buildCommit: async () => chat,
        buildDiscard: async () => chat,
        openResource: async () => document,
        updateResourceDraft: async (_documentId, source) => {
            calls.push(`update:${source}`);
            document = {...document, draftSource: source, dirty: true};
            return document;
        },
        validateResource: async () => {calls.push('validate'); return document;},
        saveResource: async () => {calls.push('save'); document = {...document, persistedRevision: 'rev-2', dirty: false}; return {ok: true, document};},
        reloadResource: async () => {calls.push('reload'); document = {...document, dirty: false}; return document;},
        closeResource: async (_documentId, discardChanges) => {
            calls.push(discardChanges ? 'close:discard' : 'close');
            return {ok: true};
        },
        revealEntity: async () => ({status: 'unresolved', entity: {label: 'unused', resolvable: false}}),
        startRun: async () => ({status: 'started', run: emptyRun}),
        getRun: async () => null,
        runEvents: async () => [],
        pauseRun: async () => ({ok: false, run: null, reason: 'unsupported'}),
        resumeRun: async () => ({ok: false, run: null, reason: 'unsupported'}),
        stopRun: async () => ({ok: false, run: null, reason: 'unsupported'}),
    };
};

const openPalette = (fixture: ReturnType<typeof mount>): void => {
    clickAction(fixture, 'open-palette');
    assert.ok(fixture.shadow.querySelector('.rpa-palette'), 'Quick Open is a global overlay, not a document replacement');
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
        assert.deepEqual(tabLabels(fixture), ['Script', 'Chat', 'Ensure login']);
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
        typeInto(fixture, 'palette-filter', '>');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-palette-item="command:teach-procedure"]'), 'Teach is a Command Palette action');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-palette-item="command:annotate-page"]'), 'Annotate is a Command Palette action');
    } finally {
        fixture.cleanup();
    }
});

test('an unavailable resource projection says so instead of faking completeness', () => {
    const fixture = mount({ ...libraryView(), libraryUnavailable: true });
    try {
        openPanel(fixture);
        openPalette(fixture);
        assert.match(fixture.shadow.querySelector('.rpa-palette-notice')?.textContent ?? '', /Resource index unavailable/);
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
        const fields = fixture.shadow.querySelector('.rpa-resource-inspector-grid');
        assert.match(fields?.textContent ?? '', /Steps/);
        assert.match(fields?.textContent ?? '', /12/);
        clickAction(fixture, 'replay-demonstration');
        assert.deepEqual(fixture.calls.at(-1), { name: 'replayDemonstration', args: ['New vendor onboarding'] });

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
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="automation:Submit weekly report"]') as HTMLButtonElement).click();
        const run = fixture.shadow.querySelector('[data-rpa-product-action="run-automation"]') as HTMLButtonElement;
        assert.equal(run.disabled, true, 'Run is disabled while busy');
    } finally {
        fixture.cleanup();
    }
});

test('a reference document for a vanished asset says so truthfully', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="demonstration:New vendor onboarding"]') as HTMLButtonElement).click();
        assert.match(bodyText(fixture), /New vendor onboarding/);
        fixture.handle.setView({...libraryView(), librarySummary: {automations: [], procedures: [], recoveries: [], demonstrations: [], pageKnowledge: []}});
        clickTab(fixture, 'resource:demonstration:New vendor onboarding');
        assert.match(bodyText(fixture), /no longer available/);
    } finally {
        fixture.cleanup();
    }
});

test('DSL-backed Procedure continuously validates and saves through the editor shortcut without action-row buttons', async () => {
    const calls: string[] = [];
    const service = resourceService({
        documentId: 'resource-doc-1',
        kind: 'procedure',
        name: 'Ensure login',
        title: 'Ensure login',
        persistedRevision: 'rev-1',
        edit: {kind: 'dsl_source'},
        draftSource: 'output ready = input.ready',
        inputs: ['ready'],
        outputs: ['ready'],
        dirty: false,
        diagnostics: [],
        saveConflict: null,
    }, calls);
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        assert.ok(editor, 'Procedure exposes its DSL body as a source editor');
        assert.equal(editor.value, 'output ready = input.ready');

        typeInto(fixture, 'resource-source', 'output ready = input.next');
        assert.deepEqual(calls, [], 'typing stays in the local editor buffer');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="validate-resource"]'), null);
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="save-resource"]'), null);
        await new Promise((resolve) => setTimeout(resolve, 360));
        await flush();
        assert.deepEqual(calls, ['update:output ready = input.next', 'validate']);
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 's',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        }));
        await flush();
        assert.deepEqual(calls, [
            'update:output ready = input.next',
            'validate',
            'update:output ready = input.next',
            'save',
        ]);
        assert.match(bodyText(fixture), /rev rev-2/);
    } finally {
        fixture.cleanup();
    }
});

test('typed Page Knowledge stays Annotate-only and never becomes a text or JSON editor', async () => {
    const calls: string[] = [];
    const service = resourceService({
        documentId: 'resource-page-1',
        kind: 'page_knowledge',
        name: 'orders',
        persistedRevision: 'rev-page',
        edit: {kind: 'annotate_required', reason: 'Edit this page knowledge with Annotate.'},
        inputs: [],
        outputs: [],
        pageKind: 'table',
        urlPattern: 'https://example.test/orders*',
        ruleCount: 3,
        bindingCount: 2,
        dirty: false,
        diagnostics: [],
        saveConflict: null,
    }, calls);
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="page_knowledge:orders"]') as HTMLButtonElement).click();
        await flush();
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]'), null);
        assert.match(bodyText(fixture), /https:\/\/example\.test\/orders\*/);
        assert.match(bodyText(fixture), /Rules3/);
        assert.match(bodyText(fixture), /Bindings2/);
        clickAction(fixture, 'edit-page-knowledge');
        assert.deepEqual(fixture.calls.at(-1), {name: 'editPageKnowledge', args: [{profileName: 'orders'}]});
    } finally {
        fixture.cleanup();
    }
});

test('closing a dirty Procedure uses a modal Save / Don\'t Save / Cancel decision without losing the tab', async () => {
    const calls: string[] = [];
    const service = resourceService({
        documentId: 'resource-doc-close',
        kind: 'procedure',
        name: 'Ensure login',
        title: 'Ensure login',
        persistedRevision: 'rev-1',
        edit: {kind: 'dsl_source'},
        draftSource: 'output ready = input.ready',
        inputs: ['ready'],
        outputs: ['ready'],
        dirty: false,
        diagnostics: [],
        saveConflict: null,
    }, calls);
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();
        typeInto(fixture, 'resource-source', 'output ready = input.next');

        const close = fixture.shadow.querySelector('[data-rpa-product-tab-close="resource:procedure:Ensure login"]') as HTMLButtonElement;
        assert.ok(close);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="resource:procedure:Ensure login"] .rpa-tab-dirty'));
        close.click();
        await flush();
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-overlay-backdrop]'));
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-unsaved-dialog]'));
        assert.equal(tabLabels(fixture).includes('Ensure login'), true);
        assert.equal((fixture.shadow.activeElement as HTMLElement | null)?.dataset.rpaProductAction, 'save-close-resource');

        (fixture.shadow.querySelector('[data-rpa-product-overlay-backdrop]') as HTMLElement).dispatchEvent(
            new fixture.dom.window.MouseEvent('mousedown', {bubbles: true}),
        );
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-unsaved-dialog]'));

        clickAction(fixture, 'cancel-close-resource');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-unsaved-dialog]'), null);
        assert.equal(tabLabels(fixture).includes('Ensure login'), true);

        close.click();
        clickAction(fixture, 'discard-close-resource');
        await flush();
        assert.equal(tabLabels(fixture).includes('Ensure login'), false);
        assert.deepEqual(calls, ['close:discard']);
    } finally {
        fixture.cleanup();
    }
});

test('Save from the dirty-resource close dialog persists the editor buffer before closing', async () => {
    const calls: string[] = [];
    const service = resourceService({
        documentId: 'resource-doc-save-close',
        kind: 'procedure',
        name: 'Ensure login',
        title: 'Ensure login',
        persistedRevision: 'rev-1',
        edit: {kind: 'dsl_source'},
        draftSource: 'output ready = input.ready',
        inputs: ['ready'],
        outputs: ['ready'],
        dirty: false,
        diagnostics: [],
        saveConflict: null,
    }, calls);
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();
        typeInto(fixture, 'resource-source', 'output ready = input.next');
        (fixture.shadow.querySelector('[data-rpa-product-tab-close="resource:procedure:Ensure login"]') as HTMLButtonElement).click();
        clickAction(fixture, 'save-close-resource');
        await flush();
        assert.deepEqual(calls, ['update:output ready = input.next', 'save', 'close']);
        assert.equal(tabLabels(fixture).includes('Ensure login'), false);
    } finally {
        fixture.cleanup();
    }
});
