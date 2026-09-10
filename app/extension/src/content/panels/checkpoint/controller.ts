import type {Action} from '@rpa/shared/action';
import type {EntityRuleEntityKind} from '@rpa/shared/entity';
import {reactive} from 'vue';

export type RecorderPhase = 'idle' | 'setup' | 'recording' | 'review' | 'saving' | 'success';
export type CheckpointKind = 'procedure' | 'recovery';
export type OperationKind = 'any' | 'click' | 'fill' | 'select' | 'assert';
export type OutputKind = 'none' | 'table.currentRows' | 'table.rowCount';

export type RecordedStepSummary = {
    index: number;
    stepId: string;
    stepName: string;
    label: string;
    recordedValue?: unknown;
    profileName?: string;
    businessTag?: string;
    fieldKey?: string;
    fieldHint?: string;
    actionHint?: string;
    actionRole?: 'row';
    rowPrimaryKey?: {fieldKey: string; value: string};
};

export type EntityRuleField = {fieldKey: string; label: string; targetKind: 'entity.field' | 'form.field' | 'table.filter'};
export type EntityRuleAction = {actionIntent: string; label: string; targetKind: 'entity.action' | 'form.action' | 'table.module_action'};
export type EntityRuleRowAction = {actionIntent: string; label: string; targetKind: 'table.row_action'};
export type EntityRulePrimaryKey = {fieldKey: string; label: string};
export type EntityRuleOutput = {kind: OutputKind; label: string};
export type EntityRuleOption = {
    profileName: string;
    businessTag: string;
    entityKind: EntityRuleEntityKind;
    label: string;
    fields: EntityRuleField[];
    actions: EntityRuleAction[];
    rowActions: EntityRuleRowAction[];
    primaryKey?: EntityRulePrimaryKey;
    outputs: EntityRuleOutput[];
};

export type CheckpointMappingOption = {value: string; label: string};

export type CheckpointStepView = {
    stepId: string;
    label: string;
    recordedText: string;
    rowTargetText: string;
    input: boolean;
    mapping: string;
    options: CheckpointMappingOption[];
};

export type CheckpointDragStart = {
    pointerId: number;
    x: number;
    y: number;
    left: number;
    top: number;
};

export type CheckpointDragMove = {
    pointerId: number;
    x: number;
    y: number;
    width: number;
    height: number;
    viewportWidth: number;
    viewportHeight: number;
};

export type CheckpointRecorderView = {
    phase: RecorderPhase;
    visible: boolean;
    launcherVisible: boolean;
    launcherLabel: string;
    launcherActive: boolean;
    title: string;
    subtitle: string;
    summary: string;
    busy: boolean;
    error: string;
    kind: CheckpointKind;
    name: string;
    entityKey: string;
    mappings: Record<string, string>;
    outputKind: OutputKind;
    outputOptions: EntityRuleOutput[];
    operation: OperationKind;
    retryOriginal: boolean;
    steps: RecordedStepSummary[];
    procedureSteps: CheckpointStepView[];
    entityRules: EntityRuleOption[];
    selectedEntity: EntityRuleOption | null;
    dragged: boolean;
    dockPosition: {left: number; top: number} | null;
};

export type CheckpointView = CheckpointRecorderView;

export type CheckpointRecorderControllerOptions = {
    sendAction: (type: string, payload?: Record<string, unknown>) => Promise<Action>;
    onActiveChange?: (active: boolean) => void;
    onEntityRulePreview?: (selection: {
        profileName: string;
        businessTag: string;
        entityKind: EntityRuleEntityKind;
    } | null) => void | Promise<void>;
    recordingAutoHideMs?: number;
};

export type CheckpointRecorderUIOptions = CheckpointRecorderControllerOptions & {
    launchers: HTMLElement;
    surface: HTMLElement;
    before?: Node | null;
};

export type CheckpointRecorderUIHandle = {
    setVisible: (visible: boolean) => void;
    onPageChanged: () => void;
    unmount: () => void;
    begin: (kind: CheckpointKind, entitySelector?: string) => Promise<void>;
    stop: () => Promise<void>;
    save: () => Promise<boolean>;
    cancel: () => Promise<void>;
};

export type CheckpointRecorderController = {
    view: CheckpointRecorderView;
    launch: () => Promise<void>;
    close: () => void;
    setVisible: (visible: boolean) => void;
    onPageChanged: () => void;
    begin: (kind: CheckpointKind, entitySelector?: string) => Promise<void>;
    start: () => Promise<void>;
    stop: () => Promise<void>;
    save: () => Promise<boolean>;
    cancel: () => Promise<void>;
    restart: () => Promise<void>;
    handleEscapeKey: () => boolean;
    setKind: (kind: CheckpointKind) => void;
    selectEntity: (entityKey: string) => void;
    setName: (name: string) => void;
    setOutputKind: (kind: OutputKind) => void;
    setOperation: (operation: OperationKind) => void;
    setRetryOriginal: (retry: boolean) => void;
    setMapping: (stepId: string, mapping: string) => void;
    startDrag: (drag: CheckpointDragStart) => boolean;
    moveDrag: (drag: CheckpointDragMove) => void;
    endDrag: (pointerId: number) => void;
    unmount: () => void;
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

export const readFailure = (action: Action): string => {
    const payload = isRecord(action.payload) ? action.payload : {};
    return typeof payload.message === 'string' && payload.message.trim()
        ? payload.message
        : '操作失败，请重试';
};

export const readSteps = (action: Action): RecordedStepSummary[] => {
    const payload = isRecord(action.payload) ? action.payload : {};
    if (!Array.isArray(payload.steps)) {return [];}
    return payload.steps.flatMap((item) => {
        if (!isRecord(item)
            || typeof item.index !== 'number'
            || typeof item.stepId !== 'string'
            || typeof item.stepName !== 'string'
            || typeof item.label !== 'string') {return [];}
        return [{
            index: item.index,
            stepId: item.stepId,
            stepName: item.stepName,
            label: item.label,
            ...('recordedValue' in item ? {recordedValue: structuredClone(item.recordedValue)} : {}),
            ...(typeof item.profileName === 'string' ? {profileName: item.profileName} : {}),
            ...(typeof item.businessTag === 'string' ? {businessTag: item.businessTag} : {}),
            ...(typeof item.fieldKey === 'string' ? {fieldKey: item.fieldKey} : {}),
            ...(typeof item.fieldHint === 'string' ? {fieldHint: item.fieldHint} : {}),
            ...(typeof item.actionHint === 'string' ? {actionHint: item.actionHint} : {}),
            ...(item.actionRole === 'row' ? {actionRole: 'row' as const} : {}),
            ...(isRecord(item.rowPrimaryKey)
                && typeof item.rowPrimaryKey.fieldKey === 'string'
                && typeof item.rowPrimaryKey.value === 'string'
                ? {rowPrimaryKey: {fieldKey: item.rowPrimaryKey.fieldKey, value: item.rowPrimaryKey.value}}
                : {}),
        }];
    });
};

export const readEntityRules = (action: Action): EntityRuleOption[] => {
    const payload = isRecord(action.payload) ? action.payload : {};
    if (!Array.isArray(payload.entityRules)) {return [];}
    return payload.entityRules.flatMap((item) => {
        if (!isRecord(item)
            || typeof item.profileName !== 'string'
            || typeof item.businessTag !== 'string'
            || !['form', 'table', 'dialog', 'list', 'panel', 'toolbar', 'kv'].includes(String(item.entityKind))
            || typeof item.label !== 'string') {return [];
        }
        const fields: EntityRuleField[] = Array.isArray(item.fields) ? item.fields.flatMap((field) => {
            if (!isRecord(field)
                || typeof field.fieldKey !== 'string'
                || typeof field.label !== 'string'
                || !['entity.field', 'form.field', 'table.filter'].includes(String(field.targetKind))) {return [];}
            return [{fieldKey: field.fieldKey, label: field.label, targetKind: field.targetKind as EntityRuleField['targetKind']}];
        }) : [];
        const actions: EntityRuleAction[] = Array.isArray(item.actions) ? item.actions.flatMap((action) => {
            if (!isRecord(action)
                || typeof action.actionIntent !== 'string'
                || typeof action.label !== 'string'
                || !['entity.action', 'form.action', 'table.module_action'].includes(String(action.targetKind))) {return [];}
            return [{actionIntent: action.actionIntent, label: action.label, targetKind: action.targetKind as EntityRuleAction['targetKind']}];
        }) : [];
        const rowActions: EntityRuleRowAction[] = Array.isArray(item.rowActions) ? item.rowActions.flatMap((action) => {
            if (!isRecord(action)
                || typeof action.actionIntent !== 'string'
                || typeof action.label !== 'string'
                || action.targetKind !== 'table.row_action') {return [];}
            return [{actionIntent: action.actionIntent, label: action.label, targetKind: 'table.row_action' as const}];
        }) : [];
        const primaryKey = isRecord(item.primaryKey)
            && typeof item.primaryKey.fieldKey === 'string'
            && typeof item.primaryKey.label === 'string'
            ? {fieldKey: item.primaryKey.fieldKey, label: item.primaryKey.label}
            : undefined;
        const outputs: EntityRuleOutput[] = Array.isArray(item.outputs) ? item.outputs.flatMap((output) => {
            if (!isRecord(output)
                || !['none', 'table.currentRows', 'table.rowCount'].includes(String(output.kind))
                || typeof output.label !== 'string') {return [];}
            return [{kind: output.kind as OutputKind, label: output.label}];
        }) : [];
        return [{
            profileName: item.profileName,
            businessTag: item.businessTag,
            entityKind: item.entityKind as EntityRuleOption['entityKind'],
            label: item.label,
            fields,
            actions,
            rowActions,
            ...(primaryKey ? {primaryKey} : {}),
            outputs: outputs.length ? outputs : [{kind: 'none' as const, label: '无'}],
        }];
    });
};

export const entityOptionKey = (option: EntityRuleOption): string =>
    `${option.profileName}\u0000${option.businessTag}`;

export const isInputStep = (step: RecordedStepSummary): boolean =>
    step.stepName === 'browser.fill'
    || step.stepName === 'browser.type'
    || step.stepName === 'browser.set_checked'
    || step.stepName === 'browser.select_option';

export const isActionStep = (step: RecordedStepSummary): boolean => step.stepName === 'browser.click';

export const compactValue = (value: unknown): string => {
    if (Array.isArray(value)) {return value.map((item) => compactValue(item)).join('、');}
    if (value === undefined || value === null || value === '') {return '';}
    const text = typeof value === 'string'
        ? value
        : typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint'
            ? String(value)
            : JSON.stringify(value);
    return text.length > 32 ? `${text.slice(0, 29)}…` : text;
};

export const createCheckpointRecorderController = (
    options: CheckpointRecorderControllerOptions,
): CheckpointRecorderController => {
    const view = reactive<CheckpointRecorderView>({
        phase: 'idle',
        visible: false,
        launcherVisible: true,
        launcherLabel: '录制检查点',
        launcherActive: false,
        title: '录制检查点',
        subtitle: '',
        summary: '没有录制到页面操作，请重新录制。',
        busy: false,
        error: '',
        kind: 'procedure',
        name: '',
        entityKey: '',
        mappings: {},
        outputKind: 'none',
        outputOptions: [{kind: 'none', label: '无'}],
        operation: 'any',
        retryOriginal: true,
        steps: [],
        procedureSteps: [],
        entityRules: [],
        selectedEntity: null,
        dragged: false,
        dockPosition: null,
    });
    const recordingAutoHideMs = Math.max(0, options.recordingAutoHideMs ?? 2400);
    let successTimer: ReturnType<typeof setTimeout> | null = null;
    let recordingHideTimer: ReturnType<typeof setTimeout> | null = null;
    let previewGeneration = 0;
    let drag: CheckpointDragStart | null = null;
    let unmounted = false;
    const isUnmounted = (): boolean => unmounted;

    const selectedEntity = (): EntityRuleOption | undefined =>
        view.entityRules.find((item) => entityOptionKey(item) === view.entityKey);

    const syncView = (): void => {
        view.title = view.phase === 'setup'
            ? (view.kind === 'recovery' ? '选择错误状态' : '选择业务区域')
            : view.phase === 'recording'
                ? '正在录制检查点'
            : view.phase === 'review' || view.phase === 'saving'
                ? '标注检查点'
                : view.phase === 'success'
                    ? '检查点已保存'
                    : '录制检查点';
        view.subtitle = view.phase === 'review' || view.phase === 'saving' ? `${String(view.steps.length)} 个操作` : '';
        view.summary = view.steps.length
            ? `已录制：${view.steps.slice(0, 5).map((step) => step.label).join('、')}${view.steps.length > 5 ? '…' : ''}`
            : '没有录制到页面操作，请重新录制。';
        view.selectedEntity = selectedEntity() ?? null;
        view.outputOptions = view.selectedEntity?.outputs ?? [{kind: 'none', label: '无'}];
        view.procedureSteps = view.steps.filter((step) => isInputStep(step) || isActionStep(step)).map((step) => {
            const entity = view.selectedEntity;
            const options: CheckpointMappingOption[] = [{
                value: 'recorded',
                label: isInputStep(step) ? '保持录制值' : '保持录制定位',
            }];
            if (entity && isInputStep(step)) {
                options.push(...entity.fields.map((field) => ({
                    value: `input:${field.fieldKey}`,
                    label: `输入：${field.label}`,
                })));
            }
            if (entity && isActionStep(step)) {
                options.push(...entity.actions.map((action) => ({
                    value: `action:${action.actionIntent}`,
                    label: `业务操作：${action.label}`,
                })));
                const primaryKey = entity.primaryKey;
                if (primaryKey) {
                    options.push(...entity.rowActions.map((action) => ({
                        value: `row_action:${action.actionIntent}`,
                        label: `行操作：${action.label}（按${primaryKey.label}定位）`,
                    })));
                }
            }
            const rowTargetText = step.actionRole === 'row' && step.rowPrimaryKey
                ? `（目标行：${entity?.primaryKey?.fieldKey === step.rowPrimaryKey.fieldKey
                    ? entity.primaryKey.label
                    : step.rowPrimaryKey.fieldKey} = ${step.rowPrimaryKey.value}）`
                : '';
            return {
                stepId: step.stepId,
                label: step.label,
                recordedText: compactValue(step.recordedValue),
                rowTargetText,
                input: isInputStep(step),
                mapping: view.mappings[step.stepId] ?? 'recorded',
                options,
            };
        });
    };

    const previewSelectedEntity = async (): Promise<void> => {
        const generation = ++previewGeneration;
        const entity = selectedEntity();
        await options.onEntityRulePreview?.(entity ? {
            profileName: entity.profileName,
            businessTag: entity.businessTag,
            entityKind: entity.entityKind,
        } : null);
        if (generation !== previewGeneration) {return;}
    };

    const clearEntityPreview = async (): Promise<void> => {
        previewGeneration += 1;
        await options.onEntityRulePreview?.(null);
    };

    const setDockVisible = (visible: boolean): void => {
        view.visible = visible;
    };

    const scheduleRecordingAutoHide = (): void => {
        if (recordingHideTimer) {clearTimeout(recordingHideTimer);}
        recordingHideTimer = setTimeout(() => {
            recordingHideTimer = null;
            if (view.phase === 'recording') {setDockVisible(false);}
        }, recordingAutoHideMs);
    };

    const reset = (): void => {
        view.phase = 'idle';
        view.busy = false;
        view.steps = [];
        view.entityRules = [];
        view.error = '';
        view.kind = 'procedure';
        view.name = '';
        view.entityKey = '';
        view.mappings = {};
        view.outputKind = 'none';
        view.operation = 'any';
        view.retryOriginal = true;
        options.onActiveChange?.(false);
        void clearEntityPreview();
        if (recordingHideTimer) {clearTimeout(recordingHideTimer); recordingHideTimer = null;}
        view.launcherLabel = '录制检查点';
        view.launcherActive = false;
        setDockVisible(false);
        syncView();
    };

    const initializeMappings = (): void => {
        const entity = selectedEntity();
        if (!entity) {view.mappings = {}; syncView(); return;}
        const next: Record<string, string> = {};
        for (const step of view.steps) {
            if (isInputStep(step)) {
                const exactFieldKey = step.profileName === entity.profileName
                    && step.businessTag === entity.businessTag
                    ? step.fieldKey
                    : undefined;
                const normalizedHint = step.fieldHint?.trim().toLowerCase();
                const matches = entity.fields.filter((field) =>
                    field.fieldKey === exactFieldKey
                    || field.label.trim().toLowerCase() === normalizedHint
                    || field.fieldKey.trim().toLowerCase() === normalizedHint);
                const chosen = matches.at(0) ?? (entity.fields.length === 1 ? entity.fields.at(0) : undefined);
                next[step.stepId] = chosen ? `input:${chosen.fieldKey}` : 'recorded';
            } else if (isActionStep(step)) {
                const exactActionIntent = step.profileName === entity.profileName
                    && step.businessTag === entity.businessTag
                    ? step.actionHint
                    : undefined;
                const normalizedHint = step.actionHint?.trim().toLowerCase();
                if (step.actionRole === 'row'
                    && step.rowPrimaryKey
                    && entity.primaryKey?.fieldKey === step.rowPrimaryKey.fieldKey) {
                    const rowAction = entity.rowActions.find((action) =>
                        action.actionIntent === exactActionIntent
                        || action.actionIntent.trim().toLowerCase() === normalizedHint
                        || action.label.trim().toLowerCase() === normalizedHint);
                    if (rowAction) {
                        next[step.stepId] = `row_action:${rowAction.actionIntent}`;
                        continue;
                    }
                }
                const matches = entity.actions.filter((action) =>
                    action.actionIntent === exactActionIntent
                    || action.actionIntent.trim().toLowerCase() === normalizedHint
                    || action.label.trim().toLowerCase() === normalizedHint
                    || step.label.toLowerCase().includes(action.label.trim().toLowerCase()));
                const chosen = matches.at(0) ?? (entity.actions.length === 1 ? entity.actions.at(0) : undefined);
                next[step.stepId] = chosen ? `action:${chosen.actionIntent}` : 'recorded';
            }
        }
        view.mappings = next;
        if (!entity.outputs.some((output) => output.kind === view.outputKind)) {view.outputKind = 'none';}
        syncView();
    };

    const applyEntityRuleOptions = (action: Action): void => {
        view.entityRules = readEntityRules(action);
        if (!view.entityKey || !view.entityRules.some((item) => entityOptionKey(item) === view.entityKey)) {
            view.entityKey = view.entityRules[0] ? entityOptionKey(view.entityRules[0]) : '';
        }
        syncView();
    };

    const applyReview = (action: Action): void => {
        view.steps = readSteps(action);
        applyEntityRuleOptions(action);
        initializeMappings();
    };

    const run = async (type: string, payload?: Record<string, unknown>): Promise<Action | null> => {
        if (isUnmounted() || view.busy) {return null;}
        view.busy = true;
        view.error = '';
        try {
            const action = await options.sendAction(type, payload);
            if (isUnmounted()) {return null;}
            if (action.type.endsWith('.failed')) {view.error = readFailure(action); return null;}
            return action;
        } catch (caught) {
            if (isUnmounted()) {return null;}
            view.error = caught instanceof Error ? caught.message : String(caught);
            return null;
        } finally {
            if (!isUnmounted()) {view.busy = false; syncView();}
        }
    };

    const openSetup = async (): Promise<void> => {
        const action = await run('checkpoint.record.get', {});
        if (!action) {setDockVisible(true); syncView(); return;}
        applyEntityRuleOptions(action);
        view.phase = 'setup';
        options.onActiveChange?.(true);
        setDockVisible(true);
        syncView();
        await previewSelectedEntity();
    };

    const start = async (): Promise<void> => {
        const entity = selectedEntity();
        if (!entity) {
            view.error = view.kind === 'recovery'
                ? '请先选择一个已标注的错误状态'
                : '请先选择一个已标注的业务区域';
            syncView();
            return;
        }
        const action = await run('checkpoint.record.start', {
            kind: view.kind,
            profileName: entity.profileName,
            businessTag: entity.businessTag,
            entityKind: entity.entityKind,
        });
        if (!action) {setDockVisible(true); return;}
        view.phase = 'recording';
        view.steps = [];
        view.launcherLabel = '录制中';
        view.launcherActive = true;
        setDockVisible(false);
        syncView();
    };

    const stop = async (): Promise<void> => {
        if (recordingHideTimer) {clearTimeout(recordingHideTimer); recordingHideTimer = null;}
        const action = await run('checkpoint.record.stop', {});
        if (!action) {return;}
        view.phase = 'review';
        applyReview(action);
        await clearEntityPreview();
        view.launcherLabel = '保存检查点';
        view.launcherActive = false;
        setDockVisible(true);
        syncView();
    };

    const cancel = async (): Promise<void> => {
        const action = await run('checkpoint.record.cancel', {});
        if (!action) {return;}
        reset();
    };

    const restart = async (): Promise<void> => {
        if (recordingHideTimer) {clearTimeout(recordingHideTimer); recordingHideTimer = null;}
        const canceled = await run('checkpoint.record.cancel', {});
        if (!canceled) {return;}
        view.phase = 'setup';
        setDockVisible(true);
        syncView();
        await previewSelectedEntity();
    };

    const procedurePayload = (): Record<string, unknown> | null => {
        const entity = selectedEntity();
        if (!entity) {view.error = '请先完成当前页面的业务标注，再选择成立条件'; return null;}
        const mappings: Array<
            | {stepId: string; kind: 'input'; fieldKey: string}
            | {stepId: string; kind: 'action'; actionIntent: string}
            | {stepId: string; kind: 'row_action'; actionIntent: string; primaryKeyFieldKey: string; inputKey: string}
        > = [];
        for (const [stepId, value] of Object.entries(view.mappings)) {
            if (value.startsWith('input:')) {
                mappings.push({stepId, kind: 'input', fieldKey: value.slice('input:'.length)});
            } else if (value.startsWith('action:')) {
                mappings.push({stepId, kind: 'action', actionIntent: value.slice('action:'.length)});
            } else if (value.startsWith('row_action:') && entity.primaryKey) {
                mappings.push({
                    stepId,
                    kind: 'row_action',
                    actionIntent: value.slice('row_action:'.length),
                    primaryKeyFieldKey: entity.primaryKey.fieldKey,
                    inputKey: entity.primaryKey.fieldKey,
                });
            }
        }
        return {
            kind: 'procedure',
            name: view.name.trim(),
            mappings,
            outputKind: view.outputKind,
        };
    };

    const recoveryPayload = (): Record<string, unknown> => ({
        kind: 'recovery',
        name: view.name.trim(),
        operation: view.operation,
        retryOriginal: view.retryOriginal,
    });

    const save = async (): Promise<boolean> => {
        if (!view.name.trim()) {view.error = '请填写检查点名称'; syncView(); return false;}
        const payload = view.kind === 'procedure' ? procedurePayload() : recoveryPayload();
        if (!payload) {syncView(); return false;}
        view.phase = 'saving';
        syncView();
        const action = await run('checkpoint.record.save', payload);
        if (!action) {view.phase = 'review'; syncView(); return false;}
        view.phase = 'success';
        options.onActiveChange?.(false);
        view.launcherLabel = '检查点已保存';
        view.launcherActive = false;
        syncView();
        if (successTimer) {clearTimeout(successTimer);}
        successTimer = setTimeout(reset, 3500);
        return true;
    };

    const restore = async (): Promise<void> => {
        try {
            const action = await options.sendAction('checkpoint.record.get', {});
            if (isUnmounted() || action.type.endsWith('.failed')) {return;}
            const payload = isRecord(action.payload) ? action.payload : {};
            const status = payload.status;
            applyEntityRuleOptions(action);
            if (status !== 'recording' && status !== 'review') {return;}
            view.phase = status;
            if (payload.kind === 'recovery') {view.kind = 'recovery';}
            const entityRule = isRecord(payload.entityRule) ? payload.entityRule : null;
            const selected = entityRule
                ? view.entityRules.find((entity) =>
                    entity.profileName === entityRule.profileName
                    && entity.businessTag === entityRule.businessTag)
                : undefined;
            if (selected) {view.entityKey = entityOptionKey(selected);}
            if (status === 'review') {applyReview(action);} else {view.steps = readSteps(action);}
            options.onActiveChange?.(true);
            view.launcherLabel = status === 'recording' ? '录制中' : '保存检查点';
            view.launcherActive = status === 'recording';
            setDockVisible(true);
            syncView();
            if (status === 'recording') {
                await previewSelectedEntity();
                scheduleRecordingAutoHide();
            }
        } catch {
            return;
        }
    };

    const launch = async (): Promise<void> => {
        if (isUnmounted()) {return;}
        if (view.phase === 'idle') {await openSetup(); return;}
        setDockVisible(!view.visible);
        syncView();
    };

    const close = (): void => {
        if (isUnmounted()) {return;}
        if (view.phase === 'setup') {reset(); return;}
        setDockVisible(false);
        syncView();
    };

    const handleEscapeKey = (): boolean => {
        if (isUnmounted() || view.phase === 'idle' || view.phase === 'saving' || view.phase === 'success') {return false;}
        if ((view.phase === 'recording' || view.phase === 'review') && !view.visible) {return false;}
        if (view.phase === 'setup') {reset();} else {setDockVisible(false); syncView();}
        return true;
    };

    const setVisible = (visible: boolean): void => {
        if (isUnmounted()) {return;}
        view.launcherVisible = visible;
        if (!visible) {setDockVisible(false);}
        else if (view.visible) {setDockVisible(true);}
    };

    const onPageChanged = (): void => {
        if (isUnmounted()) {return;}
        if (view.phase === 'setup') {reset();}
        else {void clearEntityPreview();}
    };

    const begin = async (kind: CheckpointKind, entitySelector?: string): Promise<void> => {
        if (isUnmounted()) {return;}
        if (view.phase === 'idle') {
            view.kind = kind;
            if (entitySelector) {view.entityKey = entitySelector;}
            await openSetup();
            return;
        }
        setDockVisible(true);
        syncView();
    };

    const setKind = (kind: CheckpointKind): void => {
        if (isUnmounted()) {return;}
        view.kind = kind;
        syncView();
        void previewSelectedEntity();
    };

    const selectEntity = (entityKey: string): void => {
        if (isUnmounted()) {return;}
        view.entityKey = entityKey;
        syncView();
        void previewSelectedEntity();
    };

    const startDrag = (next: CheckpointDragStart): boolean => {
        if (isUnmounted()) {return false;}
        drag = next;
        view.dragged = true;
        view.dockPosition = {left: next.left, top: next.top};
        return true;
    };

    const moveDrag = (next: CheckpointDragMove): void => {
        if (drag?.pointerId !== next.pointerId || !view.dockPosition) {return;}
        const left = Math.max(8, Math.min(
            drag.left + next.x - drag.x,
            next.viewportWidth - next.width - 8,
        ));
        const top = Math.max(8, Math.min(
            drag.top + next.y - drag.y,
            next.viewportHeight - next.height - 8,
        ));
        view.dockPosition = {left, top};
    };

    const endDrag = (pointerId: number): void => {
        if (drag?.pointerId !== pointerId) {return;}
        drag = null;
    };

    const unmount = (): void => {
        if (isUnmounted()) {return;}
        unmounted = true;
        previewGeneration += 1;
        options.onActiveChange?.(false);
        void options.onEntityRulePreview?.(null);
        if (successTimer) {clearTimeout(successTimer);}
        if (recordingHideTimer) {clearTimeout(recordingHideTimer);}
        view.visible = false;
        view.launcherVisible = false;
        view.phase = 'idle';
        drag = null;
    };

    syncView();
    void restore();
    return {
        view,
        launch,
        close,
        setVisible,
        onPageChanged,
        begin,
        start,
        stop,
        save,
        cancel,
        restart,
        handleEscapeKey,
        setKind,
        selectEntity,
        setName: (name) => {view.name = name;},
        setOutputKind: (kind) => {view.outputKind = kind; syncView();},
        setOperation: (operation) => {view.operation = operation;},
        setRetryOriginal: (retry) => {view.retryOriginal = retry;},
        setMapping: (stepId, mapping) => {view.mappings[stepId] = mapping; syncView();},
        startDrag,
        moveDrag,
        endDrag,
        unmount,
    };
};
