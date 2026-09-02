/** Script is the source editor itself. Runtime validation remains authoritative;
 * Tree-sitter supplies local CST/symbol features through the shared editor. */
import {productIcon} from '../components/common.js';
import {createSourceEditor, type SourceEditorDiagnostic} from '../components/sourceEditor.js';
import {isProgramDirty, type ProgramDiagnostic} from '../model/programDocument.js';
import type {DocumentContext} from './context.js';

const editorDiagnostics = (diagnostics: readonly ProgramDiagnostic[]): readonly SourceEditorDiagnostic[] =>
    diagnostics.map((diagnostic) => ({
        severity: diagnostic.severity,
        message: diagnostic.message,
        ...(diagnostic.line === undefined ? {} : {line: diagnostic.line}),
        ...(diagnostic.column === undefined ? {} : {column: diagnostic.column}),
    }));

export const renderScriptDocument = (root: HTMLElement, ctx: DocumentContext): void => {
    root.dataset.rpaProductDocument = 'script';
    root.classList.add('rpa-editor-document');

    const script = ctx.script;
    const savedSource = script?.savedSource ?? '';
    const actions: HTMLElement[] = [];
    let run: HTMLButtonElement | null = null;
    if (script?.automationName) {
        run = window.document.createElement('button');
        run.type = 'button';
        run.className = 'rpa-editor-action';
        run.append(productIcon('run'));
        run.setAttribute('aria-label', 'Run current automation');
        run.dataset.rpaProductAction = 'test-run';
        run.disabled = isProgramDirty(script);
        run.setAttribute('title', run.disabled ? 'Current draft has not been snapshotted for Run yet' : 'Run');
        run.addEventListener('click', () => {ctx.actions.runAutomation(script.automationName ?? '');});
        actions.push(run);
    }

    let editor: ReturnType<typeof createSourceEditor> | null = null;
    editor = createSourceEditor({
        source: script?.source ?? '',
        diagnostics: editorDiagnostics(script?.diagnostics ?? []),
        field: 'script-source',
        ariaLabel: 'Automation source',
        actions,
        ...(ctx.languageService ? {languageService: ctx.languageService} : {}),
        ...(ctx.programDocuments.available ? {
            validate: async (source: string) => editorDiagnostics(await ctx.programDocuments.validateProgram(source)),
        } : {}),
        onInput: (source) => {
            ctx.actions.editScriptSource(source);
            if (run) {
                run.disabled = source !== savedSource;
                run.setAttribute('title', run.disabled ? 'Current draft has not been snapshotted for Run yet' : 'Run');
            }
        },
        ...(script?.automationName ? {
            onSave: () => {
                editor?.setNotice('Saving…', 'info');
                ctx.actions.saveScript();
            },
        } : {}),
    });
    if (ctx.scriptError) {editor.setNotice(ctx.scriptError, 'error');}
    root.append(editor.root);
};
