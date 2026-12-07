import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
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
} from "../../shell/__tests__/harness";
import type { WorkspaceProductView } from "../../contracts/product";
import type {WorkbenchDocumentService, WorkbenchResourceDocument} from "../../shell/workbenchDocuments";
import {createRpaLanguageService} from '../../editor/rpaLanguageService';
import {EMPTY_WORKBENCH_PRESENTATION, type WorkbenchPresentationPreferences} from '../../shell/presentation';
import {productFailed, productFault} from '@rpa/shared/product';

const runtimeWasm = fileURLToPath(new URL('../../../node_modules/web-tree-sitter/web-tree-sitter.wasm', import.meta.url));
const languageWasm = new URL('../../../../../../app/agent/tree-sitter-rpa-dsl/tree-sitter-rpa-dsl.wasm', import.meta.url);

const chatSummary = (chatId: string, title = 'Chat') => ({chatId, title, updatedAt: 1, lastSeq: 0});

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

const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((complete, fail) => {resolve = complete; reject = fail;});
    return {promise, resolve, reject};
};

const procedureDocument = (overrides: Partial<WorkbenchResourceDocument> = {}): WorkbenchResourceDocument => ({
    documentId: 'resource-doc-race',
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
    ...overrides,
});

const resourceService = (initial: WorkbenchResourceDocument, calls: string[]): WorkbenchDocumentService => {
    let document = initial;
    const chat = {chatId: 'chat-1', title: 'Chat', blocks: [] as const};
    const emptyRun = {runId: 'run-unused', automation: {id: 'unused', revision: 'r0'}, status: 'completed' as const, startedAt: 1};
    return {
        snapshot: async () => ({workspace: 'ws', modelConfigured: true, defaultChatId: 'chat-1', chats: [chatSummary('chat-1')], activeTurns: [], runs: []}),
        openChat: async () => chat,
        createChat: async () => chat,
        renameChat: async () => chat,
        archiveChat: async () => false,
        getChat: async () => chat,
        chatEvents: async (_chatId, afterSeq) => ({
            chatId: chat.chatId, afterSeq, lastSeq: afterSeq, title: chat.title,
            updatedAt: 1, activeBranchId: 'main', status: 'unchanged',
            branchUpserts: [], turnUpserts: [], blockUpserts: [],
        }),
        appendUserMessage: async () => ({chat, turnId: 'turn-1'}),
        amendChatTurn: async () => ({ok: false as const, reason: 'no_active_turn' as const}),
        pauseChatTurn: async () => null,
        resumeChatTurn: async () => null,
        stopChatTurn: async () => null,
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
        renameResource: async (_documentId, newName) => {calls.push(`rename:${newName}`); document = {...document, name: newName}; return {ok: true, document, referencesChanged: 0, artifactsChanged: 1, changes: []};},
        reloadResource: async () => {calls.push('reload'); document = {...document, dirty: false}; return document;},
        closeResource: async (_documentId, discardChanges) => {
            calls.push(discardChanges ? 'close:discard' : 'close');
            return {ok: true};
        },
        revealEntity: async () => ({status: 'unresolved', entity: {label: 'unused', resolvable: false}}),
        startRun: async () => ({status: 'started', run: emptyRun}),
        startRunSource: async () => ({status: 'started', run: emptyRun}),
        getRun: async () => null,
        runHistory: async () => ({items: []}),
        runEvents: async () => [],
        pauseRun: async () => unsupportedRunResult(),
        resumeRun: async () => unsupportedRunResult(),
        stepIntoRun: async () => unsupportedRunResult(),
        stepOverRun: async () => unsupportedRunResult(),
        stepOutRun: async () => unsupportedRunResult(),
        approveRun: async () => unsupportedRunResult(),
        denyRun: async () => unsupportedRunResult(),
        restartRun: async () => unsupportedRunResult(),
        stopRun: async () => unsupportedRunResult(),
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
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Ensure login']);
    } finally {
        fixture.cleanup();
    }
});

test('tab Close Others keeps the selected resource and pinned core documents', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="recovery:Renew session"]') as HTMLButtonElement).click();
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Ensure login', 'Renew session']);

        const keep = fixture.shadow.querySelector('[data-rpa-product-tab="resource:procedure:Ensure login"]') as HTMLElement;
        keep.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 40, clientY: 30}));
        const menu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        const closeOthers = Array.from(menu.querySelectorAll('button')).find((button) => button.textContent === 'Close Others') as HTMLButtonElement;
        assert.ok(closeOthers);
        assert.equal(closeOthers.disabled, false);
        closeOthers.click();

        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Ensure login']);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="resource:procedure:Ensure login"].rpa-tab--active'));
    } finally {
        fixture.cleanup();
    }
});

test('tab preference store restores resource order and pin without resurrecting the resource', async () => {
    const resourceId = 'resource:procedure:Ensure login';
    let persisted: WorkbenchPresentationPreferences = {
        ...EMPTY_WORKBENCH_PRESENTATION,
        tabs: {order: ['script', resourceId, 'chat'], pinned: [resourceId]},
    };
    const store = {
        read: async () => persisted,
        write: async (preferences: typeof persisted) => {persisted = preferences;},
    };

    const first = mount(libraryView(), {presentation: store});
    try {
        await flush();
        assert.deepEqual(tabLabels(first), ['Script · Untitled', 'Chat'], 'stored presentation state does not reopen a Resource');
        openPanel(first);
        openPalette(first);
        (first.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        assert.deepEqual(tabLabels(first), ['Script · Untitled', 'Ensure login', 'Chat']);
        assert.equal(first.shadow.querySelector(`[data-rpa-product-tab-pin="${resourceId}"]`)?.getAttribute('aria-pressed'), 'true');
        (first.shadow.querySelector(`[data-rpa-product-tab-pin="${resourceId}"]`) as HTMLButtonElement).click();
        await flush();
        assert.deepEqual(persisted.tabs.pinned, []);
    } finally {
        first.cleanup();
    }

    const second = mount(libraryView(), {presentation: store});
    try {
        await flush();
        assert.deepEqual(tabLabels(second), ['Script · Untitled', 'Chat']);
        openPanel(second);
        openPalette(second);
        (second.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        assert.deepEqual(tabLabels(second), ['Script · Untitled', 'Ensure login', 'Chat'], 'reopened Resource returns to its persisted order');
        assert.equal(second.shadow.querySelector(`[data-rpa-product-tab-pin="${resourceId}"]`)?.getAttribute('aria-pressed'), 'false', 'updated unpin preference survives remount');
    } finally {
        second.cleanup();
    }
});

test('the palette filter narrows by title and Teach/Annotate stay reachable as authoring operations', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        openPalette(fixture);
        const filter = fixture.shadow.querySelector('[data-rpa-product-field="palette-filter"]') as HTMLInputElement;
        assert.equal(filter.placeholder, 'Search chats, resources, or runs…');
        typeInto(fixture, 'palette-filter', 'renew');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-palette-item="recovery:Renew session"]'));
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]'),
            null,
            'non-matching resources are filtered out',
        );
        typeInto(fixture, 'palette-filter', 'resource');
        for (const key of [
            'automation:Submit weekly report',
            'procedure:Ensure login',
            'recovery:Renew session',
            'demonstration:New vendor onboarding',
            'page_knowledge:orders',
        ]) {
            assert.ok(
                fixture.shadow.querySelector(`[data-rpa-product-palette-item="${key}"]`),
                `generic resource search keeps ${key} reachable`,
            );
        }
        typeInto(fixture, 'palette-filter', 'definitely-no-result');
        assert.equal(fixture.shadow.querySelector('.rpa-palette-empty')?.textContent, 'No matches');
        typeInto(fixture, 'palette-filter', '>');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-palette-item="command:teach-procedure"]'), 'Teach is a Command Palette action');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-palette-item="command:annotate-page"]'), 'Annotate is a Command Palette action');
    } finally {
        fixture.cleanup();
    }
});

test('Quick Open shows concise Commands below chats and resources by default and localizes palette labels', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        openPalette(fixture);
        assert.ok(
            fixture.shadow.querySelector('[data-rpa-palette-heading="commands"]'),
            'empty Quick Open shows a Commands heading for beginner discoverability',
        );
        for (const key of ['command:annotate-page', 'command:teach-procedure', 'command:settings']) {
            assert.ok(
                fixture.shadow.querySelector(`[data-rpa-product-palette-item="${key}"]`),
                `default Quick Open exposes ${key} without requiring > prefix`,
            );
        }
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

test('Demonstration Resource renders Replay pending and canonical failure feedback', () => {
    const pending = mount({
        ...libraryView(),
        libraryAction: {
            kind: 'demonstration',
            name: 'New vendor onboarding',
            operation: {status: 'pending'},
        },
    });
    try {
        openPanel(pending);
        openPalette(pending);
        (pending.shadow.querySelector('[data-rpa-product-palette-item="demonstration:New vendor onboarding"]') as HTMLButtonElement).click();
        const replay = pending.shadow.querySelector('[data-rpa-product-action="replay-demonstration"]') as HTMLButtonElement;
        assert.equal(replay.disabled, true, 'Replay stays visibly pending instead of accepting duplicate starts');
        assert.match(bodyText(pending), /Starting replay…/u);
    } finally {
        pending.cleanup();
    }

    const fault = productFault({
        code: 'ERR_BAD_ARGS',
        category: 'precondition',
        message: 'This demonstration does not apply to the current page.',
        owner: 'authoring',
        retryable: false,
        suggestedActions: [],
    });
    const failed = mount({
        ...libraryView(),
        libraryAction: {
            kind: 'demonstration',
            name: 'New vendor onboarding',
            operation: productFailed(fault),
        },
    });
    try {
        openPanel(failed);
        openPalette(failed);
        (failed.shadow.querySelector('[data-rpa-product-palette-item="demonstration:New vendor onboarding"]') as HTMLButtonElement).click();
        assert.match(bodyText(failed), /This demonstration does not apply to the current page\./u);
    } finally {
        failed.cleanup();
    }
});

test('reopened Recovery renders trigger, original action and retry policy above its DSL source', async () => {
    const calls: string[] = [];
    const recovery = {
        ...procedureDocument({
            kind: 'recovery',
            name: 'Renew session',
            title: 'Renew session',
            draftSource: 'click entity.session.refresh',
        }),
        recovery: {
            errorState: 'Order Intake',
            condition: {kind: 'text_visible', value: 'Session expired'},
            originalAction: 'select',
            retryOriginal: false,
        },
    } as unknown as WorkbenchResourceDocument;
    const fixture = mount(libraryView(), {workbenchDocuments: resourceService(recovery, calls)});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="recovery:Renew session"]') as HTMLButtonElement).click();
        await flush();

        const text = bodyText(fixture);
        assert.match(text, /Error state\s*Order Intake/);
        assert.match(text, /Condition\s*Text visible: Session expired/);
        assert.match(text, /Original action\s*Select/);
        assert.match(text, /After recovery\s*Do not retry original action/);
        assert.match(text, /click entity\.session\.refresh/);
        for (const internal of ['browser.select_option', 'entityExists', 'matchRules', 'profileName']) {
            assert.equal(text.includes(internal), false, `Recovery resource must not expose ${internal}`);
        }
    } finally {
        fixture.cleanup();
    }
});

test('resource actions pause while another activity owns the workspace', () => {
    const busy: WorkspaceProductView = {
        ...libraryView('agent'),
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
        assert.equal(fixture.shadow.querySelector('.rpa-resource-editor-kind')?.textContent, 'Procedure');
        assert.equal(fixture.shadow.querySelector('.rpa-resource-editor-title')?.textContent, 'Ensure login',
            'Procedure keeps a strong in-document identity even when the tab label is constrained');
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

test('a Resource save conflict exposes a reachable Reload from disk recovery and reconciles the editor', async () => {
    const calls: string[] = [];
    const initial = procedureDocument();
    const conflictSource = 'output ready = input.local';
    const remoteSource = 'output ready = input.remote';
    const base = resourceService(initial, calls);
    const service: WorkbenchDocumentService = {
        ...base,
        saveResource: async () => {
            calls.push('save');
            return {
                ok: false,
                code: 'ERR_RESOURCE_CONFLICT',
                document: procedureDocument({
                    draftSource: conflictSource,
                    dirty: true,
                    saveConflict: {expectedRevision: 'rev-1', actualRevision: 'rev-2'},
                }),
            };
        },
        reloadResource: async () => {
            calls.push('reload');
            return procedureDocument({
                persistedRevision: 'rev-2',
                draftSource: remoteSource,
                dirty: false,
                saveConflict: null,
            });
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();

        typeInto(fixture, 'resource-source', conflictSource);
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 's', ctrlKey: true, bubbles: true, cancelable: true,
        }));
        await flush();

        assert.match(bodyText(fixture), /changed on disk.*Reload before saving/u);
        const reload = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="reload-resource"]');
        assert.ok(reload, 'a save conflict must expose the recovery action named by its error message');
        assert.equal(reload.getAttribute('aria-label'), 'Reload from disk');
        reload.click();
        await flush();

        assert.equal(editor.value, remoteSource, 'Reload reconciles the persistent editor to the external revision');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-tab="resource:procedure:Ensure login"] .rpa-tab-dirty'), null);
        assert.equal(
            fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="reload-resource"]')?.hidden,
            true,
            'the conflict-only recovery action is hidden once reconciliation succeeds',
        );
        assert.ok(calls.includes('reload'));
    } finally {
        fixture.cleanup();
    }
});

test('resource rename preserves the persistent editor while migrating tab identity and later editor actions', async () => {
    const calls: string[] = [];
    let persisted: WorkbenchPresentationPreferences = {
        ...EMPTY_WORKBENCH_PRESENTATION,
        tabs: {order: ['script', 'chat'], pinned: []},
    };
    const store = {
        read: async () => persisted,
        write: async (preferences: typeof persisted) => {persisted = preferences;},
    };
    const service = resourceService({
        documentId: 'resource-doc-rename',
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
    const fixture = mount(libraryView(), {workbenchDocuments: service, presentation: store});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();
        const oldId = 'resource:procedure:Ensure login';
        const newId = 'resource:procedure:sign-in';
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        editor.setSelectionRange(7, 12);
        (fixture.shadow.querySelector(`[data-rpa-product-tab-pin="${oldId}"]`) as HTMLButtonElement).click();
        await flush();
        clickAction(fixture, 'rename-resource');
        const rename = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="resource-rename"]');
        assert.ok(rename, 'Rename uses a document-local input instead of a browser prompt');
        rename.value = 'sign';
        rename.setSelectionRange(1, 3);
        rename.focus();
        fixture.handle.setWorkbenchSnapshot(await service.snapshot());
        await flush();
        const refreshedRename = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="resource-rename"]');
        assert.equal(refreshedRename, rename, 'Workbench refresh keeps the active Resource rename input mounted');
        assert.equal(refreshedRename.value, 'sign');
        assert.deepEqual([refreshedRename.selectionStart, refreshedRename.selectionEnd], [1, 3]);
        assert.equal(fixture.shadow.activeElement, rename);
        rename.value = 'sign-in';
        rename.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
        await flush();

        assert.deepEqual(calls, ['rename:sign-in']);
        assert.equal(fixture.shadow.querySelector(`[data-rpa-product-tab="${oldId}"]`), null);
        assert.ok(fixture.shadow.querySelector(`[data-rpa-product-tab="${newId}"]`));
        assert.equal(fixture.shadow.querySelector(`[data-rpa-product-tab-pin="${newId}"]`)?.getAttribute('aria-pressed'), 'true');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]'), editor, 'rename keeps the same CodeMirror/editor node');
        assert.equal(editor.selectionStart, 7);
        assert.equal(editor.selectionEnd, 12);
        assert.equal(persisted.tabs.order.includes(oldId), false);
        assert.equal(persisted.tabs.order.includes(newId), true);
        assert.deepEqual(persisted.tabs.pinned, [newId]);

        typeInto(fixture, 'resource-source', 'output ready = input.next');
        await new Promise((resolve) => setTimeout(resolve, 360));
        await flush();
        assert.deepEqual(calls, ['rename:sign-in', 'update:output ready = input.next', 'validate'],
            'persistent editor callbacks follow the migrated resource id after rename');
    } finally {
        fixture.cleanup();
    }
});

test('Procedure Rename edits the visible title and never exposes the canonical resource id', async () => {
    const calls: string[] = [];
    const service = resourceService(procedureDocument({
        documentId: 'resource-doc-display-title',
        name: 'procedure-order-form-procedure',
        title: 'order-form-procedure',
    }), calls);
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();

        clickAction(fixture, 'rename-resource');
        const rename = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="resource-rename"]');
        assert.ok(rename);
        assert.equal(rename.value, 'order-form-procedure');
        assert.equal(rename.getAttribute('aria-label'), 'New resource title');
        assert.notEqual(rename.value, 'procedure-order-form-procedure', 'canonical id is never editable product copy');
        const save = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="save-resource-rename"]');
        const cancel = fixture.shadow.querySelector<HTMLButtonElement>('[data-rpa-product-action="cancel-resource-rename"]');
        assert.equal(save?.getAttribute('aria-label'), 'Save rename');
        assert.equal(cancel?.getAttribute('aria-label'), 'Cancel rename');

        cancel.click();
        assert.deepEqual(calls, [], 'inspecting/cancelling Rename never mutates the resource');
    } finally {
        fixture.cleanup();
    }
});

test('Page Knowledge exposes the same local refactor rename control without becoming a text editor', async () => {
    const calls: string[] = [];
    const service = resourceService({
        documentId: 'resource-page-rename',
        kind: 'page_knowledge',
        name: 'orders',
        persistedRevision: 'rev-page',
        edit: {kind: 'annotate_required', reason: 'Edit this page knowledge with Annotate.'},
        inputs: [],
        outputs: [],
        pageKind: 'table',
        ruleCount: 2,
        bindingCount: 1,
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
        clickAction(fixture, 'rename-resource');
        const rename = fixture.shadow.querySelector<HTMLInputElement>('[data-rpa-product-field="resource-rename"]');
        assert.ok(rename);
        rename.value = 'purchase-orders';
        rename.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
        await flush();
        assert.deepEqual(calls, ['rename:purchase-orders']);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="resource:page_knowledge:purchase-orders"]'));
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]'), null);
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

test('Close Others never bypasses the dirty Resource save/discard decision', async () => {
    const calls: string[] = [];
    const service = resourceService({
        documentId: 'resource-doc-close-others',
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

        const chat = fixture.shadow.querySelector('[data-rpa-product-tab="chat"]') as HTMLElement;
        chat.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 30, clientY: 20}));
        const menu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        const closeOthers = Array.from(menu.querySelectorAll('button')).find((button) => button.textContent === 'Close Others') as HTMLButtonElement;
        closeOthers.click();
        await flush();

        assert.ok(fixture.shadow.querySelector('[data-rpa-product-unsaved-dialog]'));
        assert.equal(tabLabels(fixture).includes('Ensure login'), true, 'dirty tab remains until the user decides');
        assert.deepEqual(calls, []);

        clickAction(fixture, 'discard-close-resource');
        await flush();
        assert.equal(tabLabels(fixture).includes('Ensure login'), false);
        assert.deepEqual(calls, ['close:discard']);
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="chat"].rpa-tab--active'));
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

test('DSL Resource shares Script language navigation, rename and AST breadcrumbs', async () => {
    const calls: string[] = [];
    const source = 'let title = query page title\noutput result = title';
    const service = resourceService({
        documentId: 'resource-doc-language',
        kind: 'procedure',
        name: 'Ensure login',
        title: 'Ensure login',
        persistedRevision: 'rev-1',
        edit: {kind: 'dsl_source'},
        draftSource: source,
        inputs: [],
        outputs: ['result'],
        dirty: false,
        diagnostics: [],
        saveConflict: null,
    }, calls);
    const language = await createRpaLanguageService({runtimeWasm, languageWasm});
    const fixture = mount(libraryView(), {
        workbenchDocuments: service,
        languageService: Promise.resolve(language),
    });
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 120));

        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        const definitionOffset = source.indexOf('title');
        const referenceOffset = source.lastIndexOf('title');
        editor.setSelectionRange(referenceOffset + 1, referenceOffset + 1);

        assert.deepEqual(
            Array.from(fixture.shadow.querySelectorAll('[data-rpa-editor-breadcrumb="true"] .rpa-editor-breadcrumb-item')).map((node) => node.textContent),
            ['Program', 'output result'],
        );

        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'F12', bubbles: true, cancelable: true}));
        assert.deepEqual([editor.selectionStart, editor.selectionEnd], [definitionOffset, definitionOffset + 'title'.length]);

        editor.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'F2', bubbles: true, cancelable: true}));
        const rename = fixture.shadow.querySelector('[data-rpa-product-field="language-rename"]') as HTMLInputElement;
        assert.ok(rename);
        assert.equal(rename.value, 'title');
    } finally {
        fixture.cleanup();
        language.dispose();
    }
});

test('close while loading then reopen ignores the stale first Resource load', async () => {
    const firstOpen = deferred<WorkbenchResourceDocument>();
    const secondOpen = deferred<WorkbenchResourceDocument>();
    const calls: string[] = [];
    const base = resourceService(procedureDocument(), calls);
    let openCount = 0;
    const service: WorkbenchDocumentService = {
        ...base,
        openResource: () => {
            openCount += 1;
            return openCount === 1 ? firstOpen.promise : secondOpen.promise;
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        const id = 'resource:procedure:Ensure login';
        (fixture.shadow.querySelector(`[data-rpa-product-tab-close="${id}"]`) as HTMLButtonElement).click();
        assert.equal(fixture.shadow.querySelector(`[data-rpa-product-tab="${id}"]`), null, 'loading tab closes locally');

        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        secondOpen.resolve(procedureDocument({
            documentId: 'resource-doc-second',
            draftSource: 'output second = input.value',
        }));
        await flush();
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        assert.equal(editor.value, 'output second = input.value');
        typeInto(fixture, 'resource-source', 'output latest = input.value');

        firstOpen.resolve(procedureDocument({
            documentId: 'resource-doc-first',
            draftSource: 'output stale = input.value',
        }));
        await flush();
        assert.equal(editor.value, 'output latest = input.value', 'first load cannot overwrite the reopened Resource draft');
        assert.equal(openCount, 2);
    } finally {
        fixture.cleanup();
    }
});

test('a clean Resource edited while close is pending is reattached instead of losing the new draft', async () => {
    const close = deferred<{ok: true}>();
    const calls: string[] = [];
    const initial = procedureDocument({documentId: 'resource-doc-before-close'});
    const reopened = procedureDocument({documentId: 'resource-doc-after-close'});
    const base = resourceService(initial, calls);
    let openCount = 0;
    const updateIds: string[] = [];
    const service: WorkbenchDocumentService = {
        ...base,
        openResource: async () => {
            openCount += 1;
            return openCount === 1 ? initial : reopened;
        },
        closeResource: async () => await close.promise,
        updateResourceDraft: async (documentId, source) => {
            updateIds.push(documentId);
            return {
                ...(documentId === reopened.documentId ? reopened : initial),
                draftSource: source,
                dirty: true,
            };
        },
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();
        const id = 'resource:procedure:Ensure login';
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        (fixture.shadow.querySelector(`[data-rpa-product-tab-close="${id}"]`) as HTMLButtonElement).click();
        typeInto(fixture, 'resource-source', 'output edited_while_closing = input.value');
        close.resolve({ok: true});
        await flush();

        assert.ok(fixture.shadow.querySelector(`[data-rpa-product-tab="${id}"]`), 'new local edit cancels frontend close completion');
        assert.equal(editor.value, 'output edited_while_closing = input.value');
        assert.equal(openCount, 2, 'successful backend close is followed by a Resource re-open');
        assert.deepEqual(updateIds, ['resource-doc-after-close'], 'new draft is attached to the new backend document handle');
        assert.ok(fixture.shadow.querySelector(`[data-rpa-product-tab="${id}"] .rpa-tab-dirty`));
    } finally {
        fixture.cleanup();
    }
});

test('a Resource rename completion preserves source edited after rename was requested', async () => {
    const rename = deferred<Awaited<ReturnType<WorkbenchDocumentService['renameResource']>>>();
    const calls: string[] = [];
    const initial = procedureDocument({documentId: 'resource-doc-rename-race'});
    const base = resourceService(initial, calls);
    const service: WorkbenchDocumentService = {
        ...base,
        renameResource: async () => await rename.promise,
    };
    const fixture = mount(libraryView(), {workbenchDocuments: service});
    try {
        await flush();
        openPanel(fixture);
        openPalette(fixture);
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="procedure:Ensure login"]') as HTMLButtonElement).click();
        await flush();
        const oldId = 'resource:procedure:Ensure login';
        const newId = 'resource:procedure:sign-in';
        const editor = fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]') as HTMLTextAreaElement;
        clickAction(fixture, 'rename-resource');
        const input = fixture.shadow.querySelector('[data-rpa-product-field="resource-rename"]') as HTMLInputElement;
        input.value = 'sign-in';
        input.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
        typeInto(fixture, 'resource-source', 'output local_after_rename = input.value');

        rename.resolve({
            ok: true,
            document: procedureDocument({
                documentId: initial.documentId,
                name: 'sign-in',
                title: 'sign-in',
                draftSource: initial.draftSource,
            }),
            referencesChanged: 1,
            artifactsChanged: 1,
            changes: [],
        });
        await flush();

        assert.equal(fixture.shadow.querySelector(`[data-rpa-product-tab="${oldId}"]`), null);
        assert.ok(fixture.shadow.querySelector(`[data-rpa-product-tab="${newId}"]`));
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-field="resource-source"]'), editor, 'rename keeps the persistent editor node');
        assert.equal(editor.value, 'output local_after_rename = input.value', 'rename result cannot overwrite later local source');
        assert.ok(fixture.shadow.querySelector(`[data-rpa-product-tab="${newId}"] .rpa-tab-dirty`));
    } finally {
        fixture.cleanup();
    }
});
