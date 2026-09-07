import type {
    EntityRuleEntityView,
    EntityRuleProfileSummary,
    EntityRuleProfileView,
    EntityRuleSelection,
} from '@rpa/shared/entity';
import type {Action} from '@rpa/shared/action';
import {reactive} from 'vue';

export type EntityRulesControllerOptions = {
    pageUrl: () => string;
    sendAction: (type: string, payload?: Record<string, unknown>) => Promise<Action>;
    onCreate: () => void | Promise<void>;
    onEdit: (profileName: string) => void | Promise<void>;
    onPreview: (selection: EntityRuleSelection | null) => Promise<boolean>;
    onActiveChange?: (active: boolean) => void;
};

export type EntityRulesBrowserPhase = 'closed' | 'list' | 'detail';

export type EntityRulesRuleCard = {
    rule: EntityRuleProfileSummary;
    current: boolean;
    invalid: boolean;
    kindLabel: string;
};

export type EntityRulesEntityCard = {
    entity: EntityRuleEntityView;
    selected: boolean;
    kindLabel: string;
    descriptions: string[];
};

export type EntityRulesView = {
    phase: EntityRulesBrowserPhase;
    visible: boolean;
    launcherVisible: boolean;
    title: string;
    titleId: string;
    rules: EntityRuleProfileSummary[];
    ruleCards: EntityRulesRuleCard[];
    detail: EntityRuleProfileView | null;
    selectedEntity: EntityRuleEntityView | null;
    entityCards: EntityRulesEntityCard[];
    previewed: EntityRuleSelection | null;
    previewActive: boolean;
    busy: boolean;
    error: string;
    focusTarget: 'panel' | 'launcher' | null;
    focusRequest: number;
};

export type EntityRulesController = {
    view: EntityRulesView;
    launch: () => Promise<void>;
    close: () => Promise<void>;
    refresh: () => Promise<void>;
    openDetail: (profileName: string) => Promise<void>;
    selectEntity: (businessTag: string) => Promise<void>;
    togglePreview: () => Promise<void>;
    editCurrent: () => Promise<void>;
    createRule: () => Promise<void>;
    backToList: () => Promise<void>;
    clearPreview: () => Promise<void>;
    handleEscapeKey: () => boolean;
    setVisible: (visible: boolean) => void;
    unmount: () => void;
};

export const KIND_LABELS: Record<string, string> = {
    form: '表单',
    table: '表格',
    dialog: '弹窗',
    list: '列表',
    panel: '区域',
    toolbar: '工具栏',
    kv: '详情信息',
};

export const createEntityRulesController = (
    options: EntityRulesControllerOptions,
): EntityRulesController => {
    const view = reactive<EntityRulesView>({
        phase: 'closed',
        visible: false,
        launcherVisible: true,
        title: '页面规则',
        titleId: `rpa-rules-title-${crypto.randomUUID()}`,
        rules: [],
        ruleCards: [],
        detail: null,
        selectedEntity: null,
        entityCards: [],
        previewed: null,
        previewActive: false,
        busy: false,
        error: '',
        focusTarget: null,
        focusRequest: 0,
    });
    let requestGeneration = 0;
    let unmounted = false;
    const isUnmounted = (): boolean => unmounted;

    const requestFocus = (target: 'panel' | 'launcher'): void => {
        view.focusTarget = target;
        view.focusRequest += 1;
    };

    const syncRuleCards = (): void => {
        view.ruleCards = view.rules.map((rule) => ({
            rule,
            current: view.phase === 'list' && rule.status !== 'invalid' && matchesPage(rule, options.pageUrl()),
            invalid: rule.status === 'invalid',
            kindLabel: KIND_LABELS[rule.pageKind ?? ''] ?? '页面区域',
        }));
    };

    const entityDescriptions = (entity: EntityRuleEntityView): string[] => [
        ...entity.fields.map((field) => `字段：${field.label}`),
        ...entity.actions.map((action) => `操作：${action.label}`),
        ...entity.rowActions.map((action) => `行操作：${action.label}`),
        ...entity.columns.map((column) => `列：${column.label}${column.primaryKey ? '（主键）' : ''}`),
        ...(entity.hasPagination ? ['分页'] : []),
    ];

    const syncEntityCards = (): void => {
        view.entityCards = view.detail?.entities.map((entity) => ({
            entity,
            selected: view.selectedEntity?.businessTag === entity.businessTag,
            kindLabel: KIND_LABELS[entity.entityKind] ?? '页面区域',
            descriptions: entityDescriptions(entity),
        })) ?? [];
    };

    const syncTitle = (): void => {
        view.title = view.phase === 'detail' ? (view.detail?.label ?? '规则详情') : '页面规则';
    };

    const syncView = (): void => {
        syncTitle();
        syncRuleCards();
        syncEntityCards();
    };

    const setActive = (active: boolean): void => {
        view.phase = active ? (view.detail ? 'detail' : 'list') : 'closed';
        view.visible = active;
        options.onActiveChange?.(active);
        if (active) {requestFocus('panel');}
        syncView();
    };

    const clearPreview = async (): Promise<void> => {
        requestGeneration += 1;
        view.previewed = null;
        view.previewActive = false;
        await options.onPreview(null);
    };

    const close = async (): Promise<void> => {
        if (isUnmounted()) {return;}
        await clearPreview();
        view.busy = false;
        view.error = '';
        view.detail = null;
        view.selectedEntity = null;
        setActive(false);
        requestFocus('launcher');
    };

    const run = async (
        type: string,
        payload?: Record<string, unknown>,
        generation = requestGeneration,
    ): Promise<Action | null> => {
        view.busy = true;
        view.error = '';
        try {
            const action = await options.sendAction(type, payload);
            if (isUnmounted() || generation !== requestGeneration) {return null;}
            if (action.type.endsWith('.failed')) {
                const response = isRecord(action.payload) ? action.payload : {};
                view.error = text(response.message) ?? text(response.error) ?? '操作失败';
                return null;
            }
            return action;
        } catch (reason) {
            if (isUnmounted() || generation !== requestGeneration) {return null;}
            view.error = reason instanceof Error ? reason.message : String(reason);
            return null;
        } finally {
            if (!isUnmounted() && generation === requestGeneration) {view.busy = false;}
        }
    };

    const loadList = async (): Promise<void> => {
        if (view.previewed) {await clearPreview();}
        const generation = ++requestGeneration;
        view.detail = null;
        view.selectedEntity = null;
        syncView();
        const action = await run('entity_rules.list', {}, generation);
        if (!action || isUnmounted() || generation !== requestGeneration || !view.visible) {return;}
        const payload = isRecord(action.payload) ? action.payload : {};
        view.rules = readRules(payload.rules);
        view.phase = 'list';
        syncView();
    };

    const loadDetail = async (profileName: string): Promise<void> => {
        const rule = view.rules.find((item) => item.profileName === profileName);
        if (isUnmounted() || view.phase !== 'list' || !rule || rule.status === 'invalid') {return;}
        await clearPreview();
        const generation = ++requestGeneration;
        const action = await run('entity_rules.get', {profileName}, generation);
        if (!action || isUnmounted() || generation !== requestGeneration || !view.visible) {return;}
        const payload = isRecord(action.payload) ? action.payload : {};
        view.detail = readView(payload.view);
        if (!view.detail) {
            view.error = '规则详情格式无效';
            syncView();
            return;
        }
        view.selectedEntity = view.detail.entities.at(0) ?? null;
        view.phase = 'detail';
        syncView();
    };

    const togglePreview = async (): Promise<void> => {
        if (isUnmounted() || !view.selectedEntity) {return;}
        const selection = selectionOf(view.selectedEntity);
        if (sameSelection(view.previewed, selection)) {
            await clearPreview();
            syncView();
            return;
        }
        const generation = ++requestGeneration;
        view.busy = true;
        view.error = '';
        try {
            const opened = await options.onPreview(selection);
            if (isUnmounted() || generation !== requestGeneration || view.phase !== 'detail') {return;}
            if (!opened) {
                view.error = '无法在当前页面查看这条规则';
                view.previewed = null;
                view.previewActive = false;
                return;
            }
            view.previewed = selection;
            view.previewActive = true;
            requestFocus('panel');
        } catch (reason) {
            if (isUnmounted() || generation !== requestGeneration) {return;}
            view.error = reason instanceof Error ? reason.message : String(reason);
            view.previewed = null;
            view.previewActive = false;
        } finally {
            if (!isUnmounted() && generation === requestGeneration) {view.busy = false;}
        }
    };

    const editCurrent = async (): Promise<void> => {
        if (!view.detail || isUnmounted()) {return;}
        const profileName = view.detail.profileName;
        await close();
        await options.onEdit(profileName);
    };

    const createRule = async (): Promise<void> => {
        if (isUnmounted()) {return;}
        await close();
        await options.onCreate();
    };

    const launch = async (): Promise<void> => {
        if (isUnmounted()) {return;}
        if (view.phase !== 'closed') {
            await close();
            return;
        }
        setActive(true);
        await loadList();
    };

    const backToList = async (): Promise<void> => {
        if (isUnmounted() || view.phase !== 'detail') {return;}
        await clearPreview();
        view.detail = null;
        view.selectedEntity = null;
        view.phase = 'list';
        syncView();
    };

    const selectEntity = async (businessTag: string): Promise<void> => {
        const entity = view.detail?.entities.find((item) => item.businessTag === businessTag);
        if (!entity || isUnmounted()) {return;}
        await clearPreview();
        if (isUnmounted() || view.phase !== 'detail') {return;}
        view.selectedEntity = entity;
        syncView();
    };

    const handleEscapeKey = (): boolean => {
        if (isUnmounted() || view.phase === 'closed') {return false;}
        void close();
        return true;
    };

    const setVisible = (visible: boolean): void => {
        if (isUnmounted()) {return;}
        view.launcherVisible = visible;
        if (!visible && view.phase !== 'closed') {void close();}
    };

    const unmount = (): void => {
        if (isUnmounted()) {return;}
        unmounted = true;
        requestGeneration += 1;
        view.previewed = null;
        view.previewActive = false;
        view.phase = 'closed';
        view.visible = false;
        view.launcherVisible = false;
        options.onActiveChange?.(false);
        void options.onPreview(null);
    };

    syncView();
    return {
        view,
        launch,
        close,
        refresh: async () => {
            if (!isUnmounted() && view.phase !== 'closed') {await loadList();}
        },
        openDetail: loadDetail,
        selectEntity,
        togglePreview,
        editCurrent,
        createRule,
        backToList,
        clearPreview,
        handleEscapeKey,
        setVisible,
        unmount,
    };
};

export const selectionOf = (entity: EntityRuleEntityView): EntityRuleSelection => ({
    profileName: entity.profileName,
    businessTag: entity.businessTag,
    entityKind: entity.entityKind,
});

export const sameSelection = (
    left: EntityRuleSelection | null,
    right: EntityRuleSelection | null,
): boolean => {
    if (!left || !right) {return false;}
    return left.profileName === right.profileName
        && left.businessTag === right.businessTag
        && left.entityKind === right.entityKind;
};

export const matchesPage = (rule: EntityRuleProfileSummary, pageUrl: string): boolean => {
    if (rule.status === 'invalid') {return false;}
    if (!rule.urlPattern) {return true;}
    try {
        return new RegExp(rule.urlPattern).test(pageUrl);
    } catch {
        return false;
    }
};

export const readRules = (value: unknown): EntityRuleProfileSummary[] =>
    Array.isArray(value) ? value.filter(isRuleSummary) : [];

export const readView = (value: unknown): EntityRuleProfileView | null =>
    isRuleView(value) ? value : null;

export const isRuleSummary = (value: unknown): value is EntityRuleProfileSummary =>
    isRecord(value)
    && typeof value.profileName === 'string'
    && typeof value.label === 'string'
    && typeof value.entityCount === 'number'
    && (value.status === undefined || value.status === 'ready' || value.status === 'invalid')
    && (value.error === undefined || typeof value.error === 'string');

export const isRuleView = (value: unknown): value is EntityRuleProfileView => {
    if (!isRecord(value) || !isRuleSummary(value)) {return false;}
    const entities = (value as EntityRuleProfileSummary & Record<string, unknown>).entities;
    return Array.isArray(entities) && entities.every(isRuleEntity);
};

export const isRuleEntity = (value: unknown): value is EntityRuleEntityView =>
    isRecord(value)
    && typeof value.profileName === 'string'
    && typeof value.businessTag === 'string'
    && typeof value.entityKind === 'string'
    && typeof value.label === 'string'
    && Array.isArray(value.fields)
    && Array.isArray(value.actions)
    && Array.isArray(value.rowActions)
    && Array.isArray(value.columns)
    && typeof value.hasPagination === 'boolean';

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

export const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;
