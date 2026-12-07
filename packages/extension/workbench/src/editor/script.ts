/** Script is the source editor itself. Runtime validation remains authoritative;
 * Tree-sitter supplies local CST/symbol features through the shared editor. The
 * document is a persistent view: the editor instance (and therefore the
 * textarea) is created once per Script document and only updated in place, so
 * cursor, selection, scroll and undo survive streaming/rerender/tab/collapse. */
import {t} from '../i18n/index.js';
import {el, isValidAutomationName, productIcon} from "../ui/common";
import {createSourceEditor, type SourceEditorCommand, type SourceEditorDiagnostic, type SourceEditorHandle} from "../shell/sourceEditor";
import {type ProgramDiagnostic, type ProgramDocumentState} from "../shell/programDocument";
import type {DocumentContext, DocumentView} from "../shell/context";

const editorDiagnostics = (diagnostics: readonly ProgramDiagnostic[]): readonly SourceEditorDiagnostic[] =>
    diagnostics.map((diagnostic) => ({
        severity: diagnostic.severity,
        message: diagnostic.message,
        ...(diagnostic.line === undefined ? {} : {line: diagnostic.line}),
        ...(diagnostic.column === undefined ? {} : {column: diagnostic.column}),
    }));

type BuildDiffLine = Readonly<{kind: 'context' | 'add' | 'remove'; text: string}>;

const buildDiffLines = (beforeSource: string, afterSource: string): readonly BuildDiffLine[] => {
    const before = beforeSource.split('\n');
    const after = afterSource.split('\n');
    const table = Array.from({length: before.length + 1}, () => new Uint32Array(after.length + 1));
    for (let left = before.length - 1; left >= 0; left -= 1) {
        for (let right = after.length - 1; right >= 0; right -= 1) {
            table[left][right] = before[left] === after[right]
                ? table[left + 1][right + 1] + 1
                : Math.max(table[left + 1][right], table[left][right + 1]);
        }
    }
    const rows: BuildDiffLine[] = [];
    let left = 0;
    let right = 0;
    while (left < before.length || right < after.length) {
        if (left < before.length && right < after.length && before[left] === after[right]) {
            rows.push({kind: 'context', text: before[left] ?? ''});
            left += 1;
            right += 1;
            continue;
        }
        if (right < after.length && (left >= before.length || table[left][right + 1] >= table[left + 1][right])) {
            rows.push({kind: 'add', text: after[right] ?? ''});
            right += 1;
            continue;
        }
        rows.push({kind: 'remove', text: before[left] ?? ''});
        left += 1;
    }
    return rows;
};

export const createScriptDocumentView = (ctx: DocumentContext): DocumentView => {
    const root = el('div', 'rpa-document-view');
    let editor: SourceEditorHandle | null = null;
    // Document identity is owned by the shell. A title/name change is metadata
    // on the same Script and must not destroy CodeMirror state.
    let editorEpoch = ctx.scriptDocumentEpoch;
    let latestContext = ctx;
    let buildDiffExpanded = false;
    const buildReview = el('section', 'rpa-build-review');
    buildReview.hidden = true;
    const buildReviewSummary = el('span', 'rpa-build-review-summary');
    const buildDiffAction = window.document.createElement('button');
    buildDiffAction.type = 'button';
    buildDiffAction.className = 'rpa-editor-action';
    buildDiffAction.dataset.rpaProductAction = 'review-build-diff';
    buildDiffAction.textContent = 'Diff';
    const buildRevealAction = window.document.createElement('button');
    buildRevealAction.type = 'button';
    buildRevealAction.className = 'rpa-editor-action';
    buildRevealAction.dataset.rpaProductAction = 'reveal-build-change';
    buildRevealAction.textContent = 'Reveal';
    const buildUndoAction = window.document.createElement('button');
    buildUndoAction.type = 'button';
    buildUndoAction.className = 'rpa-editor-action';
    buildUndoAction.dataset.rpaProductAction = 'undo-build-change';
    buildUndoAction.textContent = 'Undo';
    const buildReviewHeader = el('div', 'rpa-build-review-header', [
        productIcon('script'),
        buildReviewSummary,
        buildDiffAction,
        buildRevealAction,
        buildUndoAction,
    ]);
    const buildDiff = el('pre', 'rpa-build-diff');
    buildDiff.hidden = true;
    buildReview.append(buildReviewHeader, buildDiff);
    root.append(buildReview);

    const buildGenerating = el('div', 'rpa-build-generating');
    buildGenerating.dataset.rpaBuildGenerating = 'true';
    buildGenerating.setAttribute('role', 'status');
    buildGenerating.setAttribute('aria-live', 'polite');
    buildGenerating.hidden = true;
    const buildGeneratingSpinner = el('span', 'rpa-chat-tool-spinner');
    buildGeneratingSpinner.setAttribute('aria-hidden', 'true');
    const buildGeneratingText = el('span', 'rpa-build-generating-text', [t('editor.buildGenerating')]);
    buildGenerating.append(buildGeneratingSpinner, buildGeneratingText);

    buildDiffAction.addEventListener('click', () => {
        buildDiffExpanded = !buildDiffExpanded;
        buildDiff.hidden = !buildDiffExpanded;
        buildDiffAction.textContent = buildDiffExpanded ? 'Hide Diff' : 'Diff';
    });
    buildRevealAction.addEventListener('click', () => {
        const review = latestContext.scriptBuild;
        if (!review) {return;}
        const lineText = review.appliedSource.split('\n')[review.firstChangedLine - 1] ?? '';
        latestContext.actions.revealScriptLocation({
            line: review.firstChangedLine,
            column: 1,
            endLine: review.firstChangedLine,
            endColumn: Math.max(2, lineText.length + 1),
        }, latestContext.script?.automationName);
    });
    buildUndoAction.addEventListener('click', () => {latestContext.actions.undoBuildChange();});

    const saveAs = el('div', 'rpa-script-save-as');
    saveAs.hidden = true;
    const saveAsLabel = el('span', 'rpa-script-save-as-label', ['Save as Automation']);
    const saveAsInput = window.document.createElement('input');
    saveAsInput.type = 'text';
    saveAsInput.className = 'rpa-script-save-as-input';
    saveAsInput.maxLength = 80;
    saveAsInput.placeholder = 'Automation name';
    saveAsInput.setAttribute('aria-label', 'Automation name');
    saveAsInput.dataset.rpaProductField = 'script-save-name';
    const saveAsValidation = el('span', 'rpa-script-save-as-validation', [
        'Use letters, numbers, dots, underscores, or hyphens; spaces are not allowed.',
    ]);
    saveAsValidation.hidden = true;
    const saveAsActions = el('div', 'rpa-script-save-as-actions');
    const saveAsConfirm = window.document.createElement('button');
    saveAsConfirm.type = 'button';
    saveAsConfirm.className = 'rpa-editor-action';
    saveAsConfirm.dataset.rpaProductAction = 'confirm-save-script-as';
    saveAsConfirm.setAttribute('aria-label', 'Save Script As');
    saveAsConfirm.append(productIcon('check'));
    const saveAsCancel = window.document.createElement('button');
    saveAsCancel.type = 'button';
    saveAsCancel.className = 'rpa-editor-action';
    saveAsCancel.dataset.rpaProductAction = 'cancel-save-script-as';
    saveAsCancel.setAttribute('aria-label', 'Cancel Save As');
    saveAsCancel.append(productIcon('close'));
    saveAsActions.append(saveAsConfirm, saveAsCancel);
    saveAs.append(saveAsLabel, saveAsInput, saveAsValidation, saveAsActions);

    const closeSaveAs = (): void => {
        saveAs.hidden = true;
        saveAsValidation.hidden = true;
    };
    const syncSaveAsValidation = (): boolean => {
        const valid = isValidAutomationName(saveAsInput.value);
        saveAsValidation.hidden = valid || saveAsInput.value.length === 0;
        saveAsConfirm.disabled = !valid || latestContext.scriptBusy !== null;
        return valid;
    };
    const commitSaveAs = (): void => {
        if (!syncSaveAsValidation()) {return;}
        const name = saveAsInput.value.trim();
        closeSaveAs();
        editor?.setNotice('Saving…', 'info');
        latestContext.actions.saveScript(name);
    };
    const openSaveAs = (): void => {
        if (latestContext.script === null || latestContext.scriptBusy !== null) {return;}
        saveAsInput.value = '';
        saveAs.hidden = false;
        syncSaveAsValidation();
        queueMicrotask(() => {saveAsInput.focus();});
    };
    saveAsInput.addEventListener('input', syncSaveAsValidation);
    saveAsInput.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter') {event.preventDefault(); commitSaveAs();}
        if (event.key === 'Escape') {event.preventDefault(); closeSaveAs(); editor?.input.focus();}
    });
    saveAsConfirm.addEventListener('click', commitSaveAs);
    saveAsCancel.addEventListener('click', () => {closeSaveAs(); editor?.input.focus();});

    const syncBuildReview = (context: DocumentContext): void => {
        const review = context.scriptBuild;
        buildReview.hidden = review === null;
        if (!review) {
            buildDiff.replaceChildren();
            buildDiffExpanded = false;
            buildDiff.hidden = true;
            buildDiffAction.textContent = 'Diff';
            return;
        }
        buildReviewSummary.textContent = review.summary;
        buildUndoAction.disabled = !review.undoable;
        buildUndoAction.title = review.undoable
            ? 'Undo this Build edit'
            : 'Script changed after Build; automatic undo is no longer safe';
        buildDiff.replaceChildren(...buildDiffLines(review.baseSource, review.appliedSource).map((line) => {
            const prefix = line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' ';
            return el('span', `rpa-build-diff-line rpa-build-diff-line--${line.kind}`, [`${prefix} ${line.text}\n`]);
        }));
        buildDiff.hidden = !buildDiffExpanded;
    };

    const runAction = (): HTMLButtonElement | null =>
        root.querySelector<HTMLButtonElement>('[data-rpa-product-action="test-run"]');

    const saveAction = (): HTMLButtonElement | null =>
        root.querySelector<HTMLButtonElement>('[data-rpa-product-action="save-script"]');

    const openRunAction = (): HTMLButtonElement | null =>
        root.querySelector<HTMLButtonElement>('[data-rpa-product-action="open-latest-run"]');

    const latestRunId = (context: DocumentContext): string | undefined => {
        for (const id of [...context.documents.mru].reverse()) {
            const document = context.documents.documents.find((candidate) => candidate.id === id);
            if (document?.kind === 'run') {return document.id;}
        }
        return undefined;
    };

    const syncRunAction = (script: ProgramDocumentState | null): void => {
        const codelens = root.querySelector<HTMLElement>('.rpa-editor-codelens');
        const existing = runAction();
        if (script === null) {
            existing?.remove();
            return;
        }
        if (!codelens) {return;}
        let run = existing;
        if (!run) {
            existing?.remove();
            run = window.document.createElement('button');
            run.type = 'button';
            run.className = 'rpa-editor-action';
            run.dataset.rpaProductAction = 'test-run';
            run.append(productIcon('run'));
            run.setAttribute('aria-label', 'Run current Script');
            run.addEventListener('click', () => {ctx.actions.runScriptBuffer();});
            codelens.prepend(run);
        }
        const invalid = script.analysis?.executable === false;
        run.disabled = invalid;
        run.setAttribute('title', invalid ? 'Fix Script errors before running' : 'Run current buffer');
    };

    const syncSaveAction = (context: DocumentContext): void => {
        const codelens = root.querySelector<HTMLElement>('.rpa-editor-codelens');
        const script = context.script;
        const existing = saveAction();
        if (script === null) {
            existing?.remove();
            closeSaveAs();
            return;
        }
        if (!codelens) {return;}
        let save = existing;
        if (!save) {
            save = window.document.createElement('button');
            save.type = 'button';
            save.className = 'rpa-editor-action';
            save.dataset.rpaProductAction = 'save-script';
            save.append(productIcon('save'));
            save.addEventListener('click', () => {
                if (latestContext.script?.automationName === undefined) {
                    openSaveAs();
                    return;
                }
                editor?.setNotice('Saving…', 'info');
                latestContext.actions.saveScript();
            });
            codelens.prepend(save);
        }
        const unnamed = script.automationName === undefined;
        save.setAttribute('aria-label', unnamed ? 'Save Script As' : 'Save Script');
        save.title = unnamed ? 'Save Script As…' : 'Save Script';
        save.disabled = context.scriptBusy !== null || (!unnamed && script.source === script.savedSource);
        if (!unnamed) {closeSaveAs();}
    };

    const syncOpenRunAction = (context: DocumentContext): void => {
        const codelens = root.querySelector<HTMLElement>('.rpa-editor-codelens');
        const existing = openRunAction();
        const runId = latestRunId(context);
        if (!codelens || runId === undefined) {
            existing?.remove();
            return;
        }
        let open = existing;
        if (!open) {
            open = window.document.createElement('button');
            open.type = 'button';
            open.className = 'rpa-editor-action';
            open.dataset.rpaProductAction = 'open-latest-run';
            open.append(productIcon('step-over'));
            open.setAttribute('aria-label', 'Open latest Run');
            open.addEventListener('click', () => {
                const latestRun = latestRunId(latestContext);
                if (latestRun) {latestContext.actions.activateDocument(latestRun);}
            });
            const run = runAction();
            if (run) {run.after(open);}
            else {codelens.prepend(open);}
        }
        const document = context.documents.documents.find((candidate) => candidate.id === runId);
        open.title = document?.kind === 'run' ? `Open ${document.title}` : 'Open latest Run';
    };

    const update = (next: DocumentContext): void => {
        latestContext = next;
        root.dataset.rpaProductDocument = 'script';
        root.classList.add('rpa-editor-document');
        const script = next.script;
        const source = script?.source ?? '';
        if (editor && editorEpoch !== next.scriptDocumentEpoch) {
            editor.destroy();
            editor.root.remove();
            editor = null;
        }
        if (!editor) {
            editorEpoch = next.scriptDocumentEpoch;
            editor = createSourceEditor({
                source,
                diagnostics: editorDiagnostics(script?.analysis?.diagnostics ?? []),
                field: 'script-source',
                ariaLabel: 'Automation source',
                placeholder: t('editor.scriptPlaceholder'),
                actions: [],
                keybindings: next.keybindings,
                ...(next.scriptDebug.currentLine === undefined ? {} : {currentLine: next.scriptDebug.currentLine}),
                breakpointLines: next.scriptDebug.breakpointLines,
                disabledBreakpointLines: next.scriptDebug.disabledBreakpointLines,
                breakpointConditions: new Map(next.scriptDebug.conditionalBreakpoints.map((breakpoint) => [breakpoint.line, breakpoint.condition])),
                onSelectionChange: ({startLine, endLine, empty}) => {
                    latestContext.actions.setScriptSelection(empty ? null : {startLine, endLine});
                },
                onToggleBreakpoint: (line, enabled) => {latestContext.actions.toggleScriptBreakpoint(line, enabled);},
                onSetBreakpointEnabled: (line, enabled) => {latestContext.actions.setScriptBreakpointEnabled(line, enabled);},
                onSetBreakpointCondition: (line, condition) => {latestContext.actions.setScriptBreakpointCondition(line, condition);},
                ...(next.languageService ? {languageService: next.languageService, languageDiagnostics: false} : {}),
                ...(next.programDocuments.available ? {
                    requestValidation: () => {latestContext.actions.validateScript();},
                } : {}),
                onInput: (value) => {
                    next.actions.editScriptSource(value);
                    const run = runAction();
                    if (run) {
                        run.disabled = false;
                        run.setAttribute('title', 'Run current buffer');
                    }
                    // Source edits intentionally avoid a full document render so
                    // CodeMirror focus/selection/undo stay untouched. Keep the
                    // persistent Save control in sync here as well. `latestContext`
                    // is required because this same editor survives Untitled →
                    // Save As and the creation-time `next` still describes the
                    // old unnamed document state.
                    const save = saveAction();
                    const latestScript = latestContext.script;
                    if (save && latestScript) {
                        const unnamed = latestScript.automationName === undefined;
                        save.disabled = latestContext.scriptBusy !== null
                            || (!unnamed && value === latestScript.savedSource);
                    }
                },
                ...(next.programDocuments.available ? {
                    onSave: () => {
                        if (latestContext.script?.automationName === undefined) {
                            openSaveAs();
                            return;
                        }
                        editor?.setNotice('Saving…', 'info');
                        latestContext.actions.saveScript();
                    },
                } : {}),
            });
            editor.root.append(buildGenerating, saveAs);
            root.append(editor.root);
        }
        if (editor.input.value !== source) {
            editor.setSource(source);
        }
        editor.setCurrentLine(next.scriptDebug.currentLine ?? null);
        editor.setKeybindings(next.keybindings);
        editor.setPlaceholder(t('editor.scriptPlaceholder'));
        buildGenerating.hidden = !next.buildBusy;
        buildGeneratingText.textContent = t('editor.buildGenerating');
        editor.setBreakpoints(
            next.scriptDebug.breakpointLines,
            next.scriptDebug.disabledBreakpointLines,
            new Map(next.scriptDebug.conditionalBreakpoints.map((breakpoint) => [breakpoint.line, breakpoint.condition])),
        );
        editor.setDiagnostics(editorDiagnostics(script?.analysis?.diagnostics ?? []));
        if (next.scriptError) {
            editor.setNotice(next.scriptError, 'error');
        }
        syncSaveAction(next);
        syncRunAction(script);
        syncOpenRunAction(next);
        syncBuildReview(next);
    };

    const executeEditorCommand = (command: SourceEditorCommand): boolean => editor?.executeCommand(command) ?? false;
    const revealEditorRange = (start: number, end: number): boolean => {
        if (!editor) {return false;}
        editor.revealRange(start, end);
        return true;
    };

    return {
        kind: 'script',
        root,
        update,
        executeEditorCommand,
        revealEditorRange,
        destroy: () => {editor?.destroy(); editor = null;},
    };
};