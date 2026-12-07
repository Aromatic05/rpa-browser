<script setup lang="ts">
import {computed} from 'vue';
import type {EntityKind, PickCandidate, PickPurpose} from '../types.js';
import {candidateDisplayName} from '../state/product_ui.js';
import {useAnnotatorLocale} from '../i18n.js';

const {at} = useAnnotatorLocale();

const props = defineProps<{
    candidate: PickCandidate | null;
    candidateIndex: number;
    candidateChainLength: number;
    currentEntityKind: EntityKind | undefined;
    pointer: {x: number; y: number} | null;
    purpose: PickPurpose;
    intentLabel?: string | null;
}>();

const emit = defineEmits<{
    (e: 'navigate', direction: 'outer' | 'inner'): void;
    (e: 'confirm'): void;
    (e: 'cancel'): void;
}>();

const canOuter = computed(() => props.candidateIndex < props.candidateChainLength - 1);
const canInner = computed(() => props.candidateIndex > 0);
const displayName = computed(() => candidateDisplayName(props.candidate, props.purpose));
const candidatePosition = computed(() => {
    if (props.candidateChainLength <= 0 || props.candidateIndex < 0) {return '';}
    return `${props.candidateIndex + 1} / ${props.candidateChainLength}`;
});
const objectType = computed(() => {
    if (props.purpose === 'entity') {return at('role.businessArea');}
    if (props.intentLabel) {return props.intentLabel;}
    switch (props.candidate?.level) {
        case 'field': return at('role.field');
        case 'control': return at('role.action');
        case 'row': return at('role.dataRow');
        case 'group':
        case 'region': return at('role.area');
        default: return at('role.pageObject');
    }
});
const overlayCaption = computed(() => {
    if (props.purpose === 'entity') {return at('pick.overlayScopeTitle');}
    if (props.intentLabel) {return at('pick.overlayAddingTitle', {target: props.intentLabel});}
    return at('pick.overlayObjectTitle');
});
const confirmLabel = computed(() => {
    if (props.purpose === 'entity') {return at('pick.confirmScope');}
    if (props.intentLabel) {return at('pick.confirmAdd');}
    return at('pick.confirmObject');
});
const dockSide = computed<'top' | 'bottom'>(() => {
    const viewportHeight = typeof window === 'undefined' ? 720 : window.innerHeight;
    return props.pointer && props.pointer.y > viewportHeight * 0.58 ? 'top' : 'bottom';
});
</script>

<template>
    <section
        v-if="candidate"
        :class="['scope-confirmation', 'annotator-pick-overlay', `dock-${dockSide}`]"
        data-rpa-snapshot-ignore="true"
        data-rpa-annotator-host="true"
        aria-live="polite"
    >
        <div class="scope-summary">
            <span class="scope-dot" aria-hidden="true"></span>
            <div>
                <small>{{ overlayCaption }}</small>
                <strong>{{ displayName }}</strong>
            </div>
            <em>{{ objectType }}<template v-if="candidatePosition"> · {{ candidatePosition }}</template></em>
        </div>

        <div class="scope-layer-actions" v-if="candidateChainLength > 1">
            <button
                type="button"
                :disabled="!canInner"
                :aria-label="at('pick.narrowAria')"
                @click.stop="emit('navigate', 'inner')"
            >
                {{ at('pick.narrowButton') }}
            </button>
            <button
                type="button"
                :disabled="!canOuter"
                :aria-label="at('pick.expandAria')"
                @click.stop="emit('navigate', 'outer')"
            >
                {{ at('pick.expandButton') }}
            </button>
        </div>

        <div class="scope-confirmation-actions">
            <button type="button" class="scope-cancel" @click.stop="emit('cancel')">{{ at('pick.cancel') }}</button>
            <button type="button" class="scope-confirm annotator-pick-confirm" @click.stop="emit('confirm')">
                {{ confirmLabel }}
            </button>
        </div>
    </section>
</template>

<style scoped>
.scope-confirmation {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    width: min(620px, calc(100vw - 24px));
    min-height: 56px;
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 9px 10px 9px 12px;
    border: 1px solid var(--ann-border-strong, #454545);
    border-radius: 12px;
    background: var(--ann-bg, rgba(30, 30, 30, 0.96));
    box-shadow: var(--ann-shadow, 0 14px 36px rgba(0, 0, 0, 0.48));
    backdrop-filter: blur(14px) saturate(1.2);
    color: var(--ann-text, #e2e8f0);
    font-family: var(--ann-font, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    pointer-events: auto;
    z-index: 4;
}
.scope-confirmation.dock-top { top: 16px; }
.scope-confirmation.dock-bottom { bottom: 16px; }
.scope-summary {
    min-width: 0;
    flex: 1 1 220px;
    display: flex;
    align-items: center;
    gap: 9px;
}
.scope-dot {
    width: 9px;
    height: 9px;
    flex: 0 0 auto;
    border-radius: 50%;
    background: var(--ann-accent-bright, #3b82f6);
    box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.24);
}
.scope-summary > div { min-width: 0; }
.scope-summary small { display: block; color: var(--ann-text-muted, #9d9d9d); font-size: 11px; line-height: 1.2; }
.scope-summary strong {
    display: block;
    overflow: hidden;
    margin-top: 2px;
    color: var(--ann-text, #e2e8f0);
    font-size: 12px;
    line-height: 1.25;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.scope-summary em {
    flex: 0 0 auto;
    padding: 4px 8px;
    border-radius: 999px;
    border: 1px solid var(--ann-border, #333333);
    background: var(--ann-bg-subtle, #2d2d30);
    color: var(--ann-text-secondary, #cccccc);
    font-size: 10px;
    font-style: normal;
    font-weight: 600;
}
.scope-layer-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 3px;
    border: 1px solid var(--ann-border, #333333);
    border-radius: 8px;
    background: var(--ann-bg-elevated, #252526);
}
.scope-layer-actions button {
    height: 30px;
    border: 0;
    border-radius: 6px;
    padding: 0 10px;
    background: transparent;
    color: var(--ann-text-secondary, #cccccc);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
}
.scope-layer-actions button:hover:not(:disabled) {
    background: var(--ann-bg-hover, #3a3d41);
    color: var(--ann-text, #e2e8f0);
}
.scope-layer-actions button:disabled { opacity: .35; cursor: default; }
.scope-confirmation-actions {
    display: flex;
    align-items: center;
    gap: 6px;
}
.scope-confirmation-actions button {
    height: 32px;
    border-radius: 6px;
    padding: 0 12px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
}
.scope-cancel {
    border: 1px solid var(--ann-border-strong, #454545);
    background: var(--ann-bg-subtle, #2d2d30);
    color: var(--ann-text-secondary, #cccccc);
}
.scope-confirm {
    border: 1px solid var(--ann-accent, #0e639c);
    background: var(--ann-accent, #0e639c);
    color: #ffffff;
    box-shadow: 0 4px 12px rgba(14, 99, 156, 0.36);
}
.scope-cancel:hover { background: var(--ann-bg-hover, #3a3d41); color: var(--ann-text, #e2e8f0); }
.scope-confirm:hover { background: var(--ann-accent-hover, #1177bb); border-color: var(--ann-accent-hover, #1177bb); }
@media (max-width: 720px) {
    .scope-confirmation { flex-wrap: wrap; }
    .scope-summary { flex-basis: calc(100% - 120px); }
    .scope-layer-actions { order: 3; flex: 1 1 100%; }
    .scope-layer-actions button { flex: 1; }
}

button:focus-visible,
input:focus-visible,
select:focus-visible {
    outline: 2px solid var(--ann-accent-bright, #3b82f6);
    outline-offset: 2px;
}
</style>
