import type {
    AnnotatorDraft,
    AnnotatorSemanticInput,
    AnnotatorSession,
    AnnotatorSessionState,
    AnnotatorTarget,
} from './contracts.js';
import {
    at,
    detectAnnotatorBrowserLocale,
    getAnnotatorLocale,
    getAnnotatorLocalePreference,
    initAnnotatorLocaleSync,
    subscribeAnnotatorLocale,
    type AnnotatorLocale,
    type AnnotatorMessageKey,
    type AnnotatorTranslationVars,
} from './i18n.js';

export type CreateAnnotatorPanelInput = {
    document: Document;
    session: AnnotatorSession;
};

type SemanticKind = AnnotatorSemanticInput['kind'];

const PAGE_KINDS: ReadonlyArray<readonly [string, AnnotatorMessageKey]> = [
    ['form', 'devPanel.pageKind.form'],
    ['table', 'devPanel.pageKind.table'],
    ['dialog', 'devPanel.pageKind.dialog'],
    ['list', 'devPanel.pageKind.list'],
    ['panel', 'devPanel.pageKind.panel'],
    ['toolbar', 'devPanel.pageKind.toolbar'],
    ['kv', 'devPanel.pageKind.kv'],
];

const resolvePanelLocale = (document: Document): AnnotatorLocale => {
    if (getAnnotatorLocalePreference() !== 'auto') {
        return getAnnotatorLocale();
    }
    const chromeHost = (globalThis as unknown as {
        chrome?: {i18n?: {getUILanguage?: () => string}};
    }).chrome;
    const chromeLang = chromeHost?.i18n?.getUILanguage?.();
    if (chromeLang) {
        return detectAnnotatorBrowserLocale(chromeLang);
    }
    const docLang = document.defaultView?.navigator.language;
    return detectAnnotatorBrowserLocale(docLang);
};

export const createAnnotatorPanel = (input: CreateAnnotatorPanelInput): HTMLElement => {
    const document = input.document;
    const root = document.createElement('div');
    root.setAttribute('data-rpa-annotator-panel', 'true');

    const t = (key: AnnotatorMessageKey, vars?: AnnotatorTranslationVars): string =>
        at(key, vars, resolvePanelLocale(document));

    const profile = textInput(document, t('devPanel.profilePlaceholder'));
    profile.setAttribute('data-annotator-profile', 'true');
    const pageKind = select(document, PAGE_KINDS.map(([value, key]) => [value, t(key)]));
    pageKind.setAttribute('data-annotator-page-kind', 'true');
    const urlPattern = textInput(document, t('devPanel.urlPatternPlaceholder'));
    urlPattern.setAttribute('data-annotator-url-pattern', 'true');

    const target = document.createElement('select');
    target.setAttribute('data-annotator-target', 'true');
    const semanticKind = document.createElement('select');
    semanticKind.setAttribute('data-annotator-semantic-kind', 'true');
    const semanticValue = textInput(document, t('devPanel.businessValuePlaceholder'));
    semanticValue.setAttribute('data-annotator-semantic-value', 'true');
    const displayName = textInput(document, t('devPanel.displayNamePlaceholder'));
    displayName.setAttribute('data-annotator-display-name', 'true');

    const draft = document.createElement('textarea');
    draft.setAttribute('aria-label', t('devPanel.draftAriaLabel'));
    draft.setAttribute('data-annotator-draft', 'true');
    draft.style.minHeight = '180px';

    const summary = document.createElement('div');
    summary.className = 'hint';
    summary.setAttribute('data-annotator-summary', 'true');
    const selectionSummary = document.createElement('div');
    selectionSummary.className = 'hint';
    const bindings = document.createElement('div');
    bindings.className = 'list';
    bindings.setAttribute('data-annotator-bindings', 'true');
    const diagnostics = document.createElement('div');
    diagnostics.className = 'list';
    diagnostics.setAttribute('data-annotator-diagnostics', 'true');

    const openBtn = button(document, t('devPanel.action.open'), async () => {
        await input.session.open(profile.value.trim() || undefined);
    }, true);
    const inspectBtn = button(document, t('devPanel.action.inspectPage'), async () => {
        await input.session.open();
    });
    const pickBtn = button(document, t('devPanel.action.pick'), () => {
        input.session.startPicking();
    });
    const recognizeBtn = button(document, t('devPanel.action.recognize'), async () => {
        await input.session.recognize();
    });
    const visualizeBtn = button(document, t('devPanel.action.visualize'), async () => {
        await input.session.visualize();
    });

    const inspectActions = row(document);
    inspectActions.append(openBtn, inspectBtn, pickBtn, recognizeBtn, visualizeBtn);

    const applyBtn = button(document, t('devPanel.action.applyAnnotation'), async () => {
        const current = editorDraft(draft.value, profile.value, pageKind.value, urlPattern.value, t);
        const selectedTarget = currentTarget(input.session.getState(), target.value);
        if (!selectedTarget) {throw new Error(t('devPanel.error.selectTargetFirst'));}
        await input.session.apply({
            draft: current,
            targetId: selectedTarget.id,
            semantic: semanticInput(
                semanticKind.value as SemanticKind,
                semanticValue.value,
                displayName.value,
                pageKind.value,
                selectedTarget,
                t,
            ),
        });
    }, true);
    const checkBtn = button(document, t('devPanel.action.check'), async () => {
        const value = editorDraft(draft.value, profile.value, pageKind.value, urlPattern.value, t);
        input.session.setDraft(value);
        await input.session.check(value);
    });
    const saveBtn = button(document, t('devPanel.action.save'), async () => {
        const value = editorDraft(draft.value, profile.value, pageKind.value, urlPattern.value, t);
        input.session.setDraft(value);
        await input.session.save(value);
    }, true);

    const applyActions = row(document);
    applyActions.append(applyBtn, checkBtn, saveBtn);

    const advanced = document.createElement('details');
    const advancedSummary = document.createElement('summary');
    advancedSummary.textContent = t('devPanel.section.advancedJson');
    advanced.append(advancedSummary, draft);

    const profileSection = section(document, t('devPanel.section.profileAndPage'), profile, pageKind, urlPattern, inspectActions);
    const targetSection = section(document, t('devPanel.section.canonicalTarget'), selectionSummary, target, semanticKind, semanticValue, displayName, applyActions);
    const bindingsSection = section(document, t('devPanel.section.bindings'), bindings);
    const validationSection = section(document, t('devPanel.section.validation'), summary, diagnostics);

    root.append(profileSection.root, targetSection.root, bindingsSection.root, validationSection.root, advanced);

    let lastDraftJson = '';
    let currentState = input.session.getState();

    const applyStaticCopy = (): void => {
        profile.placeholder = t('devPanel.profilePlaceholder');
        urlPattern.placeholder = t('devPanel.urlPatternPlaceholder');
        displayName.placeholder = t('devPanel.displayNamePlaceholder');
        draft.setAttribute('aria-label', t('devPanel.draftAriaLabel'));
        for (let i = 0; i < PAGE_KINDS.length; i += 1) {
            const opt = pageKind.options[i];
            opt.textContent = t(PAGE_KINDS[i][1]);
        }
        openBtn.textContent = t('devPanel.action.open');
        inspectBtn.textContent = t('devPanel.action.inspectPage');
        pickBtn.textContent = t('devPanel.action.pick');
        recognizeBtn.textContent = t('devPanel.action.recognize');
        visualizeBtn.textContent = t('devPanel.action.visualize');
        applyBtn.textContent = t('devPanel.action.applyAnnotation');
        checkBtn.textContent = t('devPanel.action.check');
        saveBtn.textContent = t('devPanel.action.save');
        profileSection.title.textContent = t('devPanel.section.profileAndPage');
        targetSection.title.textContent = t('devPanel.section.canonicalTarget');
        bindingsSection.title.textContent = t('devPanel.section.bindings');
        validationSection.title.textContent = t('devPanel.section.validation');
        advancedSummary.textContent = t('devPanel.section.advancedJson');
    };

    const render = (state: AnnotatorSessionState): void => {
        currentState = state;
        if (state.draft) {
            const json = JSON.stringify(state.draft, null, 2);
            if (json !== lastDraftJson) {
                lastDraftJson = json;
                draft.value = json;
                profile.value = state.draft.profileName;
                if (state.draft.page) {
                    pageKind.value = state.draft.page.kind;
                    urlPattern.value = state.draft.page.urlPattern ?? '';
                }
            }
        } else if (!draft.value) {
            const initial = emptyDraft(profile.value.trim());
            lastDraftJson = JSON.stringify(initial, null, 2);
            draft.value = lastDraftJson;
        }
        renderTargets(document, target, state, target.value, t);
        renderSemanticOptions(document, semanticKind, currentTarget(state, target.value), semanticKind.value as SemanticKind, t);
        semanticValue.placeholder = semanticPlaceholder(semanticKind.value as SemanticKind, t);
        selectionSummary.textContent = selectionText(state, t);
        summary.textContent = stateSummary(state);
        renderBindings(document, bindings, state.draft, (ruleId) => {
            const next = removeRule(state.draft ?? editorDraft(
                draft.value,
                profile.value,
                pageKind.value,
                urlPattern.value,
                t,
            ), ruleId);
            input.session.setDraft(next);
        }, t);
        renderDiagnostics(document, diagnostics, state, t);
        const busy = state.status === 'loading' || state.status === 'applying'
            || state.status === 'checking' || state.status === 'saving';
        for (const child of Array.from(root.getElementsByTagName('button'))) {child.disabled = busy;}
    };

    target.addEventListener('change', () => {
        renderSemanticOptions(document, semanticKind, currentTarget(currentState, target.value), undefined, t);
        semanticValue.placeholder = semanticPlaceholder(semanticKind.value as SemanticKind, t);
    });
    semanticKind.addEventListener('change', () => {
        semanticValue.placeholder = semanticPlaceholder(semanticKind.value as SemanticKind, t);
    });
    draft.addEventListener('input', () => {lastDraftJson = draft.value;});

    if ((globalThis as unknown as {chrome?: {storage?: unknown}}).chrome?.storage) {
        initAnnotatorLocaleSync();
    }
    subscribeAnnotatorLocale(() => {
        applyStaticCopy();
        render(currentState);
    });

    input.session.subscribe(render);
    render(currentState);
    return root;
};

type Translator = (key: AnnotatorMessageKey, vars?: AnnotatorTranslationVars) => string;

const renderTargets = (
    document: Document,
    element: HTMLSelectElement,
    state: AnnotatorSessionState,
    preferred: string,
    t: Translator,
): void => {
    const targets = selectableTargets(state);
    element.replaceChildren();
    if (targets.length === 0) {
        element.appendChild(option(document, '', t('devPanel.pickTargetFirst')));
        return;
    }
    for (const target of targets) {
        element.appendChild(option(document, target.id, targetLabel(target)));
    }
    element.value = targets.some((target) => target.id === preferred) ? preferred : targets[0].id;
};

const selectableTargets = (state: AnnotatorSessionState): AnnotatorTarget[] => {
    const projection = state.projection;
    if (!projection) {return [];}
    const useful = projection.targets.filter((target) => semanticKinds(target).length > 0);
    if (projection.selection.status !== 'resolved') {
        return useful.filter((target) => target.kind === 'structural-root' || target.kind === 'field'
            || target.kind === 'action' || target.kind === 'column');
    }
    const selectedNodeId = projection.selection.nodeId;
    const direct = useful.filter((target) => target.nodeIds.includes(selectedNodeId));
    const componentIds = new Set(direct.map((target) => target.componentId).filter(Boolean));
    const roots = useful.filter((target) => target.kind === 'structural-root'
        && Boolean(target.componentId) && componentIds.has(target.componentId));
    const selection = useful.filter((target) => target.kind === 'selection-scope'
        && target.nodeIds.includes(selectedNodeId));
    return uniqueTargets([...roots, ...direct, ...selection]);
};

const semanticKinds = (target: AnnotatorTarget): SemanticKind[] => {
    if (target.kind === 'field' && target.domain === 'form') {return ['field'];}
    if (target.kind === 'column' && target.domain === 'table') {return ['column', 'primary-key'];}
    if (target.kind === 'action' && target.domain === 'form') {return ['action'];}
    if (target.kind === 'action' && target.domain === 'table') {return ['table-action'];}
    if (target.kind === 'structural-root' || target.kind === 'host' || target.kind === 'selection-scope') {
        return ['entity'];
    }
    return [];
};

const renderSemanticOptions = (
    document: Document,
    element: HTMLSelectElement,
    target: AnnotatorTarget | undefined,
    preferred: SemanticKind | undefined,
    t: Translator,
): void => {
    const kinds = target ? semanticKinds(target) : [];
    element.replaceChildren();
    if (kinds.length === 0) {
        element.appendChild(option(document, '', t('devPanel.noSupportedAnnotation')));
        return;
    }
    for (const kind of kinds) {element.appendChild(option(document, kind, semanticLabel(kind, t)));}
    element.value = preferred && kinds.includes(preferred) ? preferred : kinds[0];
};

const renderBindings = (
    document: Document,
    root: HTMLElement,
    draft: AnnotatorDraft | undefined,
    remove: (ruleId: string) => void,
    t: Translator,
): void => {
    root.replaceChildren();
    const items = draft?.annotation.bindings ?? [];
    if (items.length === 0) {
        root.appendChild(hint(document, t('devPanel.noAnnotationsYet')));
        return;
    }
    for (const binding of items) {
        const item = document.createElement('div');
        item.className = 'annotator-binding';
        const text = document.createElement('span');
        text.textContent = `${String(binding.ruleId)}  ${bindingSummary(binding, t)}`;
        const removeButton = button(document, t('devPanel.action.remove'), () => {
            remove(String(binding.ruleId));
        });
        item.append(text, removeButton);
        root.appendChild(item);
    }
};

const renderDiagnostics = (
    document: Document,
    root: HTMLElement,
    state: AnnotatorSessionState,
    t: Translator,
): void => {
    root.replaceChildren();
    const diagnostics = state.validation?.diagnostics ?? state.projection?.diagnostics ?? [];
    if (diagnostics.length === 0) {
        root.appendChild(hint(document, t('devPanel.noDiagnostics')));
        return;
    }
    for (const diagnostic of diagnostics.slice(0, 20)) {
        const item = document.createElement('div');
        item.className = `annotator-diagnostic ${diagnostic.severity}`;
        item.textContent = `${diagnostic.severity}: ${diagnostic.code} — ${diagnostic.message}`;
        root.appendChild(item);
    }
};

const semanticInput = (
    kind: SemanticKind,
    rawValue: string,
    rawDisplayName: string,
    pageKind: string,
    target: AnnotatorTarget,
    t: Translator,
): AnnotatorSemanticInput => {
    const value = required(rawValue, semanticPlaceholder(kind, t), t);
    const name = rawDisplayName.trim() || target.label;
    if (kind === 'entity') {
        return {
            kind,
            businessTag: value,
            entityKey: entityKeyFromBusinessTag(value),
            ...(name ? {displayName: name} : {}),
            entityKind: (target.domain === 'form' || target.domain === 'table'
                ? target.domain
                : pageKind) as Extract<AnnotatorSemanticInput, {kind: 'entity'}>['entityKind'],
        };
    }
    if (kind === 'field') {return {kind, fieldKey: value, ...(name ? {displayName: name} : {})};}
    if (kind === 'action') {return {kind, actionIntent: value, ...(name ? {displayName: name} : {})};}
    if (kind === 'column') {return {kind, fieldKey: value, ...(name ? {displayName: name} : {})};}
    if (kind === 'primary-key') {return {kind, fieldKey: value};}
    return {kind: 'table-action', actionIntent: value, ...(name ? {displayName: name} : {})};
};

const entityKeyFromBusinessTag = (businessTag: string): string => {
    const words = businessTag.trim().split(/[^A-Za-z0-9]+/u).filter(Boolean);
    const candidate = words.map((word, index) => index === 0
        ? word.charAt(0).toLowerCase() + word.slice(1)
        : word.charAt(0).toUpperCase() + word.slice(1)).join('');
    return /^[A-Za-z_]/u.test(candidate) ? candidate : `entity${candidate}`;
};

const editorDraft = (
    raw: string,
    profileName: string,
    pageKind: string,
    urlPattern: string,
    t: Translator,
): AnnotatorDraft => {
    const parsed = parseDraft(raw, profileName);
    const normalizedProfileName = profileName.trim() || parsed.profileName;
    if (!normalizedProfileName) {throw new Error(t('devPanel.error.profileRequired'));}
    return {
        ...parsed,
        profileName: normalizedProfileName,
        page: {
            kind: pageKind as NonNullable<AnnotatorDraft['page']>['kind'],
            ...(urlPattern.trim() ? {urlPattern: urlPattern.trim()} : {}),
        },
    };
};

const parseDraft = (raw: string, profileName: string): AnnotatorDraft => {
    if (!raw.trim()) {return emptyDraft(profileName.trim());}
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('annotator draft must be an object');
    }
    const record = value as Record<string, unknown>;
    const normalizedProfileName = typeof record.profileName === 'string' && record.profileName.trim()
        ? record.profileName.trim()
        : profileName.trim();
    if (!isArtifactPart(record.match, 'rules') || !isArtifactPart(record.annotation, 'bindings')) {
        throw new Error('annotator draft must contain V2 match.rules and annotation.bindings');
    }
    return {
        profileName: normalizedProfileName,
        page: record.page === undefined ? undefined : structuredClone(record.page) as AnnotatorDraft['page'],
        match: structuredClone(record.match) as AnnotatorDraft['match'],
        annotation: structuredClone(record.annotation) as AnnotatorDraft['annotation'],
    };
};

const removeRule = (draft: AnnotatorDraft, ruleId: string): AnnotatorDraft => {
    const removed = new Set([ruleId]);
    let changed = true;
    while (changed) {
        changed = false;
        for (const rule of draft.match.rules) {
            if (typeof rule.ruleId !== 'string' || typeof rule.within !== 'string') {continue;}
            if (removed.has(rule.within) && !removed.has(rule.ruleId)) {
                removed.add(rule.ruleId);
                changed = true;
            }
        }
    }
    return {
        ...structuredClone(draft),
        match: {version: 2, rules: draft.match.rules.filter((rule) =>
            typeof rule.ruleId !== 'string' || !removed.has(rule.ruleId))},
        annotation: {version: 2, bindings: draft.annotation.bindings.filter((binding) =>
            typeof binding.ruleId !== 'string' || !removed.has(binding.ruleId))},
    };
};

const currentTarget = (state: AnnotatorSessionState, targetId: string): AnnotatorTarget | undefined =>
    state.projection?.targets.find((target) => target.id === targetId);

const selectionText = (state: AnnotatorSessionState, t: Translator): string => {
    const selection = state.projection?.selection;
    if (!selection || selection.status === 'none') {return t('devPanel.selectionNone');}
    if (selection.status === 'resolved') {return t('devPanel.selectionResolved', {nodeId: selection.nodeId});}
    if (selection.status === 'ambiguous') {
        return t('devPanel.selectionAmbiguous', {nodes: selection.candidateNodeIds.join(', ')});
    }
    return t('devPanel.selectionStale');
};

const stateSummary = (state: AnnotatorSessionState): string => {
    const identity = state.projection?.identity;
    const validation = state.validation ? ` validation=${state.validation.ok ? 'ok' : 'invalid'}` : '';
    const error = state.error ? ` error=${state.error}` : '';
    return `status=${state.status} epoch=${identity?.pageEpoch ?? '-'} revision=${identity ? String(identity.captureRevision) : '-'}${validation}${error}`;
};

const targetLabel = (target: AnnotatorTarget): string =>
    `${target.kind}${target.domain ? `/${target.domain}` : ''}: ${target.label ?? target.memberId ?? target.id}`;

const semanticLabel = (kind: SemanticKind, t: Translator): string => ({
    entity: t('devPanel.semantic.entity'),
    field: t('devPanel.semantic.field'),
    action: t('devPanel.semantic.action'),
    column: t('devPanel.semantic.column'),
    'primary-key': t('devPanel.semantic.primary-key'),
    'table-action': t('devPanel.semantic.table-action'),
})[kind];

const semanticPlaceholder = (kind: SemanticKind, t: Translator): string => ({
    entity: t('devPanel.placeholder.entity'),
    field: t('devPanel.placeholder.field'),
    action: t('devPanel.placeholder.action'),
    column: t('devPanel.placeholder.column'),
    'primary-key': t('devPanel.placeholder.primary-key'),
    'table-action': t('devPanel.placeholder.table-action'),
})[kind];

const bindingSummary = (binding: Record<string, unknown>, t: Translator): string => [
    binding.businessTag, binding.fieldKey, binding.actionIntent,
    binding.primaryKey ? t('devPanel.bindingPrimaryKey') : undefined,
    Array.isArray(binding.columns) ? t('devPanel.bindingColumns', {count: binding.columns.length}) : undefined,
].filter(Boolean).join(' · ');

const emptyDraft = (profileName: string): AnnotatorDraft => ({
    profileName,
    match: {version: 2, rules: []},
    annotation: {version: 2, bindings: []},
});

const isArtifactPart = (value: unknown, collection: 'rules' | 'bindings'): boolean =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    && (value as Record<string, unknown>).version === 2
    && Array.isArray((value as Record<string, unknown>)[collection]);

const section = (
    document: Document,
    titleText: string,
    ...children: Node[]
): {root: HTMLElement; title: HTMLElement} => {
    const root = document.createElement('div');
    root.className = 'annotator-section';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = titleText;
    root.append(title, ...children);
    return {root, title};
};

const row = (document: Document): HTMLElement => {
    const root = document.createElement('div');
    root.className = 'annotator-actions';
    return root;
};

const textInput = (document: Document, placeholder: string): HTMLInputElement => {
    const element = document.createElement('input');
    element.placeholder = placeholder;
    return element;
};

const select = (document: Document, values: Array<[string, string]>): HTMLSelectElement => {
    const element = document.createElement('select');
    for (const [value, label] of values) {element.appendChild(option(document, value, label));}
    return element;
};

const option = (document: Document, value: string, label: string): HTMLOptionElement => {
    const element = document.createElement('option');
    element.value = value;
    element.textContent = label;
    return element;
};

const button = (
    document: Document,
    label: string,
    action: () => void | Promise<void>,
    primary = false,
): HTMLButtonElement => {
    const element = document.createElement('button');
    element.textContent = label;
    if (primary) {element.classList.add('primary');}
    element.addEventListener('click', () => {
        element.removeAttribute('data-error');
        void Promise.resolve(action()).catch((error: unknown) => {
            element.setAttribute('data-error', error instanceof Error ? error.message : String(error));
        });
    });
    return element;
};

const hint = (document: Document, text: string): HTMLElement => {
    const element = document.createElement('div');
    element.className = 'hint';
    element.textContent = text;
    return element;
};

const required = (value: string, field: string, t: Translator): string => {
    const normalized = value.trim();
    if (!normalized) {throw new Error(t('devPanel.error.fieldRequired', {field}));}
    return normalized;
};

const uniqueTargets = (targets: AnnotatorTarget[]): AnnotatorTarget[] => {
    const seen = new Set<string>();
    return targets.filter((target) => {
        if (seen.has(target.id)) {return false;}
        seen.add(target.id);
        return true;
    });
};
