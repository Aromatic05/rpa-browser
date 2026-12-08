export const DEFAULT_COMPACT_SNAPSHOT_MAX_CHARS = 40_000;

const MAX_NAME_CHARS = 120;
const MAX_VALUE_CHARS = 80;
const MAX_PLACEHOLDER_CHARS = 80;
const MAX_HREF_CHARS = 80;
const MAX_TEXT_CHARS = 100;
const MAX_SUMMARY_ACTIONS = 8;
const MAX_SUMMARY_COLUMNS = 12;
const MAX_SUMMARY_ENTITY_NODES = 6;

const COLLAPSIBLE_ROLES = new Set([
    '',
    'generic',
    'none',
    'presentation',
    'div',
    'span',
]);

const NON_COLLAPSIBLE_TAGS = new Set([
    'a',
    'aside',
    'button',
    'details',
    'dialog',
    'fieldset',
    'footer',
    'form',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'header',
    'iframe',
    'input',
    'label',
    'legend',
    'main',
    'nav',
    'optgroup',
    'option',
    'select',
    'summary',
    'table',
    'td',
    'textarea',
    'th',
    'tr',
]);

const SELECT_CONTROL_KINDS = new Set([
    'native_select',
    'custom_select',
    'checkbox_group',
    'radio_group',
]);

const TOGGLE_ROLES = new Set([
    'checkbox',
    'radio',
    'switch',
    'menuitemcheckbox',
    'menuitemradio',
]);

const VALUE_ROLES = new Set([
    'textbox',
    'searchbox',
    'combobox',
    'spinbutton',
    'slider',
    'listbox',
]);

const NON_VALUE_INPUT_TYPES = new Set([
    'checkbox',
    'radio',
    'button',
    'submit',
    'reset',
    'image',
    'hidden',
]);

const SELECTABLE_ITEM_ROLES = new Set([
    'option',
    'tab',
    'treeitem',
    'row',
    'gridcell',
]);

const CONTROL_ID_PATTERN = /^control:(native_select|custom_select|checkbox_group|radio_group)(?::(.*))?$/u;

type UnknownRecord = Record<string, unknown>;

type RenderContext = {
    entityByNodeId: Map<string, string>;
    controlKindByControlId: Map<string, string>;
    componentRootNodeIds: Set<string>;
    visited: Set<unknown>;
};

const isRecord = (value: unknown): value is UnknownRecord =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

const readString = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined;

const cleanText = (value: unknown): string | undefined => {
    if (typeof value !== 'string') {return undefined;}
    const normalized = value.replace(/\s+/gu, ' ').trim();
    return normalized.length > 0 ? normalized : undefined;
};

const capString = (value: string, maxChars: number): string => {
    if (value.length <= maxChars) {return value;}
    return `${value.slice(0, Math.max(0, maxChars - 1))}…`;
};

const normalizeForDedup = (value: string | undefined): string =>
    (value ?? '').replace(/\s+/gu, ' ').trim().toLowerCase();

const formatToken = (value: string): string =>
    /[\s\]"']/u.test(value) ? JSON.stringify(value) : value;

const parseBooleanState = (value: unknown): boolean | undefined => {
    if (typeof value === 'boolean') {return value;}
    if (typeof value !== 'string') {return undefined;}
    const lower = value.trim().toLowerCase();
    if (lower === 'true') {return true;}
    if (lower === 'false') {return false;}
    return undefined;
};

const parseTriState = (value: unknown): 'true' | 'false' | 'mixed' | undefined => {
    const bool = parseBooleanState(value);
    if (bool !== undefined) {return bool ? 'true' : 'false';}
    if (typeof value === 'string' && value.trim().toLowerCase() === 'mixed') {return 'mixed';}
    return undefined;
};

const hasHtmlBooleanAttr = (attrs: UnknownRecord | undefined, key: string): boolean => {
    if (!attrs || !Object.prototype.hasOwnProperty.call(attrs, key)) {return false;}
    const val = attrs[key];
    if (typeof val === 'boolean') {return val;}
    if (typeof val !== 'string') {return Boolean(val);}
    const lower = val.trim().toLowerCase();
    return lower !== 'false' && lower !== '0';
};

const isSnapshotProjection = (value: unknown): value is UnknownRecord =>
    isRecord(value) && value.schemaVersion === 2 && isRecord(value.meta);

const unwrapSnapshotProjection = (result: unknown): UnknownRecord | null => {
    if (isSnapshotProjection(result)) {return result;}
    if (!isRecord(result)) {return null;}
    if (result.ok === false) {return null;}

    if (isSnapshotProjection(result.projection)) {
        return result.projection;
    }

    if (isSnapshotProjection(result.data)) {
        return result.data;
    }

    if (Array.isArray(result.results)) {
        for (const entry of result.results) {
            if (!isRecord(entry) || entry.ok === false) {continue;}
            if (isSnapshotProjection(entry.data)) {return entry.data;}
            if (isRecord(entry.data) && isSnapshotProjection(entry.data.projection)) {
                return entry.data.projection;
            }
        }
    }

    return null;
};

const countTreeNodes = (nodes: readonly unknown[]): number => {
    let count = 0;
    const seen = new Set<unknown>();
    const visit = (node: unknown): void => {
        if (!isRecord(node) || seen.has(node)) {return;}
        seen.add(node);
        count += 1;
        if (Array.isArray(node.children)) {
            for (const child of node.children) {visit(child);}
        }
    };
    for (const root of nodes) {visit(root);}
    return count;
};

const buildRenderContext = (projection: UnknownRecord): RenderContext => {
    const entityByNodeId = new Map<string, string>();
    const controlKindByControlId = new Map<string, string>();
    const componentRootNodeIds = new Set<string>();

    const semantics = Array.isArray(projection.semantics) ? projection.semantics : [];
    for (const binding of semantics) {
        if (!isRecord(binding)) {continue;}
        const annotation = isRecord(binding.annotation) ? binding.annotation : undefined;
        const tag = cleanText(annotation?.businessTag)
            ?? cleanText(binding.businessTag)
            ?? cleanText(annotation?.entityKey)
            ?? cleanText(binding.id);
        if (!tag || !Array.isArray(binding.nodeIds)) {continue;}
        for (const nodeId of binding.nodeIds) {
            if (typeof nodeId === 'string' && nodeId.length > 0 && !entityByNodeId.has(nodeId)) {
                entityByNodeId.set(nodeId, tag);
            }
        }
    }

    const components = isRecord(projection.components) ? projection.components : undefined;
    const forms = Array.isArray(components?.forms) ? components.forms : [];
    for (const form of forms) {
        if (isRecord(form) && typeof form.rootNodeId === 'string') {
            componentRootNodeIds.add(form.rootNodeId);
        }
    }
    const tables = Array.isArray(components?.tables) ? components.tables : [];
    for (const table of tables) {
        if (!isRecord(table)) {continue;}
        if (typeof table.rootNodeId === 'string') {
            componentRootNodeIds.add(table.rootNodeId);
        }
        const slots = Array.isArray(table.controlSlots) ? table.controlSlots : [];
        for (const slot of slots) {
            if (!isRecord(slot)) {continue;}
            const kind = cleanText(slot.controlKind);
            if (!kind || !SELECT_CONTROL_KINDS.has(kind) || !Array.isArray(slot.controlIds)) {continue;}
            for (const controlId of slot.controlIds) {
                if (typeof controlId === 'string' && !controlKindByControlId.has(controlId)) {
                    controlKindByControlId.set(controlId, kind);
                }
            }
        }
    }

    return {
        entityByNodeId,
        controlKindByControlId,
        componentRootNodeIds,
        visited: new Set<unknown>(),
    };
};

const resolveSelectControlKind = (
    node: UnknownRecord,
    role: string,
    tag: string,
    ctx: RenderContext,
): string | undefined => {
    const directKind = cleanText(node.controlKind)
        ?? (isRecord(node.control) ? cleanText(node.control.kind) : undefined);
    if (directKind && SELECT_CONTROL_KINDS.has(directKind)) {
        return directKind;
    }

    const nodeId = readString(node.nodeId) ?? '';
    const controlIds = Array.isArray(node.controlIds) ? node.controlIds : [];
    for (const rawControlId of controlIds) {
        if (typeof rawControlId !== 'string') {continue;}
        const slotKind = ctx.controlKindByControlId.get(rawControlId);
        if (slotKind && SELECT_CONTROL_KINDS.has(slotKind)) {
            return slotKind;
        }
        const match = CONTROL_ID_PATTERN.exec(rawControlId);
        if (!match) {continue;}
        const kind = match[1];
        const suffix = match.at(2) ?? '';
        if (kind === 'radio_group' || kind === 'checkbox_group') {
            if (!suffix || !suffix.startsWith('obs:') || suffix === nodeId) {
                return kind;
            }
        } else if (!suffix || !suffix.startsWith('obs:') || suffix === nodeId || role === 'combobox' || tag === 'select') {
            return kind;
        }
    }

    if (tag === 'select') {return 'native_select';}
    return undefined;
};

const collectSelectedOptionLabels = (node: UnknownRecord): string[] => {
    const labels: string[] = [];
    const seen = new Set<unknown>();
    const visit = (current: unknown): void => {
        if (!isRecord(current) || seen.has(current)) {return;}
        seen.add(current);
        const tag = (readString(current.tag) ?? '').trim().toLowerCase();
        const role = (readString(current.role) ?? '').trim().toLowerCase();
        if (tag === 'option' || role === 'option') {
            const runtime = isRecord(current.runtimeState) ? current.runtimeState : undefined;
            const attrs = isRecord(current.attributes) ? current.attributes : undefined;
            const isSelected = parseBooleanState(runtime?.selected) === true
                || parseBooleanState(runtime?.ariaSelected) === true
                || parseBooleanState(attrs?.['aria-selected']) === true
                || hasHtmlBooleanAttr(attrs, 'selected')
                || current.selected === true;
            if (isSelected) {
                const label = cleanText(current.text)
                    ?? cleanText(current.name)
                    ?? cleanText(attrs?.label)
                    ?? cleanText(attrs?.value);
                if (label) {labels.push(label);}
            }
        }
        if (Array.isArray(current.children)) {
            for (const child of current.children) {visit(child);}
        }
    };
    if (Array.isArray(node.children)) {
        for (const child of node.children) {visit(child);}
    }
    return labels;
};

const isUsefulHref = (href: string | undefined): href is string => {
    if (!href) {return false;}
    const trimmed = href.trim();
    if (!trimmed || trimmed === '#') {return false;}
    return !/^javascript:/iu.test(trimmed);
};

type ExtractedNodeInfo = {
    nodeId: string;
    role: string;
    tag: string;
    name?: string;
    text?: string;
    value?: string;
    placeholder?: string;
    checked?: 'true' | 'false' | 'mixed';
    selectedValue?: string | string[];
    selectedBool?: boolean;
    disabled: boolean;
    readonly: boolean;
    expanded?: boolean;
    controlKind?: string;
    href?: string;
    entity?: string;
    contentRef?: string;
    hasControls: boolean;
    isInteractiveAttr: boolean;
};

const extractNodeInfo = (node: UnknownRecord, ctx: RenderContext): ExtractedNodeInfo => {
    const nodeId = readString(node.nodeId) ?? '';
    const role = (readString(node.role) ?? '').trim().toLowerCase();
    const tag = (readString(node.tag) ?? '').trim().toLowerCase();
    const name = cleanText(node.name);
    const text = cleanText(node.text);
    const attrs = isRecord(node.attributes) ? node.attributes : undefined;
    const runtime = isRecord(node.runtimeState) ? node.runtimeState : undefined;
    const inputType = (readString(runtime?.type) ?? readString(attrs?.type) ?? '').trim().toLowerCase();
    const controlKind = resolveSelectControlKind(node, role, tag, ctx);

    const isToggle = TOGGLE_ROLES.has(role)
        || (tag === 'input' && (inputType === 'checkbox' || inputType === 'radio'));
    const isSelectLike = tag === 'select'
        || role === 'combobox'
        || controlKind === 'native_select'
        || controlKind === 'custom_select';
    const isValueBearing = !isToggle && (
        VALUE_ROLES.has(role)
        || tag === 'textarea'
        || tag === 'select'
        || (tag === 'input' && !NON_VALUE_INPUT_TYPES.has(inputType))
        || attrs?.contenteditable === 'true'
    );

    let rawValue: string | undefined;
    if (!isToggle) {
        if (typeof runtime?.value === 'string') {
            rawValue = runtime.value;
        } else if (typeof runtime?.contentEditableText === 'string') {
            rawValue = runtime.contentEditableText;
        } else if (isValueBearing) {
            rawValue = readString(attrs?.value) ?? readString(node.value);
        }
    }
    const value = rawValue !== undefined && rawValue.length > 0 ? rawValue : undefined;

    const rawPlaceholder = cleanText(attrs?.placeholder) ?? cleanText(node.placeholder);
    const placeholder = !value && rawPlaceholder && normalizeForDedup(rawPlaceholder) !== normalizeForDedup(name)
        ? rawPlaceholder
        : undefined;

    const explicitChecked = parseTriState(runtime?.checked)
        ?? parseTriState(runtime?.ariaChecked)
        ?? parseTriState(attrs?.['aria-checked'])
        ?? parseTriState(node.checked)
        ?? (hasHtmlBooleanAttr(attrs, 'checked') ? 'true' : undefined);
    const checked = explicitChecked ?? (isToggle ? 'false' : undefined);

    let selectedValue: string | string[] | undefined;
    let selectedBool: boolean | undefined;
    if (isSelectLike) {
        const fromLabels = Array.isArray(node.selectedLabels)
            ? node.selectedLabels.map((item) => cleanText(item)).filter((item): item is string => Boolean(item))
            : [];
        const fromValues = Array.isArray(node.selectedValues)
            ? node.selectedValues.map((item) => cleanText(item)).filter((item): item is string => Boolean(item))
            : [];
        const popupSelected = cleanText(runtime?.popupSelectedText) ?? cleanText(runtime?.ariaValueText);
        const optionLabels = tag === 'select' || controlKind === 'native_select'
            ? collectSelectedOptionLabels(node)
            : [];
        const directSelected = cleanText(node.selected);
        if (fromLabels.length > 0) {
            selectedValue = fromLabels.length === 1 ? fromLabels[0] : fromLabels;
        } else if (popupSelected) {
            selectedValue = popupSelected;
        } else if (optionLabels.length > 0) {
            selectedValue = optionLabels.length === 1 ? optionLabels[0] : optionLabels;
        } else if (fromValues.length > 0) {
            selectedValue = fromValues.length === 1 ? fromValues[0] : fromValues;
        } else if (directSelected) {
            selectedValue = directSelected;
        }
    } else if (SELECTABLE_ITEM_ROLES.has(role) || tag === 'option') {
        const isSelected = parseBooleanState(runtime?.selected) === true
            || parseBooleanState(runtime?.ariaSelected) === true
            || parseBooleanState(attrs?.['aria-selected']) === true
            || hasHtmlBooleanAttr(attrs, 'selected')
            || node.selected === true;
        if (isSelected) {selectedBool = true;}
    }

    const disabled = parseBooleanState(runtime?.disabled) === true
        || parseBooleanState(attrs?.['aria-disabled']) === true
        || hasHtmlBooleanAttr(attrs, 'disabled')
        || node.disabled === true;

    const readonly = parseBooleanState(runtime?.readonly) === true
        || parseBooleanState(attrs?.['aria-readonly']) === true
        || hasHtmlBooleanAttr(attrs, 'readonly')
        || node.readonly === true;

    const expanded = parseBooleanState(runtime?.ariaExpanded)
        ?? parseBooleanState(attrs?.['aria-expanded'])
        ?? parseBooleanState(node.expanded);

    const rawHref = (role === 'link' || tag === 'a')
        ? cleanText(attrs?.href) ?? cleanText(node.href)
        : undefined;
    const href = isUsefulHref(rawHref) ? rawHref : undefined;

    const entity = ctx.entityByNodeId.get(nodeId) ?? cleanText(node.businessTag);
    const contentRef = cleanText(node.contentRef);
    const hasControls = Array.isArray(node.controlIds) && node.controlIds.length > 0;

    const tabindexRaw = readString(attrs?.tabindex);
    const tabindexNum = tabindexRaw !== undefined ? Number(tabindexRaw) : Number.NaN;
    const isInteractiveAttr = (Number.isFinite(tabindexNum) && tabindexNum >= 0)
        || attrs?.contenteditable === 'true';

    return {
        nodeId,
        role,
        tag,
        name,
        text,
        value,
        placeholder,
        checked,
        selectedValue,
        selectedBool,
        disabled,
        readonly,
        expanded,
        controlKind,
        href,
        entity,
        contentRef,
        hasControls,
        isInteractiveAttr,
    };
};

const isCollapsibleScaffolding = (info: ExtractedNodeInfo, ctx: RenderContext): boolean => {
    if (!COLLAPSIBLE_ROLES.has(info.role)) {return false;}
    if (NON_COLLAPSIBLE_TAGS.has(info.tag)) {return false;}
    if (info.name || info.text || info.value || info.placeholder || info.href) {return false;}
    if (info.checked !== undefined || info.selectedValue !== undefined || info.selectedBool !== undefined) {return false;}
    if (info.disabled || info.readonly || info.expanded !== undefined) {return false;}
    if (info.entity || info.controlKind || info.hasControls || info.isInteractiveAttr) {return false;}
    if (info.nodeId && ctx.componentRootNodeIds.has(info.nodeId)) {return false;}
    return true;
};

const formatNodeLine = (info: ExtractedNodeInfo, depth: number): string => {
    const indent = '  '.repeat(depth);
    const labelRole = info.role && !COLLAPSIBLE_ROLES.has(info.role)
        ? info.role
        : info.tag || info.role || 'node';

    const parts: string[] = [`${indent}${labelRole}`];
    if (info.name) {
        parts.push(JSON.stringify(capString(info.name, MAX_NAME_CHARS)));
    }
    if (info.nodeId) {
        parts.push(`[${info.nodeId}]`);
    }

    const selectedFlat = typeof info.selectedValue === 'string'
        ? info.selectedValue
        : Array.isArray(info.selectedValue)
            ? info.selectedValue.join(', ')
            : undefined;

    if (info.value !== undefined && normalizeForDedup(info.value) !== normalizeForDedup(selectedFlat)) {
        parts.push(`val=${JSON.stringify(capString(info.value, MAX_VALUE_CHARS))}`);
    }
    if (info.placeholder) {
        parts.push(`placeholder=${JSON.stringify(capString(info.placeholder, MAX_PLACEHOLDER_CHARS))}`);
    }
    if (info.checked !== undefined) {
        parts.push(`checked=${info.checked}`);
    }
    if (info.selectedValue !== undefined) {
        const formattedSelected = Array.isArray(info.selectedValue)
            ? JSON.stringify(info.selectedValue.map((item) => capString(item, 40)))
            : JSON.stringify(capString(info.selectedValue, MAX_VALUE_CHARS));
        parts.push(`selected=${formattedSelected}`);
    } else if (info.selectedBool) {
        parts.push('selected=true');
    }
    if (info.disabled) {
        parts.push('disabled');
    }
    if (info.readonly) {
        parts.push('readonly');
    }
    if (info.expanded !== undefined) {
        parts.push(`expanded=${info.expanded ? 'true' : 'false'}`);
    }
    if (info.controlKind) {
        parts.push(`control=${info.controlKind}`);
    }
    if (info.href) {
        parts.push(`href=${JSON.stringify(capString(info.href, MAX_HREF_CHARS))}`);
    }
    if (info.entity) {
        parts.push(`entity=${formatToken(info.entity)}`);
    }
    if (info.text) {
        const normText = normalizeForDedup(info.text);
        const normName = normalizeForDedup(info.name);
        const normVal = normalizeForDedup(info.value);
        const normSel = normalizeForDedup(selectedFlat);
        const duplicated = (normName.length > 0 && (normName === normText || normName.includes(normText)))
            || (normVal.length > 0 && normVal === normText)
            || (normSel.length > 0 && normSel === normText);
        if (!duplicated) {
            parts.push(`text=${JSON.stringify(capString(info.text, MAX_TEXT_CHARS))}`);
        }
    }
    if (info.contentRef) {
        parts.push(`contentRef=${formatToken(info.contentRef)}`);
    }

    return parts.join(' ');
};

const renderTree = (
    nodes: readonly unknown[],
    depth: number,
    ctx: RenderContext,
    lines: string[],
): void => {
    for (const rawNode of nodes) {
        if (!isRecord(rawNode) || ctx.visited.has(rawNode)) {continue;}
        ctx.visited.add(rawNode);

        const info = extractNodeInfo(rawNode, ctx);
        const children = Array.isArray(rawNode.children) ? rawNode.children : [];
        if (isCollapsibleScaffolding(info, ctx)) {
            renderTree(children, depth, ctx, lines);
            continue;
        }
        lines.push(formatNodeLine(info, depth));
        if (children.length > 0) {
            renderTree(children, depth + 1, ctx, lines);
        }
    }
};

const formatFormsSummary = (forms: readonly unknown[]): string | null => {
    const entries: string[] = [];
    for (const form of forms) {
        if (!isRecord(form)) {continue;}
        const id = cleanText(form.id) ?? 'form';
        const rootNodeId = cleanText(form.rootNodeId);
        const fields = Array.isArray(form.fields) ? form.fields : [];
        const actions = Array.isArray(form.actions) ? form.actions : [];
        const actionSummaries: string[] = [];
        for (const action of actions.slice(0, MAX_SUMMARY_ACTIONS)) {
            if (!isRecord(action)) {continue;}
            const role = cleanText(action.structuralRole) ?? 'action';
            const nodeId = cleanText(action.nodeId);
            actionSummaries.push(nodeId ? `${role}:[${nodeId}]` : role);
        }
        if (actions.length > MAX_SUMMARY_ACTIONS) {
            actionSummaries.push(`+${String(actions.length - MAX_SUMMARY_ACTIONS)} more`);
        }
        const rootPart = rootNodeId ? ` [${rootNodeId}]` : '';
        const actionPart = actionSummaries.length > 0
            ? ` actions=${String(actions.length)}(${actionSummaries.join(', ')})`
            : ` actions=${String(actions.length)}`;
        entries.push(`${id}${rootPart} fields=${String(fields.length)}${actionPart}`);
    }
    return entries.length > 0 ? `[forms] ${entries.join('; ')}` : null;
};

const formatTablesSummary = (tables: readonly unknown[]): string | null => {
    const entries: string[] = [];
    for (const table of tables) {
        if (!isRecord(table)) {continue;}
        const id = cleanText(table.id) ?? 'table';
        const rootNodeId = cleanText(table.rootNodeId);
        const columns = Array.isArray(table.columns) ? table.columns : [];
        const headers = columns
            .slice(0, MAX_SUMMARY_COLUMNS)
            .map((col) => (isRecord(col) ? cleanText(col.name) ?? cleanText(col.id) ?? '' : ''))
            .filter(Boolean);
        const headerSuffix = columns.length > MAX_SUMMARY_COLUMNS
            ? ` (+${String(columns.length - MAX_SUMMARY_COLUMNS)})`
            : '';
        const rows = Array.isArray(table.rows) ? table.rows : [];
        const rowCollection = isRecord(table.rowCollection) ? table.rowCollection : undefined;
        const totalRows = typeof rowCollection?.total === 'number' ? rowCollection.total : rows.length;
        const rootPart = rootNodeId ? ` [${rootNodeId}]` : '';
        const colsPart = ` cols=${JSON.stringify(headers)}${headerSuffix}`;
        const rowsPart = totalRows !== rows.length
            ? ` rows=${String(rows.length)}/${String(totalRows)}`
            : ` rows=${String(rows.length)}`;
        entries.push(`${id}${rootPart}${colsPart}${rowsPart}`);
    }
    return entries.length > 0 ? `[tables] ${entries.join('; ')}` : null;
};

const formatEntitiesSummary = (semantics: readonly unknown[]): string | null => {
    const entries: string[] = [];
    for (const binding of semantics) {
        if (!isRecord(binding)) {continue;}
        const annotation = isRecord(binding.annotation) ? binding.annotation : undefined;
        const businessTag = cleanText(annotation?.businessTag)
            ?? cleanText(binding.businessTag)
            ?? cleanText(annotation?.entityKey)
            ?? cleanText(binding.id);
        if (!businessTag) {continue;}
        const kind = cleanText(annotation?.kind) ?? cleanText(binding.kind) ?? cleanText(binding.domain);
        const rawNodeIds = Array.isArray(binding.nodeIds)
            ? binding.nodeIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
            : [];
        const shownNodes = rawNodeIds.slice(0, MAX_SUMMARY_ENTITY_NODES).map((id) => `[${id}]`);
        if (rawNodeIds.length > MAX_SUMMARY_ENTITY_NODES) {
            shownNodes.push(`+${String(rawNodeIds.length - MAX_SUMMARY_ENTITY_NODES)} more`);
        }
        const kindPart = kind ? ` kind=${formatToken(kind)}` : '';
        const nodesPart = shownNodes.length > 0 ? ` nodes=${shownNodes.join(',')}` : '';
        entries.push(`${formatToken(businessTag)}${kindPart}${nodesPart}`);
    }
    return entries.length > 0 ? `[entities] ${entries.join('; ')}` : null;
};

const enforceBudget = (lines: readonly string[], maxVisibleChars: number): string => {
    const fullText = lines.join('\n');
    if (fullText.length <= maxVisibleChars) {return fullText;}
    if (maxVisibleChars <= 0) {return '';}

    const totalLines = lines.length;
    const prefixLengths: number[] = new Array<number>(totalLines + 1).fill(0);
    for (let index = 0; index < totalLines; index += 1) {
        prefixLengths[index + 1] = prefixLengths[index] + lines[index].length + (index > 0 ? 1 : 0);
    }

    const buildFooter = (keepCount: number): string => {
        const omittedLines = totalLines - keepCount;
        const omittedChars = fullText.length - prefixLengths[keepCount];
        return `\n[... truncated ${String(omittedLines)} lines (${String(omittedChars)} chars omitted); narrow with contain="<nodeId>" or filter={role,text}]`;
    };

    let low = 1;
    let high = totalLines - 1;
    let best = 0;
    while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const candidateLength = prefixLengths[mid] + buildFooter(mid).length;
        if (candidateLength <= maxVisibleChars) {
            best = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    if (best >= 1) {
        return `${lines.slice(0, best).join('\n')}${buildFooter(best)}`;
    }

    const header = lines[0] ?? '';
    if (header.length <= maxVisibleChars) {return header;}
    return header.slice(0, maxVisibleChars);
};

/**
 * Parses the line-1 header emitted by `formatCompactBrowserSnapshot`:
 * `[snapshot pageEpoch=<epoch> rev=<rev> mode=<mode> url="<url>" nodes=<inc>/<tot>...]`
 */
export const parseCompactSnapshotHeader = (rawText: string): Record<string, unknown> | null => {
    const firstLine = rawText.split(/\r?\n/u, 1)[0]?.trim() ?? '';
    if (!firstLine.startsWith('[snapshot ') || !firstLine.endsWith(']')) {return null;}
    const body = firstLine.slice('[snapshot '.length, -1);

    const meta: Record<string, unknown> = {};
    const urlMatch = /\burl=("(?:\\.|[^"\\])*")/u.exec(body);
    if (urlMatch) {
        try {
            const parsedUrl = JSON.parse(urlMatch[1]) as unknown;
            if (typeof parsedUrl === 'string' && parsedUrl.length > 0) {
                meta.url = parsedUrl;
            }
        } catch {
            // Ignore malformed quoted URL
        }
    }

    // Strip the quoted url value before scanning simple key=value tokens so
    // query strings inside the URL cannot collide with header tokens.
    const bodyWithoutUrl = urlMatch
        ? `${body.slice(0, urlMatch.index)} ${body.slice(urlMatch.index + urlMatch[0].length)}`
        : body;

    const epochMatch = /\bpageEpoch=([^\s\]]+)/u.exec(bodyWithoutUrl);
    if (epochMatch) {
        meta.pageEpoch = epochMatch[1];
    }

    const revMatch = /\brev=(-?\d+)\b/u.exec(bodyWithoutUrl);
    if (revMatch) {
        const rev = Number(revMatch[1]);
        if (Number.isFinite(rev)) {meta.captureRevision = rev;}
    }

    const modeMatch = /\bmode=([^\s\]]+)/u.exec(bodyWithoutUrl);
    if (modeMatch && modeMatch[1].length > 0) {
        meta.mode = modeMatch[1];
    }

    return meta;
};

/**
 * Projects a Snapshot V2 projection (or diff) into a compact, devshell-style
 * indented semantic tree for model-visible tool results. Returns `null` when
 * `result` is not a genuine Snapshot V2 payload (`schemaVersion === 2 && meta`).
 */
export const formatCompactBrowserSnapshot = (
    result: unknown,
    maxVisibleChars = DEFAULT_COMPACT_SNAPSHOT_MAX_CHARS,
): string | null => {
    const projection = unwrapSnapshotProjection(result);
    if (!projection) {return null;}

    const meta = projection.meta as UnknownRecord;
    const roots = Array.isArray(projection.roots) ? projection.roots : [];
    const pageEpoch = typeof meta.pageEpoch === 'string' || typeof meta.pageEpoch === 'number'
        ? String(meta.pageEpoch)
        : 'unknown';
    const captureRevision = typeof meta.captureRevision === 'number' && Number.isFinite(meta.captureRevision)
        ? meta.captureRevision
        : 0;
    const mode = cleanText(meta.viewMode) ?? cleanText(meta.mode) ?? 'full';
    const pageUrl = readString(meta.pageUrl) ?? readString(meta.url) ?? '';
    const includedCount = typeof meta.includedNodeCount === 'number' && Number.isFinite(meta.includedNodeCount)
        ? meta.includedNodeCount
        : countTreeNodes(roots);
    const totalCount = typeof meta.totalNodeCount === 'number' && Number.isFinite(meta.totalNodeCount)
        ? meta.totalNodeCount
        : includedCount;
    const isDiff = meta.mode === 'diff';
    const changedCount = typeof meta.changedNodeCount === 'number' && Number.isFinite(meta.changedNodeCount)
        ? meta.changedNodeCount
        : 0;

    const headerSuffix = isDiff ? ` diff=true changed=${String(changedCount)}` : '';
    const header = `[snapshot pageEpoch=${formatToken(pageEpoch)} rev=${String(captureRevision)} mode=${formatToken(mode)} url=${JSON.stringify(pageUrl)} nodes=${String(includedCount)}/${String(totalCount)}${headerSuffix}]`;

    const lines: string[] = [header];
    const ctx = buildRenderContext(projection);
    renderTree(roots, 0, ctx, lines);

    if (isDiff) {
        const removed = Array.isArray(meta.removedNodeKeys)
            ? meta.removedNodeKeys.filter((item): item is string => typeof item === 'string' && item.length > 0)
            : [];
        if (removed.length > 0) {
            const shown = removed.slice(0, 10).join(', ');
            const extra = removed.length > 10 ? `, +${String(removed.length - 10)} more` : '';
            lines.push(`[removed ${String(removed.length)}] ${shown}${extra}`);
        } else if (lines.length === 1 && changedCount === 0) {
            lines.push('(no changes)');
        }
    }

    const components = isRecord(projection.components) ? projection.components : undefined;
    if (Array.isArray(components?.forms) && components.forms.length > 0) {
        const formsLine = formatFormsSummary(components.forms);
        if (formsLine) {lines.push(formsLine);}
    }
    if (Array.isArray(components?.tables) && components.tables.length > 0) {
        const tablesLine = formatTablesSummary(components.tables);
        if (tablesLine) {lines.push(tablesLine);}
    }
    if (Array.isArray(projection.semantics) && projection.semantics.length > 0) {
        const entitiesLine = formatEntitiesSummary(projection.semantics);
        if (entitiesLine) {lines.push(entitiesLine);}
    }

    const collections = Array.isArray(projection.collections) ? projection.collections : [];
    const hasOmitted = includedCount < totalCount
        || collections.some((item) => isRecord(item) && typeof item.omitted === 'number' && item.omitted > 0);
    if (hasOmitted) {
        lines.push('[hint: use contain="<nodeId>" or filter={role,text} to inspect a specific region]');
    }

    return enforceBudget(lines, maxVisibleChars);
};
