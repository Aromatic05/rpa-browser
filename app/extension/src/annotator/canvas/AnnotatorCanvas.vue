<script setup lang="ts">
import {computed} from 'vue';
import type {AnnotationBox, AnnotationBoxKind} from '../layout/annotation_boxes.js';
import type {LabelPlacement} from '../layout/label_layout.js';
import type {CheckResultByAnnotation, CheckStatus} from '../types.js';
import {insetRect, type Rect} from '../layout/box_geometry.js';
import {annotationVisualState} from '../state/product_ui.js';

type ScreenBox = {
    annotationId: string;
    kind: AnnotationBoxKind;
    rect: Rect;
    renderRect: Rect;
    origin: 'inferred' | 'confirmed' | 'manual';
    disposition: 'active' | 'ignored';
    status?: CheckStatus;
    visualStatus: 'inferred' | 'confirmed' | 'error' | 'ignored';
    color: string;
    dashed: boolean;
    matchCount: number;
    isFirstOfGroup: boolean;
};

const props = defineProps<{
    boxes: AnnotationBox[];
    placements: Record<string, LabelPlacement>;
    selectedAnnotationId: string | null;
    checkResults: CheckResultByAnnotation[] | null;
    hoverBox: Rect | null;
    viewportWidth: number;
    viewportHeight: number;
    pickMode: boolean;
    dimOutsideEntity: boolean;
    showEntity: boolean;
    showObjects: boolean;
    showObjectBoxes?: boolean;
}>();

const emit = defineEmits<{
    (e: 'select', annotationId: string): void;
}>();

const STATUS_GLYPH: Record<CheckStatus, string> = {
    unique: '\u2713',
    multiple: '\u26a0',
    missing: '\u2717',
    invalid: '\u2717',
};

const STATUS_COLOR: Record<CheckStatus, string> = {
    unique: '#16a34a',
    multiple: '#d97706',
    missing: '#dc2626',
    invalid: '#dc2626',
};

const checkLookup = computed((): Record<string, CheckResultByAnnotation> => {
    const map: Record<string, CheckResultByAnnotation> = {};
    if (props.checkResults) {
        for (const result of props.checkResults) {
            map[result.canvasAnnotationId] = result;
        }
    }
    return map;
});

const screenBoxes = computed((): ScreenBox[] => {
    const out: ScreenBox[] = [];
    for (const annotationBox of props.boxes) {
        if (annotationBox.kind === 'entity' && !props.showEntity) {continue;}
        if (annotationBox.kind !== 'entity' && (!props.showObjects || props.showObjectBoxes === false)) {continue;}
        const check = checkLookup.value[annotationBox.annotationId];
        const visual = annotationVisualState(annotationBox, check ?? null);
        annotationBox.boxes.forEach((box, index) => {
            const rect = {x: box.x, y: box.y, width: box.width, height: box.height};
            out.push({
                annotationId: annotationBox.annotationId,
                kind: annotationBox.kind,
                rect,
                renderRect: annotationBox.kind === 'entity' ? insetRect(rect, 1.5) : rect,
                origin: annotationBox.origin,
                disposition: annotationBox.disposition,
                status: check?.status,
                visualStatus: visual.status,
                color: visual.color,
                dashed: visual.dashed,
                matchCount: annotationBox.matchCount,
                isFirstOfGroup: index === 0,
            });
        });
    }
    return out;
});

const boxLookup = computed(() => new Map(props.boxes.map((box) => [box.annotationId, box])));

const polylines = computed((): Array<{
    annotationId: string;
    points: string;
    placement: LabelPlacement;
    color: string;
    dashed: boolean;
    visualStatus: 'inferred' | 'confirmed' | 'error' | 'ignored';
}> => {
    const out: Array<{
        annotationId: string;
        points: string;
        placement: LabelPlacement;
        color: string;
        dashed: boolean;
        visualStatus: 'inferred' | 'confirmed' | 'error' | 'ignored';
    }> = [];
    if (!props.showObjects) {return out;}
    for (const [annotationId, placement] of Object.entries(props.placements)) {
        const annotationBox = boxLookup.value.get(annotationId);
        if (!annotationBox || annotationBox.kind === 'entity' || annotationBox.kind === 'column') {continue;}
        const visual = annotationVisualState(annotationBox, checkLookup.value[annotationId] ?? null);
        const points = placement.polyline
            .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
            .join(' ');
        out.push({
            annotationId,
            points,
            placement,
            color: visual.color,
            dashed: visual.dashed,
            visualStatus: visual.status,
        });
    }
    return out;
});

const entityMaskTargets = computed((): ScreenBox[] =>
    screenBoxes.value.filter((box) => box.kind === 'entity'),
);

const hoverStrokeRect = computed((): Rect | null =>
    props.hoverBox ? insetRect(props.hoverBox, 1) : null,
);

const maskId = 'rpa-annotator-entity-mask';

const onSelect = (annotationId: string): void => {
    emit('select', annotationId);
};
</script>

<template>
    <svg
        class="annotator-canvas"
        data-rpa-snapshot-ignore="true"
        :style="{width: viewportWidth + 'px', height: viewportHeight + 'px', pointerEvents: pickMode ? 'none' : undefined}"
        :viewBox="`0 0 ${viewportWidth} ${viewportHeight}`"
        aria-hidden="true"
    >
        <defs>
            <marker
                id="rpa-annotator-arrow"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
                markerUnits="strokeWidth"
            >
                <path d="M0,0 L8,4 L0,8 Z" fill="context-stroke" />
            </marker>
            <mask :id="maskId">
                <rect
                    :x="0"
                    :y="0"
                    :width="viewportWidth"
                    :height="viewportHeight"
                    fill="white"
                />
                <rect
                    v-for="box in entityMaskTargets"
                    :key="`mask-${box.annotationId}-${box.rect.x}-${box.rect.y}`"
                    :x="box.rect.x"
                    :y="box.rect.y"
                    :width="box.rect.width"
                    :height="box.rect.height"
                    rx="6"
                    fill="black"
                />
            </mask>
        </defs>
        <rect
            v-if="dimOutsideEntity && entityMaskTargets.length > 0"
            :x="0"
            :y="0"
            :width="viewportWidth"
            :height="viewportHeight"
            fill="rgba(15, 23, 42, 0.46)"
            :mask="`url(#${maskId})`"
            class="annotator-dim"
        />
        <g class="annotator-polylines" v-if="showObjects">
            <polyline
                v-for="entry in polylines"
                :key="`line-${entry.annotationId}`"
                :data-annotation-id="entry.annotationId"
                :points="entry.points"
                :stroke="entry.annotationId === selectedAnnotationId ? '#38bdf8' : entry.color"
                :stroke-width="entry.annotationId === selectedAnnotationId ? 2.5 : 1.75"
                :stroke-dasharray="entry.dashed ? '6 4' : ''"
                marker-end="url(#rpa-annotator-arrow)"
                fill="none"
                class="annotator-line"
                :class="[
                    `state-${entry.visualStatus}`,
                    {'annotator-line-selected': entry.annotationId === selectedAnnotationId},
                ]"
                @click.stop="onSelect(entry.annotationId)"
            />
        </g>
        <g class="annotator-boxes" v-if="showEntity || showObjects">
            <g
                v-for="box in screenBoxes"
                :key="`box-${box.annotationId}-${box.rect.x}-${box.rect.y}`"
                :data-annotation-id="box.annotationId"
                :class="[
                    'annotator-box',
                    `kind-${box.kind}`,
                    `state-${box.visualStatus}`,
                    {selected: box.annotationId === selectedAnnotationId},
                ]"
                @click.stop="box.kind !== 'entity' && onSelect(box.annotationId)"
            >
                <rect
                    :x="box.renderRect.x"
                    :y="box.renderRect.y"
                    :width="box.renderRect.width"
                    :height="box.renderRect.height"
                    :stroke="box.annotationId === selectedAnnotationId ? '#38bdf8' : box.color"
                    :stroke-width="box.kind === 'entity' ? 3 : (box.annotationId === selectedAnnotationId ? 3 : 2)"
                    :stroke-dasharray="box.dashed ? '7 5' : ''"
                    :fill="box.kind === 'entity' && box.isFirstOfGroup ? 'rgba(59, 130, 246, 0.10)' : 'transparent'"
                    :rx="box.kind === 'entity' ? 8 : 4"
                    :class="{ignored: box.disposition === 'ignored'}"
                />
                <text
                    v-if="box.isFirstOfGroup && box.status"
                    :x="box.renderRect.x + box.renderRect.width - 8"
                    :y="box.renderRect.y + 14"
                    :fill="STATUS_COLOR[box.status]"
                    font-size="14"
                    font-weight="700"
                    text-anchor="end"
                    class="annotator-status-glyph"
                >{{ STATUS_GLYPH[box.status] }}</text>
                <text
                    v-if="box.isFirstOfGroup && box.matchCount > 1"
                    :x="box.renderRect.x + 4"
                    :y="box.renderRect.y + 14"
                    fill="#f8fafc"
                    font-size="12"
                    font-weight="700"
                    class="annotator-count"
                >x{{ box.matchCount }}</text>
            </g>
        </g>
        <g v-if="hoverStrokeRect" class="annotator-hover">
            <rect
                :x="hoverStrokeRect.x"
                :y="hoverStrokeRect.y"
                :width="hoverStrokeRect.width"
                :height="hoverStrokeRect.height"
                stroke="#0ea5e9"
                stroke-width="2"
                fill="rgba(14, 165, 233, 0.10)"
                stroke-dasharray="3 3"
                rx="3"
            />
        </g>
    </svg>
</template>

<style scoped>
.annotator-canvas {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 1;
}
.annotator-canvas :deep(.annotator-box),
.annotator-canvas :deep(.annotator-line) {
    pointer-events: auto;
    cursor: pointer;
}
.annotator-canvas :deep(.annotator-box.kind-entity) {
    pointer-events: none;
    cursor: default;
}
.annotator-canvas :deep(.annotator-box.ignored rect) {
    opacity: 0.4;
}
.annotator-canvas :deep(.state-inferred) {
    opacity: 0.72;
}
.annotator-canvas :deep(.state-error) {
    opacity: 1;
}
.annotator-canvas :deep(.annotator-line) {
    vector-effect: non-scaling-stroke;
    filter: drop-shadow(0 0 1.5px rgba(15, 23, 42, 0.55));
}
.annotator-canvas :deep(.annotator-status-glyph),
.annotator-canvas :deep(.annotator-count) {
    paint-order: stroke;
    stroke: rgba(15, 23, 42, 0.9);
    stroke-width: 3px;
    stroke-linejoin: round;
}
.annotator-dim {
    pointer-events: none;
}
</style>
