/**
 * Resource documents use the same IDE language as Script: editable
 * Procedure/Recovery resources are source editors, Page Knowledge is a typed
 * inspector, and recorded/non-text resources are compact reference documents.
 * Each open resource owns a persistent view: the DSL editor instance is
 * created once and updated in place, so cursor/selection/scroll survive the
 * normal refresh cycle without losing the editor model.
 */
import {translatePhrase as uiText} from "../i18n/index.js";
import {
    el,
    isMutationDisabled,
    muted,
    productIcon,
    type ProductIconName,
} from "../ui/common";
import {createSourceEditor, type SourceEditorCommand, type SourceEditorDiagnostic, type SourceEditorHandle} from "../shell/sourceEditor";
import type {LibraryHealth, WorkspaceProductView} from "../contracts/product";
import {resourceDocumentId, type ResourceKind} from "../shell/documents";
import {isActiveActivity} from "../shell/projection";
import type {WorkbenchResourceDocument} from "../shell/workbenchDocuments";
import type {DocumentContext, DocumentView} from "../shell/context";

const KIND_LABELS: Record<ResourceKind, string> = {
    procedure: 'Procedure',
    recovery: 'Recovery',
    page_knowledge: 'Page Knowledge',
    demonstration: 'Demonstration',
    automation: 'Automation',
};

const kindIcon = (kind: ResourceKind): ProductIconName => {
    if (kind === 'page_knowledge') {return 'page';}
    if (kind === 'demonstration' || kind === 'automation') {return 'run';}
    return 'procedure';
};

const symbolButton = (
    icon: ProductIconName,
    label: string,
    action: string,
    onClick: () => void,
    disabled = false,
): HTMLButtonElement => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'rpa-editor-action';
    node.append(productIcon(icon));
    node.dataset.rpaProductAction = action;
    node.setAttribute('aria-label', uiText(label));
    node.setAttribute('title', uiText(label));
    node.disabled = disabled;
    node.addEventListener('click', onClick);
    return node;
};

const shortRevision = (revision: string): string => {
    const digest = revision.includes(':') ? revision.slice(revision.indexOf(':') + 1) : revision;
    return digest.length > 9 ? digest.slice(0, 9) : digest;
};

const editorDiagnostics = (document: WorkbenchResourceDocument): readonly SourceEditorDiagnostic[] =>
    document.diagnostics.map((diagnostic) => ({
        severity: 'error' as const,
        message: diagnostic.message,
        ...(diagnostic.line === undefined ? {} : {line: diagnostic.line}),
        ...(diagnostic.column === undefined ? {} : {column: diagnostic.column}),
    }));

const renderChip = (label: string, values: readonly string[]): HTMLElement => {
    const chip = el('span', 'rpa-resource-chip');
    chip.append(el('span', 'rpa-resource-chip-key', [label]), el('span', 'rpa-resource-chip-value', [values.join(', ')]));
    return chip;
};

const recoveryConditionLabel = (resource: WorkbenchResourceDocument): string | undefined => {
    const condition = resource.recovery?.condition;
    if (!condition) {return undefined;}
    if (condition.kind === 'not_found') {return 'Not found';}
    if (condition.kind === 'text_visible') {return `Text visible: ${condition.value}`;}
    return `URL includes: ${condition.value}`;
};

const recoveryActionLabel = (action: NonNullable<WorkbenchResourceDocument['recovery']>['originalAction']): string => {
    if (action === 'any') {return 'Any action';}
    if (action === 'click') {return 'Click';}
    if (action === 'fill') {return 'Fill';}
    if (action === 'select') {return 'Select';}
    return 'Check';
};

const appendResourceSemantics = (host: HTMLElement, resource: WorkbenchResourceDocument): void => {
    if (resource.kind !== 'recovery' || !resource.recovery) {return;}
    host.append(renderChip('Error state', [resource.recovery.errorState ?? 'Not specified']));
    const condition = recoveryConditionLabel(resource);
    if (condition) {host.append(renderChip('Condition', [condition]));}
    host.append(
        renderChip('Original action', [recoveryActionLabel(resource.recovery.originalAction)]),
        renderChip('After recovery', [resource.recovery.retryOriginal ? 'Retry original action' : 'Do not retry original action']),
    );
};

const resourceMutationDisabled = (ctx: DocumentContext, resource: WorkbenchResourceDocument): boolean => {
    const state = ctx.resourceDocuments.get(resourceDocumentId(resource.kind, resource.name));
    return isMutationDisabled(ctx) || isActiveActivity(ctx.view) || state?.status === 'ready' && state.busy !== null;
};

const appendRenameControl = (
    host: HTMLElement,
    ctx: DocumentContext,
    resource: WorkbenchResourceDocument,
): void => {
    const action = symbolButton('edit', 'Rename resource', 'rename-resource', () => {
        if (host.querySelector('[data-rpa-product-field="resource-rename"]')) {return;}
        const box = el('div', 'rpa-resource-rename');
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'rpa-resource-rename-input';
        input.dataset.rpaProductField = 'resource-rename';
        const displayTitle = resource.title ?? resource.name;
        input.value = displayTitle;
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('aria-label', 'New resource title');
        const close = (): void => {box.remove();};
        const commit = (): void => {
            const next = input.value.trim();
            if (!next || next === displayTitle) {close(); return;}
            ctx.actions.renameResource(resourceDocumentId(resource.kind, resource.name), next);
            close();
        };
        input.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.key === 'Enter') {event.preventDefault(); commit();}
            if (event.key === 'Escape') {event.preventDefault(); close();}
        });
        input.addEventListener('blur', () => {window.setTimeout(() => {if (box.isConnected) {close();}}, 0);});
        const controls = el('div', 'rpa-resource-rename-actions');
        controls.append(
            symbolButton('check', 'Save rename', 'save-resource-rename', commit),
            symbolButton('close', 'Cancel rename', 'cancel-resource-rename', close),
        );
        box.append(input, controls);
        host.append(box);
        input.focus();
        input.select();
    }, resourceMutationDisabled(ctx, resource));
    host.append(action);
};

const renderAuthoringEmptyState = (
    root: HTMLElement,
    ctx: DocumentContext,
    resource: WorkbenchResourceDocument,
): void => {
    const body = el('div', 'rpa-resource-empty');
    body.append(
        productIcon(resource.kind === 'page_knowledge' ? 'page' : 'procedure'),
        el('h2', 'rpa-resource-empty-title', [resource.title ?? resource.name]),
        el('p', 'rpa-resource-empty-copy', [resource.edit.kind === 'dsl_source' ? '' : resource.edit.reason]),
    );
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'rpa-resource-primary-action';
    const pageKnowledge = resource.kind === 'page_knowledge';
    action.append(productIcon(pageKnowledge ? 'page' : 'procedure'), document.createTextNode(pageKnowledge ? ' Annotate' : ' Teach again'));
    action.disabled = isMutationDisabled(ctx) || isActiveActivity(ctx.view);
    action.dataset.rpaProductAction = pageKnowledge ? 'edit-page-knowledge' : 'teach';
    action.addEventListener('click', () => {
        if (pageKnowledge) {ctx.commands.editPageKnowledge({profileName: resource.name});}
        else {ctx.commands.openTeach();}
    });
    body.append(action);
    appendRenameControl(body, ctx, resource);
    root.append(body);
};

const inspectorItem = (label: string, value: string, wide = false): HTMLElement => {
    const item = el('div', `rpa-resource-inspector-item${wide ? ' rpa-resource-inspector-item--wide' : ''}`);
    item.append(el('span', 'rpa-resource-inspector-label', [label]), el('span', 'rpa-resource-inspector-value', [value]));
    return item;
};

const renderPageKnowledge = (
    root: HTMLElement,
    ctx: DocumentContext,
    resource: WorkbenchResourceDocument,
): void => {
    root.classList.add('rpa-resource-inspector-document');
    const heading = el('div', 'rpa-resource-inspector-heading');
    heading.append(
        productIcon('page'),
        el('div', 'rpa-resource-inspector-identity', [
            el('span', 'rpa-resource-inspector-kind', ['Page Knowledge']),
            el('h2', 'rpa-resource-inspector-title', [resource.title ?? resource.name]),
        ]),
    );
    const annotate = symbolButton('page', 'Annotate this Page Knowledge', 'edit-page-knowledge', () => {
        ctx.commands.editPageKnowledge({profileName: resource.name});
    }, resourceMutationDisabled(ctx, resource));
    heading.append(annotate);
    appendRenameControl(heading, ctx, resource);
    root.append(heading);

    const grid = el('div', 'rpa-resource-inspector-grid');
    if (resource.pageKind) {grid.append(inspectorItem('Page kind', resource.pageKind));}
    grid.append(
        inspectorItem('Rules', String(resource.ruleCount ?? 0)),
        inspectorItem('Bindings', String(resource.bindingCount ?? 0)),
    );
    if (resource.urlPattern) {grid.append(inspectorItem('URL pattern', resource.urlPattern, true));}
    root.append(grid);

    const revision = el('div', 'rpa-resource-inspector-revision', [`rev ${shortRevision(resource.persistedRevision)}`]);
    revision.title = resource.persistedRevision;
    root.append(revision);
};

type ResourceReference = Readonly<{
    title: string;
    health?: LibraryHealth;
    details: readonly Readonly<{label: string; value: string}>[];
}>;

const findReference = (view: WorkspaceProductView, kind: ResourceKind, name: string): ResourceReference | null => {
    if (kind === 'automation') {
        const item = view.librarySummary.automations.find((entry) => entry.name === name);
        return item ? {title: item.name, health: item.health, details: item.description ? [{label: 'Purpose', value: item.description}] : []} : null;
    }
    if (kind === 'demonstration') {
        const item = view.librarySummary.demonstrations.find((entry) => entry.name === name);
        return item ? {title: item.name, health: item.health, details: [{label: 'Steps', value: String(item.stepCount)}]} : null;
    }
    return null;
};

const healthLabel = (health?: LibraryHealth): string => {
    if (health === 'ready') {return 'Ready';}
    if (health === 'needs_review') {return 'Needs review';}
    if (health === 'broken') {return 'Broken';}
    return 'Not verified';
};

const renderReference = (
    root: HTMLElement,
    ctx: DocumentContext,
    kind: 'automation' | 'demonstration',
    name: string,
): void => {
    const reference = findReference(ctx.view, kind, name);
    if (!reference) {
        const missing = el('div', 'rpa-resource-empty');
        missing.append(productIcon('error'), el('p', 'rpa-resource-empty-copy', ['This resource is no longer available.']));
        root.append(missing);
        return;
    }
    root.classList.add('rpa-resource-inspector-document');
    const heading = el('div', 'rpa-resource-inspector-heading');
    heading.append(
        productIcon(kindIcon(kind)),
        el('div', 'rpa-resource-inspector-identity', [
            el('span', 'rpa-resource-inspector-kind', [KIND_LABELS[kind]]),
            el('h2', 'rpa-resource-inspector-title', [reference.title]),
        ]),
    );
    const libraryAction = ctx.view.libraryAction?.kind === kind && ctx.view.libraryAction.name === name
        ? ctx.view.libraryAction.operation
        : null;
    const disabled = isMutationDisabled(ctx)
        || isActiveActivity(ctx.view)
        || reference.health === 'broken'
        || libraryAction?.status === 'pending';
    heading.append(symbolButton('run', kind === 'automation' ? 'Run automation' : 'Replay demonstration', kind === 'automation' ? 'run-automation' : 'replay-demonstration', () => {
        if (kind === 'automation') {ctx.actions.runAutomation(name);}
        else {ctx.actions.replayDemonstration(name);}
    }, disabled));
    root.append(heading);
    if (libraryAction?.status === 'pending') {
        root.append(muted(kind === 'demonstration' ? 'Starting replay…' : 'Starting run…'));
    } else if (libraryAction?.status === 'rejected' || libraryAction?.status === 'failed') {
        root.append(muted(libraryAction.fault.message));
    }
    const grid = el('div', 'rpa-resource-inspector-grid');
    grid.append(inspectorItem('Health', healthLabel(reference.health)));
    for (const detail of reference.details) {grid.append(inspectorItem(detail.label, detail.value, true));}
    root.append(grid);
};

const renderMissing = (root: HTMLElement): void => {
    const missing = el('div', 'rpa-resource-empty');
    missing.append(productIcon('error'), el('p', 'rpa-resource-empty-copy', ['This resource is no longer available.']));
    root.append(missing);
};

/** Stateless resource renderings (loading, error, inspector, reference). */
const renderResourceContent = (root: HTMLElement, ctx: DocumentContext, kind: ResourceKind, name: string): void => {
    const id = resourceDocumentId(kind, name);
    const state = ctx.resourceDocuments.get(id);
    if (kind === 'procedure' || kind === 'recovery' || kind === 'page_knowledge') {
        if (!state) {
            renderMissing(root);
            return;
        }
        if (state.status === 'loading') {
            const loading = el('div', 'rpa-resource-empty');
            loading.append(productIcon(kindIcon(kind)), muted('Loading resource…'));
            root.append(loading);
            return;
        }
        if (state.status === 'error') {
            const error = el('div', 'rpa-resource-empty');
            error.append(productIcon('error'), el('p', 'rpa-resource-empty-copy', [state.message]));
            root.append(error);
            return;
        }
        const resource = state.document;
        if (resource.kind === 'page_knowledge') {
            renderPageKnowledge(root, ctx, resource);
            if (state.error) {root.append(el('div', 'rpa-resource-error', [state.error]));}
            return;
        }
        if (resource.edit.kind === 'teach_required') {
            renderAuthoringEmptyState(root, ctx, resource);
            if (state.error) {root.append(el('div', 'rpa-resource-error', [state.error]));}
            return;
        }
        renderMissing(root);
        return;
    }
    renderReference(root, ctx, kind, name);
};

export const createResourceDocumentView = (kind: ResourceKind, name: string): DocumentView => {
    const root = el('div', 'rpa-document-view');
    let boundKind = kind;
    let boundName = name;
    let boundId = resourceDocumentId(kind, name);
    let editor: SourceEditorHandle | null = null;
    let metaHost: HTMLElement | null = null;
    let revisionNode: HTMLElement | null = null;

    const clearChrome = (): void => {
        editor?.destroy();
        root.replaceChildren();
        root.classList.remove('rpa-editor-document', 'rpa-resource-editor-document', 'rpa-resource-inspector-document');
        editor = null;
        metaHost = null;
        revisionNode = null;
    };

    const buildEditor = (ctx: DocumentContext, resource: WorkbenchResourceDocument): void => {
        root.classList.add('rpa-editor-document', 'rpa-resource-editor-document');
        const disabled = resourceMutationDisabled(ctx, resource);

        const meta = el('div', 'rpa-resource-editor-meta');
        metaHost = meta;
        meta.append(el('div', 'rpa-resource-editor-identity', [
            el('span', 'rpa-resource-editor-kind', [KIND_LABELS[resource.kind]]),
            el('h2', 'rpa-resource-editor-title', [resource.title ?? resource.name]),
        ]));
        if (resource.inputs.length > 0) {meta.append(renderChip('in', resource.inputs));}
        if (resource.outputs.length > 0) {meta.append(renderChip('out', resource.outputs));}
        appendResourceSemantics(meta, resource);
        revisionNode = el('span', 'rpa-resource-revision', [`rev ${shortRevision(resource.persistedRevision)}`]);
        revisionNode.title = resource.persistedRevision;
        meta.append(revisionNode);
        appendRenameControl(meta, ctx, resource);
        root.append(meta);

        const reteach = symbolButton('procedure', 'Teach again', 'teach', () => {
            ctx.commands.openTeach();
        }, disabled);
        const reload = symbolButton('restart', 'Reload from disk', 'reload-resource', () => {
            ctx.actions.reloadResource(boundId);
        }, disabled);
        reload.hidden = resource.saveConflict === null;
        editor = createSourceEditor({
            source: resource.draftSource ?? '',
            diagnostics: editorDiagnostics(resource),
            field: 'resource-source',
            ariaLabel: `${KIND_LABELS[resource.kind]} source`,
            actions: [reteach, reload],
            keybindings: ctx.keybindings,
            ...(ctx.languageService ? {languageService: ctx.languageService} : {}),
            onInput: (source: string) => {ctx.actions.editResourceSource(boundId, source);},
            validate: async (source: string) => {
                const document = await ctx.actions.validateResourceDraft(boundId, source);
                return document ? editorDiagnostics(document) : [];
            },
            onSave: async (source: string) => {
                editor?.setNotice('Saving…', 'info');
                const document = await ctx.actions.saveResourceDraft(boundId, source);
                if (!document) {
                    editor?.setNotice('Saving failed.', 'error');
                    return;
                }
                editor?.setDiagnostics(editorDiagnostics(document));
                if (document.saveConflict) {
                    reload.hidden = false;
                    editor?.setNotice('This resource changed on disk. Reload before saving.', 'error');
                    return;
                }
                reload.hidden = true;
                if (document.diagnostics.length > 0 || document.dirty) {
                    editor?.setNotice('Fix validation errors before saving.', 'error');
                    return;
                }
                if (revisionNode) {
                    revisionNode.textContent = `rev ${shortRevision(document.persistedRevision)}`;
                    revisionNode.title = document.persistedRevision;
                }
                editor?.setNotice('Saved', 'info');
                window.setTimeout(() => {editor?.setNotice(null);}, 1100);
            },
        });
        root.append(editor.root);
    };

    const updateEditor = (ctx: DocumentContext, resource: WorkbenchResourceDocument): void => {
        const state = ctx.resourceDocuments.get(boundId);
        if (!editor) {
            clearChrome();
            buildEditor(ctx, resource);
            return;
        }
        if (metaHost && revisionNode) {
            metaHost.replaceChildren();
            metaHost.append(el('div', 'rpa-resource-editor-identity', [
                el('span', 'rpa-resource-editor-kind', [KIND_LABELS[resource.kind]]),
                el('h2', 'rpa-resource-editor-title', [resource.title ?? resource.name]),
            ]));
            if (resource.inputs.length > 0) {metaHost.append(renderChip('in', resource.inputs));}
            if (resource.outputs.length > 0) {metaHost.append(renderChip('out', resource.outputs));}
            appendResourceSemantics(metaHost, resource);
            revisionNode.textContent = `rev ${shortRevision(resource.persistedRevision)}`;
            revisionNode.title = resource.persistedRevision;
            metaHost.append(revisionNode);
            appendRenameControl(metaHost, ctx, resource);
        }
        if (editor.input.value !== (resource.draftSource ?? '')) {
            editor.setSource(resource.draftSource ?? '');
        }
        editor.setDiagnostics(editorDiagnostics(resource));
        editor.setKeybindings(ctx.keybindings);
        const reteach = root.querySelector<HTMLButtonElement>('[data-rpa-product-action="teach"]');
        if (reteach) {
            reteach.disabled = isMutationDisabled(ctx) || isActiveActivity(ctx.view);
        }
        const reload = root.querySelector<HTMLButtonElement>('[data-rpa-product-action="reload-resource"]');
        if (reload) {
            reload.hidden = resource.saveConflict === null;
            reload.disabled = resourceMutationDisabled(ctx, resource);
        }
        if (state?.status === 'ready' && state.error) {
            editor.setNotice(state.error, 'error');
        } else if (resource.saveConflict) {
            editor.setNotice('This resource changed on disk. Reload before saving.', 'error');
        }
    };

    const update = (ctx: DocumentContext, resourceKind: ResourceKind, currentName: string): void => {
        const sameResource = boundKind === resourceKind && boundName === currentName;
        if (sameResource && root.querySelector('[data-rpa-product-field="resource-rename"]')) {
            // Keep the active rename input connected across unrelated product
            // refreshes so focus, selection and IME composition are not lost.
            return;
        }
        boundKind = resourceKind;
        boundName = currentName;
        boundId = resourceDocumentId(boundKind, boundName);
        root.dataset.rpaProductDocument = 'resource';
        const state = ctx.resourceDocuments.get(boundId);
        const resource = state?.status === 'ready' && state.document.edit.kind === 'dsl_source'
            ? state.document
            : null;
        if (resource) {
            if (editor) {
                updateEditor(ctx, resource);
            } else {
                clearChrome();
                buildEditor(ctx, resource);
            }
            return;
        }
        clearChrome();
        renderResourceContent(root, ctx, boundKind, boundName);
    };

    const executeEditorCommand = (command: SourceEditorCommand): boolean => editor?.executeCommand(command) ?? false;
    const revealEditorRange = (start: number, end: number): boolean => {
        if (!editor) {return false;}
        editor.revealRange(start, end);
        return true;
    };

    return {
        kind: 'resource',
        root,
        update,
        executeEditorCommand,
        revealEditorRange,
        destroy: () => {editor?.destroy(); editor = null;},
    };
};