<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import type {
    CanvasAnnotationDraft,
    CanvasColumnDraft,
    CanvasEffectReversibility,
    CanvasEntityDraft,
    PickCandidate,
} from '../types.js';
import type {AnnotationBoxKind} from '../layout/annotation_boxes.js';
import {
    businessActionIntentOptions,
    businessColumnKindOptions,
    businessEffectChoices,
    businessFieldBindingOptions,
    normalizeBusinessEffect,
    showsBusinessEffectEditor,
    type BusinessEffectRole,
    type BusinessObjectEditPatch,
} from '../state/product_ui.js';
import {useAnnotatorLocale} from '../i18n.js';

const {at} = useAnnotatorLocale();

const props = defineProps<{
    annotation: CanvasAnnotationDraft | null;
    annotationKind: AnnotationBoxKind | null;
    entity: CanvasEntityDraft | null;
    candidate: PickCandidate | null;
    candidateIndex: number;
    candidateChainLength: number;
    canDelete: boolean;
    canReselect: boolean;
    canIgnore: boolean;
    canSetPrimaryKey: boolean;
    isPrimaryKey: boolean;
    isNew?: boolean;
}>();

const emit = defineEmits<{
    (e: 'apply', patch: BusinessObjectEditPatch): void;
    (e: 'move', dx: number, dy: number): void;
    (e: 'dirtyChange', dirty: boolean): void;
    (e: 'reselect'): void;
    (e: 'outer'): void;
    (e: 'inner'): void;
    (e: 'delete'): void;
    (e: 'ignore'): void;
    (e: 'close'): void;
}>();

const selectedColumn = computed(() =>
    props.entity?.columns.find((column) => column.id === props.annotation?.id) ?? null,
);
const selectedRowAction = computed(() =>
    props.entity?.columns.flatMap((column) => column.actions)
        .find((action) => action.id === props.annotation?.id) ?? null,
);
const isNativeField = computed(() =>
    props.annotationKind === 'field' && props.annotation?.type === 'field' && !selectedColumn.value,
);
const isAction = computed(() => props.annotationKind === 'action');
const isPagination = computed(() => props.annotationKind === 'pagination');

const typeLabel = computed(() => {
    if (props.annotationKind === 'column') {return at('role.tableColumn');}
    if (isPagination.value) {return at('role.pagination');}
    if (selectedRowAction.value) {return at('role.rowAction');}
    if (props.entity?.kind === 'table' && isNativeField.value) {return at('role.filterField');}
    if (props.entity?.kind === 'table' && isAction.value) {return at('role.listAction');}
    if (props.entity?.kind === 'form' && isNativeField.value) {return at('role.formField');}
    if (props.entity?.kind === 'form' && isAction.value) {return at('role.formAction');}
    return isAction.value ? at('role.action') : at('role.field');
});

const displayName = computed(() => {
    if (isPagination.value) {return at('edit.paginationControl');}
    return props.annotation?.name?.trim() || typeLabel.value;
});

const nameValue = ref('');
const fieldKeyValue = ref('');
const columnKindValue = ref<NonNullable<CanvasColumnDraft['kind']>>('text');
const actionIntentValue = ref('');
const primaryKeyValue = ref(false);
const effectValue = ref<CanvasEffectReversibility>('unknown');
const deleteConfirmVisible = ref(false);

const effectRole = computed<BusinessEffectRole | null>(() => {
    if (selectedRowAction.value) {return 'row_action';}
    if (isAction.value) {return 'action';}
    if (isNativeField.value) {return 'field';}
    return null;
});

const effectChoiceVisible = computed(() =>
    effectRole.value !== null && showsBusinessEffectEditor(props.entity, effectRole.value),
);

const effectQuestion = computed(() =>
    effectRole.value === 'field' ? at('edit.effectFieldQuestion') : at('edit.effectActionQuestion'),
);

const effectChoiceOptions = computed(() => businessEffectChoices());

const selectedEffectHint = computed(() =>
    effectChoiceOptions.value.find((option) => option.value === effectValue.value)?.hint ?? '',
);

const currentEffect = computed(() => {
    if (selectedRowAction.value?.effect) {return selectedRowAction.value.effect;}
    return props.annotation?.effect;
});

const resetLocalDraft = (): void => {
    nameValue.value = props.annotation?.name ?? '';
    fieldKeyValue.value = props.annotation?.businessKey ?? '';
    columnKindValue.value = selectedColumn.value?.kind ??
        (selectedColumn.value?.actions.length ? 'action_column' : 'text');
    actionIntentValue.value = selectedRowAction.value?.actionIntent ?? props.annotation?.businessKey ?? '';
    primaryKeyValue.value = props.isPrimaryKey;
    effectValue.value = normalizeBusinessEffect(currentEffect.value);
    deleteConfirmVisible.value = false;
};

watch(
    () => [
        props.annotation?.id,
        props.annotation?.name,
        props.annotation?.businessKey,
        props.annotation?.effect?.reversibility,
        selectedColumn.value?.kind,
        selectedColumn.value?.actions.length,
        selectedRowAction.value?.actionIntent,
        selectedRowAction.value?.effect?.reversibility,
        props.isPrimaryKey,
    ],
    resetLocalDraft,
    {immediate: true},
);

const fieldBindingOptions = computed(() => {
    const options = businessFieldBindingOptions(props.entity);
    if (fieldKeyValue.value && !options.some((option) => option.value === fieldKeyValue.value)) {
        return [{value: fieldKeyValue.value, label: props.annotation?.name?.trim() || at('edit.currentFieldFallback')}, ...options];
    }
    return options;
});
const columnKindOptions = computed(() => businessColumnKindOptions());
const actionIntentOptions = computed(() => businessActionIntentOptions(
    props.entity,
    selectedRowAction.value ? 'row_action' : 'action',
    actionIntentValue.value,
    props.annotation?.name ?? '',
));

const hasChanges = computed(() => {
    if (props.isNew) {return true;}
    if (!isPagination.value && nameValue.value !== (props.annotation?.name ?? '')) {return true;}
    if (isNativeField.value && fieldKeyValue.value !== (props.annotation?.businessKey ?? '')) {return true;}
    if (props.annotationKind === 'column') {
        const initialKind = selectedColumn.value?.kind ??
            (selectedColumn.value?.actions.length ? 'action_column' : 'text');
        if (columnKindValue.value !== initialKind) {return true;}
        if (primaryKeyValue.value !== props.isPrimaryKey) {return true;}
    }
    if (isAction.value) {
        const initialIntent = selectedRowAction.value?.actionIntent ?? props.annotation?.businessKey ?? '';
        if (actionIntentValue.value !== initialIntent) {return true;}
    }
    if (effectChoiceVisible.value) {
        if (effectValue.value !== normalizeBusinessEffect(currentEffect.value)) {return true;}
    }
    return false;
});

watch(hasChanges, (dirty) => emit('dirtyChange', dirty), {immediate: true});

const applyChanges = (): void => {
    const patch: BusinessObjectEditPatch = {};
    if (!isPagination.value) {patch.name = nameValue.value.trim();}
    if (isNativeField.value) {patch.fieldKey = fieldKeyValue.value;}
    if (props.annotationKind === 'column') {
        patch.columnKind = columnKindValue.value;
        patch.primaryKey = primaryKeyValue.value;
    }
    if (isAction.value) {patch.actionIntent = actionIntentValue.value;}
    if (effectChoiceVisible.value) {
        patch.effect = {reversibility: effectValue.value};
    }
    emit('apply', patch);
};

const canNavigateOuter = computed(() => props.candidateIndex < props.candidateChainLength - 1);
const canNavigateInner = computed(() => props.candidateIndex > 0);

let cardDrag: {pointerId: number; x: number; y: number} | null = null;
const onDragStart = (event: PointerEvent): void => {
    if (event.button !== 0) {return;}
    const handle = event.currentTarget as HTMLElement;
    cardDrag = {pointerId: event.pointerId, x: event.clientX, y: event.clientY};
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
};
const onDragMove = (event: PointerEvent): void => {
    if (!cardDrag || cardDrag.pointerId !== event.pointerId) {return;}
    const dx = event.clientX - cardDrag.x;
    const dy = event.clientY - cardDrag.y;
    if (dx === 0 && dy === 0) {return;}
    cardDrag.x = event.clientX;
    cardDrag.y = event.clientY;
    emit('move', dx, dy);
};
const onDragEnd = (event: PointerEvent): void => {
    if (!cardDrag || cardDrag.pointerId !== event.pointerId) {return;}
    const handle = event.currentTarget as HTMLElement;
    if (handle.hasPointerCapture(event.pointerId)) {handle.releasePointerCapture(event.pointerId);}
    cardDrag = null;
};
</script>

<template>
    <section class="canvas-edit-card annotator-edit-card" data-rpa-snapshot-ignore="true">
        <header>
            <div
                class="edit-card-drag-handle"
                :title="at('edit.dragTitle')"
                @pointerdown="onDragStart"
                @pointermove="onDragMove"
                @pointerup="onDragEnd"
                @pointercancel="onDragEnd"
            >
                <span>{{ typeLabel }}</span>
                <strong>{{ displayName }}</strong>
            </div>
            <button type="button" class="close-card" :aria-label="at('edit.closeAria')" @pointerdown.stop @click="emit('close')">×</button>
        </header>

        <label v-if="!isPagination" class="business-field">
            <span>{{ at('edit.nameLabel') }}</span>
            <input v-model="nameValue" type="text" />
        </label>

        <label v-if="isNativeField && entity?.kind === 'table' && fieldBindingOptions.length" class="business-field">
            <span>{{ at('edit.mappedColumnLabel') }}</span>
            <select v-model="fieldKeyValue">
                <option v-for="option in fieldBindingOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                </option>
            </select>
        </label>

        <label v-if="annotationKind === 'column'" class="business-field">
            <span>{{ at('edit.contentTypeLabel') }}</span>
            <select v-model="columnKindValue">
                <option v-for="option in columnKindOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                </option>
            </select>
        </label>

        <label v-if="isAction" class="business-field">
            <span>{{ at('edit.actionIntentLabel') }}</span>
            <select v-model="actionIntentValue">
                <option v-for="option in actionIntentOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                </option>
            </select>
        </label>

        <div v-if="effectChoiceVisible" class="business-effect-choice">
            <label for="business-effect-select" class="business-field">
                <span>{{ effectQuestion }}</span>
                <select
                    id="business-effect-select"
                    v-model="effectValue"
                    :aria-describedby="'business-effect-hint'"
                >
                    <option v-for="option in effectChoiceOptions" :key="option.value" :value="option.value">
                        {{ option.label }}
                    </option>
                </select>
            </label>
            <small id="business-effect-hint" class="effect-hint">{{ selectedEffectHint }}</small>
        </div>

        <button
            v-if="canSetPrimaryKey"
            type="button"
            class="primary-key-choice"
            :class="{active: primaryKeyValue}"
            :aria-pressed="primaryKeyValue"
            @click="primaryKeyValue = !primaryKeyValue"
        >
            <span class="primary-key-icon">KEY</span>
            <span class="primary-key-copy">
                <strong>{{ at('edit.primaryKeyTitle') }}</strong>
                <small>{{ at('edit.primaryKeyDescription') }}</small>
            </span>
            <span class="primary-key-switch" aria-hidden="true"><i></i></span>
        </button>

        <div v-if="candidateChainLength > 1" class="range-actions">
            <button type="button" :disabled="!canNavigateInner" @click="emit('inner')">{{ at('edit.narrowRange') }}</button>
            <button type="button" :disabled="!canNavigateOuter" @click="emit('outer')">{{ at('edit.expandRange') }}</button>
        </div>

        <div class="secondary-actions">
            <button v-if="canReselect" type="button" class="secondary" @click="emit('reselect')">{{ at('edit.reselectTarget') }}</button>
            <button v-if="canIgnore" type="button" class="secondary" @click="emit('ignore')">{{ at('edit.ignore') }}</button>
            <button
                v-if="canDelete && !deleteConfirmVisible"
                type="button"
                class="danger"
                @click="deleteConfirmVisible = true"
            >{{ at('edit.deleteTrigger') }}</button>
        </div>

        <div v-if="deleteConfirmVisible" class="delete-confirm" role="alert">
            <span>{{ at('edit.deleteConfirmPrompt') }}</span>
            <button type="button" class="secondary" @click="deleteConfirmVisible = false">{{ at('edit.cancel') }}</button>
            <button type="button" class="danger" @click="emit('delete')">{{ at('edit.deleteConfirmAction') }}</button>
        </div>

        <footer>
            <button type="button" class="secondary" @click="emit('close')">{{ at('edit.cancel') }}</button>
            <button type="button" class="apply" :disabled="!hasChanges" @click="applyChanges">{{ at('edit.apply') }}</button>
        </footer>
    </section>
</template>

<style scoped>
.canvas-edit-card {
    display: grid;
    gap: 10px;
    color: var(--ann-text, #e2e8f0);
    font-family: var(--ann-font, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    font-size: 12px;
}
.canvas-edit-card header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
}
.edit-card-drag-handle {
    min-width: 0;
    flex: 1;
    padding: 2px 0;
    cursor: move;
    touch-action: none;
    user-select: none;
}
.edit-card-drag-handle span {
    display: block;
    margin-bottom: 2px;
    color: var(--ann-text-muted, #9d9d9d);
    font-size: 10px;
    font-weight: 700;
}
.edit-card-drag-handle strong {
    display: block;
    overflow: hidden;
    color: var(--ann-text, #e2e8f0);
    font-size: 14px;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.close-card {
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--ann-text-muted, #9d9d9d);
    cursor: pointer;
}
.close-card:hover { background: var(--ann-bg-hover, #3a3d41); color: var(--ann-text, #e2e8f0); }
.business-field { display: grid; gap: 5px; }
.business-field > span { color: var(--ann-text-secondary, #cccccc); font-size: 11px; font-weight: 600; }
.business-field input,
.business-field select {
    width: 100%;
    min-width: 0;
    height: 34px;
    border: 1px solid var(--ann-border-strong, #454545);
    border-radius: 6px;
    padding: 0 9px;
    outline: none;
    background: var(--ann-bg-solid, #1e1e1e);
    color: var(--ann-text, #e2e8f0);
    font: inherit;
}
.business-field input:focus,
.business-field select:focus {
    border-color: var(--ann-accent-bright, #3b82f6);
    box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.25);
}
.business-effect-choice { display: grid; gap: 4px; }
.effect-hint {
    color: var(--ann-text-muted, #9d9d9d);
    font-size: 10px;
    line-height: 1.4;
}
.primary-key-choice {
    width: 100%;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 9px;
    align-items: center;
    min-height: 48px;
    border: 1px solid var(--ann-border, #333333);
    border-radius: 8px;
    padding: 8px 9px;
    background: var(--ann-bg-solid, #1e1e1e);
    color: var(--ann-text-secondary, #cccccc);
    text-align: left;
    cursor: pointer;
}
.primary-key-choice.active {
    border-color: var(--ann-warning-border, #854d0e);
    background: var(--ann-warning-bg, rgba(120, 53, 15, 0.42));
}
.primary-key-icon {
    width: 30px;
    height: 30px;
    display: grid;
    place-items: center;
    border-radius: 6px;
    background: var(--ann-bg-subtle, #2d2d30);
    color: var(--ann-text-muted, #9d9d9d);
    font-size: 9px;
    font-weight: 800;
}
.primary-key-choice.active .primary-key-icon {
    background: rgba(251, 191, 36, 0.22);
    color: var(--ann-warning, #fbbf24);
}
.primary-key-copy { min-width: 0; }
.primary-key-copy strong,
.primary-key-copy small { display: block; }
.primary-key-copy strong { font-size: 11px; color: var(--ann-text, #e2e8f0); }
.primary-key-copy small { margin-top: 2px; color: var(--ann-text-muted, #9d9d9d); font-size: 10px; }
.primary-key-switch {
    width: 30px;
    height: 18px;
    padding: 2px;
    border-radius: 999px;
    background: #4b5563;
}
.primary-key-switch i {
    display: block;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #f8fafc;
    transition: transform 120ms ease;
}
.primary-key-choice.active .primary-key-switch { background: #d97706; }
.primary-key-choice.active .primary-key-switch i { transform: translateX(12px); }
.range-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
    padding: 4px;
    border-radius: 8px;
    border: 1px solid var(--ann-border, #333333);
    background: var(--ann-bg-solid, #1e1e1e);
}
.range-actions button,
.secondary-actions button,
.canvas-edit-card footer button {
    min-height: 32px;
    border-radius: 6px;
    padding: 0 10px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
}
.range-actions button {
    border: 0;
    background: transparent;
    color: var(--ann-text-secondary, #cccccc);
}
.range-actions button:hover:not(:disabled) { background: var(--ann-bg-hover, #3a3d41); color: var(--ann-text, #e2e8f0); }
.range-actions button:disabled { opacity: .35; cursor: default; }
.secondary-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.delete-confirm {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 6px;
    align-items: center;
    padding: 7px 8px;
    border: 1px solid var(--ann-danger-border, #7f2d2d);
    border-radius: 8px;
    background: var(--ann-danger-bg, rgba(90, 29, 29, 0.94));
    color: #fecaca;
    font-size: 11px;
    font-weight: 600;
}
.delete-confirm button {
    min-height: 28px;
    border-radius: 6px;
    padding: 0 9px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
}
.canvas-edit-card footer {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 7px;
    padding-top: 2px;
}
.secondary {
    border: 1px solid var(--ann-border-strong, #454545);
    background: var(--ann-bg-subtle, #2d2d30);
    color: var(--ann-text-secondary, #cccccc);
}
.secondary:hover:not(:disabled) { background: var(--ann-bg-hover, #3a3d41); color: var(--ann-text, #e2e8f0); }
.danger {
    border: 1px solid var(--ann-danger-border, #7f2d2d);
    background: var(--ann-danger-bg, rgba(90, 29, 29, 0.94));
    color: #fca5a5;
}
.danger:hover:not(:disabled) { background: rgba(127, 29, 29, 0.96); color: #fee2e2; }
.apply {
    border: 1px solid var(--ann-accent, #0e639c);
    background: var(--ann-accent, #0e639c);
    color: #ffffff;
}
.apply:hover:not(:disabled) { background: var(--ann-accent-hover, #1177bb); border-color: var(--ann-accent-hover, #1177bb); }
.apply:disabled { opacity: .4; cursor: default; }

button:focus-visible,
input:focus-visible,
select:focus-visible {
    outline: 2px solid var(--ann-accent-bright, #3b82f6);
    outline-offset: 2px;
}
</style>
