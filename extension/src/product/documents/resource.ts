/**
 * Resource documents use the same IDE language as Script: editable
 * Procedure/Recovery resources are source editors, Page Knowledge is a typed
 * inspector, and recorded/non-text resources are compact reference documents.
 */
import {uiText} from '../../shared/ui_locale.js';
import {
    el,
    isMutationDisabled,
    muted,
    productIcon,
    type ProductIconName,
} from '../components/common.js';
import {createSourceEditor, type SourceEditorDiagnostic} from '../components/sourceEditor.js';
import type {LibraryHealth, WorkspaceProductView} from '../model/contracts.js';
import type {ResourceKind} from '../model/documents.js';
import {isActiveActivity} from '../model/projection.js';
import type {WorkbenchResourceDocument} from '../model/workbenchDocuments.js';
import type {DocumentContext} from './context.js';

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

const renderEditorResource = (
    root: HTMLElement,
    ctx: DocumentContext,
    id: string,
    resource: WorkbenchResourceDocument,
): void => {
    root.classList.add('rpa-editor-document', 'rpa-resource-editor-document');
    const state = ctx.resourceDocuments.get(id);
    const disabled = isMutationDisabled(ctx) || isActiveActivity(ctx.view);

    const meta = el('div', 'rpa-resource-editor-meta');
    if (resource.inputs.length > 0) {meta.append(renderChip('in', resource.inputs));}
    if (resource.outputs.length > 0) {meta.append(renderChip('out', resource.outputs));}
    const revision = el('span', 'rpa-resource-revision', [`rev ${shortRevision(resource.persistedRevision)}`]);
    revision.title = resource.persistedRevision;
    meta.append(revision);
    root.append(meta);

    const reteach = symbolButton('procedure', 'Teach again', 'teach', () => {
        ctx.commands.openTeach();
    }, disabled);

    let editorHandle: ReturnType<typeof createSourceEditor> | null = null;
    editorHandle = createSourceEditor({
        source: resource.draftSource ?? '',
        diagnostics: editorDiagnostics(resource),
        field: 'resource-source',
        ariaLabel: `${KIND_LABELS[resource.kind]} source`,
        actions: [reteach],
        ...(ctx.languageService ? {languageService: ctx.languageService} : {}),
        onInput: (source) => {ctx.actions.editResourceSource(id, source);},
        validate: async (source) => {
            const document = await ctx.actions.validateResourceDraft(id, source);
            return document ? editorDiagnostics(document) : [];
        },
        onSave: async (source) => {
            editorHandle?.setNotice('Saving…', 'info');
            const document = await ctx.actions.saveResourceDraft(id, source);
            if (!document) {
                editorHandle?.setNotice('Saving failed.', 'error');
                return;
            }
            editorHandle?.setDiagnostics(editorDiagnostics(document));
            if (document.saveConflict) {
                editorHandle?.setNotice('This resource changed on disk. Reload before saving.', 'error');
                return;
            }
            if (document.diagnostics.length > 0 || document.dirty) {
                editorHandle?.setNotice('Fix validation errors before saving.', 'error');
                return;
            }
            revision.textContent = `rev ${shortRevision(document.persistedRevision)}`;
            revision.title = document.persistedRevision;
            editorHandle?.setNotice('Saved', 'info');
            window.setTimeout(() => {editorHandle?.setNotice(null);}, 1100);
        },
    });
    if (resource.saveConflict) {
        editorHandle.setNotice('This resource changed on disk. Reload before saving.', 'error');
    } else if (state?.status === 'ready' && state.error) {
        editorHandle.setNotice(state.error, 'error');
    }
    root.append(editorHandle.root);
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
    }, isMutationDisabled(ctx) || isActiveActivity(ctx.view));
    heading.append(annotate);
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

const renderCanonicalResource = (
    root: HTMLElement,
    ctx: DocumentContext,
    kind: 'procedure' | 'recovery' | 'page_knowledge',
    name: string,
): boolean => {
    const id = `resource:${kind}:${name}`;
    const state = ctx.resourceDocuments.get(id);
    if (!state) {return false;}
    if (state.status === 'loading') {
        const loading = el('div', 'rpa-resource-empty');
        loading.append(productIcon(kindIcon(kind)), muted('Loading resource…'));
        root.append(loading);
        return true;
    }
    if (state.status === 'error') {
        const error = el('div', 'rpa-resource-empty');
        error.append(productIcon('error'), el('p', 'rpa-resource-empty-copy', [state.message]));
        root.append(error);
        return true;
    }
    const resource = state.document;
    if (resource.kind === 'page_knowledge') {
        renderPageKnowledge(root, ctx, resource);
        return true;
    }
    if (resource.edit.kind === 'teach_required') {
        renderAuthoringEmptyState(root, ctx, resource);
        return true;
    }
    renderEditorResource(root, ctx, id, resource);
    return true;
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
    const disabled = isMutationDisabled(ctx) || isActiveActivity(ctx.view) || reference.health === 'broken';
    heading.append(symbolButton('run', kind === 'automation' ? 'Run automation' : 'Replay demonstration', kind === 'automation' ? 'run-automation' : 'replay-demonstration', () => {
        if (kind === 'automation') {ctx.actions.runAutomation(name);}
        else {ctx.actions.replayDemonstration(name);}
    }, disabled));
    root.append(heading);
    const grid = el('div', 'rpa-resource-inspector-grid');
    grid.append(inspectorItem('Health', healthLabel(reference.health)));
    for (const detail of reference.details) {grid.append(inspectorItem(detail.label, detail.value, true));}
    root.append(grid);
};

export const renderResourceDocument = (
    root: HTMLElement,
    ctx: DocumentContext,
    kind: ResourceKind,
    name: string,
): void => {
    root.dataset.rpaProductDocument = 'resource';
    if ((kind === 'procedure' || kind === 'recovery' || kind === 'page_knowledge')
        && renderCanonicalResource(root, ctx, kind, name)) {
        return;
    }
    if (kind === 'automation' || kind === 'demonstration') {
        renderReference(root, ctx, kind, name);
        return;
    }
    const missing = el('div', 'rpa-resource-empty');
    missing.append(productIcon('error'), el('p', 'rpa-resource-empty-copy', ['This resource is no longer available.']));
    root.append(missing);
};
