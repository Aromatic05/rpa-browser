/**
 * Script document (AgentProductUI §5-§6): the editor host for the canonical
 * Automation DSL Source. It renders the `ProgramDocumentState` buffer from the
 * `ProgramDocumentService` contract — editing, dirty/saved state, diagnostics
 * and explicit Save / Test Run. Backend loading is wired later by the
 * hypervisor; until then the tab shows the minimal empty editor state (never
 * a welcome page, spec §19.1).
 */
import { uiText } from '../../shared/ui_locale.js';
import {
    button,
    el,
    emptyState,
    fieldLabel,
    hint,
    isMutationDisabled,
    muted,
    statusLine,
} from '../components/common.js';
import { isActiveActivity } from '../model/projection.js';
import type { DocumentContext } from './context.js';

const isValidAutomationName = (value: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.trim());

const renderEmpty = (root: HTMLElement, ctx: DocumentContext): void => {
    const empty = el('div', 'rpa-script-empty');
    empty.dataset.rpaProductBlock = 'script-empty';
    empty.append(emptyState('No automation open.'));
    const automations = ctx.view.librarySummary.automations;
    if (automations.length > 0) {
        empty.append(fieldLabel(uiText('Open an automation')));
        const list = el('div', 'rpa-script-open-list');
        for (const automation of automations) {
            const open = button(automation.name, () => { ctx.actions.openAutomation(automation.name); }, 'ghost', {
                dataAction: 'open-automation',
                ariaLabel: `Open ${automation.name}`,
            });
            open.classList.add('rpa-script-open-item');
            list.append(open);
        }
        empty.append(list);
    }
    if (ctx.programDocuments.available) {
        empty.append(
            button('New automation draft', () => { ctx.actions.createDraft(); }, 'ghost', {
                dataAction: 'new-draft',
                ariaLabel: 'New automation draft',
            }),
        );
    }
    root.append(empty);
};

const renderDiagnostics = (ctx: DocumentContext): HTMLElement | null => {
    const script = ctx.script;
    if (!script || script.diagnostics.length === 0) {
        return null;
    }
    const list = el('ul', 'rpa-diagnostics');
    list.setAttribute('role', 'list');
    for (const diagnostic of script.diagnostics) {
        const position = diagnostic.line !== undefined
            ? `${String(diagnostic.line)}${diagnostic.column !== undefined ? `:${String(diagnostic.column)}` : ''} · `
            : '';
        const item = el('li', `rpa-diagnostic rpa-diagnostic--${diagnostic.severity}`, [
            `${position}${diagnostic.message}`,
        ]);
        list.append(item);
    }
    return list;
};

const renderEditor = (root: HTMLElement, ctx: DocumentContext): void => {
    const script = ctx.script;
    if (!script) {
        return;
    }
    // Local mirrors of the buffer state so Save/Test Run enablement tracks
    // keystrokes without re-rendering (and de-focusing) the editor. The
    // document context object is a render-time snapshot, so the current source
    // is tracked locally and mirrored into the shell via `editScriptSource`.
    const savedSource = script.savedSource;
    let currentSource = script.source;
    let currentName = script.automationName ?? ctx.ui.automationName;
    const dirty = (): boolean => currentSource !== savedSource;
    const wrap = el('div', 'rpa-script-editor');
    wrap.dataset.rpaProductBlock = 'script-editor';

    const headerRow = el('div', 'rpa-script-header');
    headerRow.append(el('span', 'rpa-script-name', [script.automationName ?? uiText('Untitled draft')]));
    if (script.revision !== undefined) {
        headerRow.append(muted(uiText(`Revision: ${script.revision}`)));
    }
    if (dirty()) {
        headerRow.append(statusLine('●', 'Unsaved changes', 'warning'));
    } else if (script.automationName) {
        headerRow.append(statusLine('✓', 'Saved', 'muted'));
    }
    wrap.append(headerRow);

    const editor = window.document.createElement('textarea');
    editor.className = 'rpa-script-source';
    editor.dataset.rpaProductField = 'script-source';
    editor.setAttribute('aria-label', uiText('Automation source'));
    editor.spellcheck = false;
    editor.value = script.source;
    wrap.append(editor);

    const diagnostics = renderDiagnostics(ctx);
    if (diagnostics) {
        wrap.append(diagnostics);
    } else if (script.compileState === 'valid') {
        wrap.append(statusLine('✓', 'Validation passed', 'success'));
    }
    if (ctx.scriptError) {
        const errorStrip = el('div', 'rpa-error-strip', [uiText(ctx.scriptError)]);
        errorStrip.dataset.rpaProductError = 'script';
        wrap.append(errorStrip);
    }

    let nameValidation: HTMLElement | null = null;
    if (script.automationName === undefined) {
        const nameField = el('div', 'rpa-block');
        nameField.append(fieldLabel(uiText('Automation name')));
        const nameInput = window.document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'rpa-input';
        nameInput.maxLength = 80;
        nameInput.value = ctx.ui.automationName;
        nameInput.dataset.rpaProductField = 'draft-name';
        nameInput.addEventListener('input', () => {
            ctx.ui.automationName = nameInput.value;
            currentName = nameInput.value;
            refreshActions();
            if (nameValidation) {
                nameValidation.hidden = isValidAutomationName(nameInput.value) || nameInput.value.length === 0;
            }
        });
        nameField.append(nameInput);
        nameValidation = hint(uiText('Use letters, numbers, dots, underscores, or hyphens; spaces are not allowed.'));
        nameValidation.hidden = true;
        nameField.append(nameValidation);
        wrap.append(nameField);
    }

    const actions = el('div', 'rpa-row');
    const saveButton = button(ctx.scriptBusy === 'saving' ? 'Saving…' : 'Save', () => { ctx.actions.saveScript(); }, 'primary', {
        dataAction: 'save-script',
        ariaLabel: 'Save automation',
    });
    const validateButton = button(
        ctx.scriptBusy === 'validating' ? 'Validating…' : 'Validate',
        () => { ctx.actions.validateScript(); },
        'ghost',
        { dataAction: 'validate-script', ariaLabel: 'Validate automation' },
    );
    actions.append(saveButton, validateButton);
    let reloadButton: HTMLButtonElement | null = null;
    let testRunButton: HTMLButtonElement | null = null;
    if (script.automationName) {
        // Reload discards unsaved edits by re-fetching the persisted source.
        reloadButton = button(
            ctx.scriptBusy === 'reloading' ? 'Reloading…' : 'Reload',
            () => { ctx.actions.reloadScript(); },
            'ghost',
            { dataAction: 'reload-script', ariaLabel: 'Reload automation' },
        );
        testRunButton = button('Test Run', () => { ctx.actions.runAutomation(script.automationName ?? ''); }, 'ghost', {
            dataAction: 'test-run',
            ariaLabel: 'Test run this automation',
        });
        actions.append(reloadButton, testRunButton);
    } else {
        actions.append(
            button('Discard draft', () => { ctx.actions.discardScriptDraft(); }, 'danger', {
                dataAction: 'discard-draft',
                ariaLabel: 'Discard draft',
            }),
        );
    }
    wrap.append(actions);

    const refreshActions = (): void => {
        const busy = ctx.scriptBusy !== null || isMutationDisabled(ctx);
        // A persisted automation already has a valid name; only drafts need a
        // fresh, validated one.
        const nameValid = script.automationName !== undefined || isValidAutomationName(currentName);
        saveButton.disabled = busy || !dirty() || !nameValid;
        validateButton.disabled = busy;
        if (reloadButton) {
            reloadButton.disabled = busy;
        }
        if (testRunButton) {
            testRunButton.disabled = busy || dirty() || isActiveActivity(ctx.view);
        }
    };
    editor.addEventListener('input', () => {
        currentSource = editor.value;
        ctx.actions.editScriptSource(editor.value);
        refreshActions();
    });
    refreshActions();
    root.append(wrap);
};

export const renderScriptDocument = (root: HTMLElement, ctx: DocumentContext): void => {
    root.dataset.rpaProductDocument = 'script';
    if (!ctx.script) {
        renderEmpty(root, ctx);
        return;
    }
    renderEditor(root, ctx);
};
