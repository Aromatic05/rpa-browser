<script setup lang="ts">
import type {EntityRulesView} from './controller.js';

const props = defineProps<{
    view: EntityRulesView;
    launchers: HTMLElement;
    onLaunch: () => void | Promise<void>;
    onClose: () => void | Promise<void>;
    onRefresh: () => void | Promise<void>;
    onOpen: (profileName: string) => void | Promise<void>;
    onBack: () => void | Promise<void>;
    onSelect: (businessTag: string) => void | Promise<void>;
    onTogglePreview: () => void | Promise<void>;
    onEdit: () => void | Promise<void>;
    onCreate: () => void | Promise<void>;
}>();
</script>

<template>
    <Teleport :to="props.launchers">
        <button
            class="rules-launch"
            :hidden="!props.view.launcherVisible"
            type="button"
            aria-label="查看和编辑页面规则"
            data-rpa-rules-action="launch"
            @click="props.onLaunch"
        >规则</button>
    </Teleport>
    <section
        class="rules-browser"
        :hidden="!props.view.visible"
        :tabindex="-1"
        role="dialog"
        aria-modal="false"
        :aria-labelledby="props.view.titleId"
        data-rpa-snapshot-ignore="true"
    >
        <header>
            <strong :id="props.view.titleId">{{ props.view.title }}</strong>
            <button
                class="quiet"
                type="button"
                aria-label="关闭规则"
                data-rpa-rules-action="close"
                @click="props.onClose"
            >×</button>
        </header>
        <div class="rules-body">
            <div v-if="props.view.error" class="rules-error">{{ props.view.error }}</div>
            <template v-if="props.view.phase === 'list'">
                <div class="rules-actions">
                    <button
                        type="button"
                        :disabled="props.view.busy"
                        data-rpa-rules-action="refresh"
                        @click="props.onRefresh"
                    >{{ props.view.busy ? '刷新中…' : '刷新' }}</button>
                    <button
                        class="primary"
                        type="button"
                        :disabled="props.view.busy"
                        data-rpa-rules-action="create"
                        @click="props.onCreate"
                    >新建规则</button>
                </div>
                <div v-if="!props.view.busy && props.view.rules.length === 0" class="rules-empty">
                    当前工作流还没有页面规则。
                </div>
                <article
                    v-for="card in props.view.ruleCards"
                    :key="card.rule.profileName"
                    :class="['rule-card', {current: card.current, invalid: card.invalid}]"
                >
                    <div class="rule-card-head">
                        <strong>{{ card.rule.label }}</strong>
                        <button
                            type="button"
                            :disabled="props.view.busy || card.invalid"
                            data-rpa-rules-action="open"
                            @click="props.onOpen(card.rule.profileName)"
                        >查看</button>
                    </div>
                    <div class="rule-meta">
                        <span class="rule-badge">{{ card.kindLabel }}</span>
                        <span class="rule-badge">{{ String(card.rule.entityCount) }} 个业务区域</span>
                        <span v-if="card.invalid" class="rule-badge">无法读取</span>
                        <span v-if="card.current" class="rule-badge current">当前页面</span>
                    </div>
                    <div v-if="card.invalid && card.rule.error" class="rules-error">{{ card.rule.error }}</div>
                </article>
            </template>
            <template v-else-if="props.view.phase === 'detail'">
                <button
                    class="quiet"
                    type="button"
                    :disabled="props.view.busy"
                    data-rpa-rules-action="back"
                    @click="props.onBack"
                >← 返回规则列表</button>
                <template v-if="props.view.detail">
                    <div class="rules-note">
                        {{ props.view.detail.urlPattern ? `适用页面：${props.view.detail.urlPattern}` : '适用页面：未限制' }}
                    </div>
                    <article
                        v-for="card in props.view.entityCards"
                        :key="card.entity.businessTag"
                        :class="['entity-card', {selected: card.selected}]"
                    >
                        <div class="entity-card-head">
                            <strong>{{ card.entity.label }}</strong>
                            <button
                                type="button"
                                :disabled="props.view.busy || card.selected"
                                @click="props.onSelect(card.entity.businessTag)"
                            >{{ card.selected ? '已选择' : '选择' }}</button>
                        </div>
                        <div class="rule-meta">
                            <span class="rule-badge">{{ card.kindLabel }}</span>
                        </div>
                        <div class="entity-items">
                            <span v-for="description in (card.descriptions.length ? card.descriptions : ['仅标注业务区域'])" :key="description" class="entity-item">
                                {{ description }}
                            </span>
                        </div>
                    </article>
                    <div class="rules-actions">
                        <button
                            type="button"
                            :disabled="props.view.busy || !props.view.selectedEntity"
                            data-rpa-rules-action="preview"
                            @click="props.onTogglePreview"
                        >{{ props.view.previewActive ? '结束查看' : props.view.busy ? '打开中…' : '在页面查看' }}</button>
                        <button
                            class="primary"
                            type="button"
                            :disabled="props.view.busy"
                            data-rpa-rules-action="edit"
                            @click="props.onEdit"
                        >编辑规则</button>
                    </div>
                </template>
            </template>
        </div>
    </section>
</template>
