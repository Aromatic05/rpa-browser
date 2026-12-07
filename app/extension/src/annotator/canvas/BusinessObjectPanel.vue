<script setup lang="ts">
import {computed, ref} from 'vue';
import type {CanvasEntityDraft} from '../types.js';
import type {
    BusinessObjectAddOption,
    BusinessObjectItem,
    EntityObjectSummary,
} from '../state/product_ui.js';
import {useAnnotatorLocale} from '../i18n.js';

const {at} = useAnnotatorLocale();

const props = defineProps<{
    entity: CanvasEntityDraft;
    items: BusinessObjectItem[];
    summary: EntityObjectSummary;
    addOptions: BusinessObjectAddOption[];
    selectedAnnotationId: string | null;
    busy: boolean;
}>();

const emit = defineEmits<{
    (e: 'select', annotationId: string): void;
    (e: 'reselect', annotationId: string): void;
    (e: 'add', type: BusinessObjectAddOption['type']): void;
    (e: 'close'): void;
}>();

const stateLabel = (item: BusinessObjectItem): string => {
    if (item.disposition === 'ignored') {return at('panel.stateIgnored');}
    if (item.validation === 'missing' || item.validation === 'multiple' || item.validation === 'invalid') {
        return at('panel.stateNeedsFix');
    }
    if (item.validation === 'unique') {return at('panel.stateVerified');}
    return item.origin === 'inferred' ? at('panel.stateDetected') : at('panel.stateAdjusted');
};

const stateClass = (item: BusinessObjectItem): string => {
    if (item.disposition === 'ignored') {return 'ignored';}
    if (item.validation === 'missing' || item.validation === 'multiple' || item.validation === 'invalid') {
        return 'error';
    }
    if (item.validation === 'unique') {return 'valid';}
    return item.origin === 'inferred' ? 'inferred' : 'confirmed';
};

const panelRef = ref<HTMLElement | null>(null);
const panelPosition = ref<{left: number; top: number} | null>(null);
const panelStyle = computed(() => panelPosition.value ? {
    left: `${panelPosition.value.left}px`,
    top: `${panelPosition.value.top}px`,
    right: 'auto',
    bottom: 'auto',
} : {});
let drag: {pointerId: number; x: number; y: number} | null = null;

const onDragStart = (event: PointerEvent): void => {
    if (event.button !== 0 || !panelRef.value) {return;}
    const rect = panelRef.value.getBoundingClientRect();
    panelPosition.value = {left: rect.left, top: rect.top};
    drag = {pointerId: event.pointerId, x: event.clientX, y: event.clientY};
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
};

const onDragMove = (event: PointerEvent): void => {
    if (!drag || drag.pointerId !== event.pointerId || !panelRef.value || !panelPosition.value) {return;}
    const rect = panelRef.value.getBoundingClientRect();
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    panelPosition.value = {
        left: Math.max(8, Math.min(panelPosition.value.left + dx, window.innerWidth - rect.width - 8)),
        top: Math.max(8, Math.min(panelPosition.value.top + dy, window.innerHeight - rect.height - 8)),
    };
};

const onDragEnd = (event: PointerEvent): void => {
    if (!drag || drag.pointerId !== event.pointerId) {return;}
    const handle = event.currentTarget as HTMLElement;
    if (handle.hasPointerCapture(event.pointerId)) {handle.releasePointerCapture(event.pointerId);}
    drag = null;
};
</script>

<template>
    <section ref="panelRef" class="business-object-panel" :style="panelStyle" data-rpa-snapshot-ignore="true" role="dialog" :aria-label="at('panel.title')">
        <header>
            <div
                class="panel-drag-handle"
                :title="at('panel.dragTitle')"
                @pointerdown="onDragStart"
                @pointermove="onDragMove"
                @pointerup="onDragEnd"
                @pointercancel="onDragEnd"
            >
                <small>{{ at('panel.title') }}</small>
                <strong>{{ entity.name || at('panel.currentArea') }}</strong>
            </div>
            <button type="button" :aria-label="at('panel.closeAria')" @pointerdown.stop @click="emit('close')">×</button>
        </header>

        <div class="object-summary" :aria-label="at('panel.summaryAria')">
            <span v-if="summary.fields">{{ at('panel.summaryFilters', {count: summary.fields}) }}</span>
            <span v-if="summary.queryActions">{{ at('panel.summaryListActions', {count: summary.queryActions}) }}</span>
            <span v-if="summary.columns">{{ at('panel.summaryColumns', {count: summary.columns}) }}</span>
            <span v-if="summary.rowActions">{{ at('panel.summaryRowActions', {count: summary.rowActions}) }}</span>
            <span v-if="summary.pagination">{{ at('panel.summaryPagination', {count: summary.pagination}) }}</span>
        </div>

        <div class="object-list">
            <p v-if="items.length === 0" class="object-empty">{{ at('panel.empty') }}</p>
            <article
                v-for="item in items"
                :key="item.annotationId"
                :data-business-object-id="item.annotationId"
                :data-business-object-role="item.role"
                :class="[
                    'object-item',
                    `state-${stateClass(item)}`,
                    {selected: item.annotationId === selectedAnnotationId},
                ]"
            >
                <button
                    type="button"
                    class="object-main"
                    :disabled="busy"
                    @click="emit('select', item.annotationId)"
                >
                    <span class="object-role">{{ item.roleLabel }}</span>
                    <span class="object-copy">
                        <strong>{{ item.name }}</strong>
                    </span>
                    <em>{{ stateLabel(item) }}</em>
                </button>
                <button
                    v-if="item.canReselect"
                    type="button"
                    class="object-reselect"
                    :disabled="busy"
                    @click="emit('reselect', item.annotationId)"
                >{{ at('panel.reselect') }}</button>
            </article>
        </div>

        <footer>
            <button
                v-for="option in addOptions"
                :key="option.type"
                type="button"
                :data-business-object-add="option.type"
                :disabled="busy"
                :title="option.description"
                @click="emit('add', option.type)"
            >
                <strong>{{ option.label }}</strong>
                <small>{{ option.description }}</small>
            </button>
        </footer>
    </section>
</template>

<style scoped>
.business-object-panel {
    position: fixed;
    right: 16px;
    bottom: 72px;
    z-index: 2147483646;
    width: min(400px, calc(100vw - 32px));
    max-height: min(440px, calc(100vh - 104px));
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr) auto;
    gap: 10px;
    padding: 14px;
    border: 1px solid var(--ann-border-strong, #454545);
    border-radius: 12px;
    background: var(--ann-bg-elevated, rgba(37, 37, 38, 0.97));
    box-shadow: var(--ann-shadow, 0 20px 60px rgba(0, 0, 0, 0.52));
    color: var(--ann-text, #e2e8f0);
    font-family: var(--ann-font, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    pointer-events: auto;
    backdrop-filter: blur(18px);
}
.business-object-panel header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
}
.business-object-panel header > div { min-width: 0; }
.panel-drag-handle { flex: 1; cursor: move; touch-action: none; user-select: none; }
.business-object-panel header small,
.business-object-panel header span {
    display: block;
    color: var(--ann-text-muted, #9d9d9d);
    font-size: 11px;
}
.business-object-panel header strong {
    display: block;
    overflow: hidden;
    margin: 2px 0;
    color: var(--ann-text, #e2e8f0);
    font-size: 14px;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.business-object-panel header button {
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--ann-text-muted, #9d9d9d);
    cursor: pointer;
}
.business-object-panel header button:hover { background: var(--ann-bg-hover, #3a3d41); color: var(--ann-text, #e2e8f0); }
.object-summary {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
}
.object-summary span {
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid var(--ann-border, #333333);
    background: var(--ann-bg-subtle, #2d2d30);
    color: var(--ann-text-secondary, #cccccc);
    font-size: 11px;
    font-weight: 600;
}
.object-empty { margin: 12px 4px; color: var(--ann-text-muted, #9d9d9d); font-size: 12px; text-align: center; }
.object-list {
    min-height: 80px;
    overflow: auto;
    display: grid;
    align-content: start;
    gap: 6px;
    padding-right: 2px;
}
.object-item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px;
    border: 1px solid var(--ann-border, #333333);
    border-radius: 8px;
    padding: 4px;
    background: var(--ann-bg-solid, #1e1e1e);
}
.object-item.selected {
    border-color: var(--ann-accent-bright, #3b82f6);
    box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.25);
}
.object-item.state-error {
    border-color: var(--ann-danger-border, #7f2d2d);
    background: rgba(90, 29, 29, 0.45);
}
.object-item.state-ignored { opacity: .55; }
.object-main {
    min-width: 0;
    display: grid;
    grid-template-columns: 76px minmax(0, 1fr) auto;
    gap: 9px;
    align-items: center;
    border: 0;
    border-radius: 6px;
    padding: 7px 8px;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
}
.object-main:hover:not(:disabled) { background: var(--ann-bg-subtle, #2d2d30); }
.object-role {
    color: var(--ann-text-muted, #9d9d9d);
    font-size: 11px;
    font-weight: 700;
}
.object-copy { min-width: 0; }
.object-copy strong,
.object-copy small {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.object-copy strong { font-size: 12px; color: var(--ann-text, #e2e8f0); }
.object-main em {
    color: var(--ann-text-muted, #9d9d9d);
    font-size: 10px;
    font-style: normal;
    font-weight: 700;
}
.state-error .object-main em { color: var(--ann-danger, #f14c4c); }
.state-valid .object-main em { color: var(--ann-success, #4ade80); }
.object-reselect {
    align-self: center;
    min-height: 28px;
    border: 1px solid var(--ann-border-strong, #454545);
    border-radius: 6px;
    padding: 0 9px;
    background: var(--ann-bg-subtle, #2d2d30);
    color: var(--ann-text-secondary, #cccccc);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
}
.object-reselect:hover:not(:disabled) { background: var(--ann-bg-hover, #3a3d41); color: var(--ann-text, #e2e8f0); }
.business-object-panel footer {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
    padding-top: 2px;
}
.business-object-panel footer button {
    min-height: 54px;
    border: 1px solid rgba(59, 130, 246, 0.36);
    border-radius: 8px;
    padding: 8px 10px;
    background: var(--ann-accent-soft, rgba(14, 99, 156, 0.24));
    color: var(--ann-text, #e2e8f0);
    text-align: left;
    cursor: pointer;
}
.business-object-panel footer button:hover:not(:disabled) {
    background: rgba(14, 99, 156, 0.40);
    border-color: rgba(59, 130, 246, 0.62);
}
.business-object-panel footer strong,
.business-object-panel footer small { display: block; }
.business-object-panel footer strong { font-size: 11px; color: #93c5fd; }
.business-object-panel footer small { margin-top: 3px; color: var(--ann-text-secondary, #cccccc); font-size: 10px; }
.business-object-panel button:disabled { opacity: .45; cursor: default; }
@media (max-width: 560px) {
    .object-main { grid-template-columns: 62px minmax(0, 1fr); }
    .object-main em { grid-column: 2; }
    .business-object-panel footer { grid-template-columns: 1fr; }
}

button:focus-visible,
input:focus-visible,
select:focus-visible {
    outline: 2px solid var(--ann-accent-bright, #3b82f6);
    outline-offset: 2px;
}
</style>
