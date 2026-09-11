<script setup lang="ts">
import type {
    CheckpointKind,
    CheckpointRecorderView,
    OperationKind,
    OutputKind,
} from './controller.js';

const props = defineProps<{
    view: CheckpointRecorderView;
    launchers: HTMLElement;
    onLaunch: () => void | Promise<void>;
    onClose: () => void | Promise<void>;
    onStart: () => void | Promise<void>;
    onStop: () => void | Promise<void>;
    onCancel: () => void | Promise<void>;
    onRestart: () => void | Promise<void>;
    onSave: () => void | Promise<boolean>;
    onKindChange: (kind: CheckpointKind) => void;
    onEntityChange: (entityKey: string) => void;
    onNameChange: (name: string) => void;
    onOutputChange: (kind: OutputKind) => void;
    onOperationChange: (operation: OperationKind) => void;
    onRetryChange: (retry: boolean) => void;
    onMappingChange: (stepId: string, mapping: string) => void;
}>();
</script>

<template>
    <Teleport :to="props.launchers">
        <button
            class="checkpoint-launch"
            :class="{active: props.view.launcherActive}"
            :hidden="!props.view.launcherVisible"
            :disabled="props.view.busy"
            type="button"
            aria-label="录制 Procedure 或 Recovery"
            data-rpa-checkpoint-action="launch"
            @click="props.onLaunch"
        >{{ props.view.launcherLabel }}</button>
    </Teleport>
    <section
        class="checkpoint-recorder"
        :class="{setup: props.view.phase === 'setup', dragged: props.view.dragged}"
        :style="props.view.dockPosition ? {left: `${props.view.dockPosition.left}px`, top: `${props.view.dockPosition.top}px`, bottom: 'auto'} : undefined"
        :hidden="!props.view.visible"
        role="dialog"
        aria-label="Procedure / Recovery 录制与编辑"
    >
        <header>
            <strong>{{ props.view.title }}</strong>
            <small>{{ props.view.subtitle }}</small>
            <button type="button" aria-label="收起 Procedure / Recovery 面板" :hidden="props.view.phase === 'idle'" @pointerdown.stop @click.stop="props.onClose">×</button>
        </header>
        <div class="checkpoint-body">
            <template v-if="props.view.phase === 'idle' && props.view.error">
                <p class="checkpoint-error">{{ props.view.error }}</p>
                <div class="checkpoint-actions">
                    <button type="button" @click="props.onClose">关闭</button>
                    <button class="primary" type="button" @click="props.onStart">重试</button>
                </div>
            </template>
            <template v-else-if="props.view.phase === 'setup'">
                <div class="checkpoint-grid">
                    <label>
                        用途
                        <select
                            :value="props.view.kind"
                            data-rpa-checkpoint-field="kind"
                            @change="props.onKindChange(($event.target as HTMLSelectElement).value as CheckpointKind)"
                        >
                            <option value="procedure">Procedure（业务过程）</option>
                            <option value="recovery">Recovery（错误恢复）</option>
                        </select>
                    </label>
                    <label>
                        {{ props.view.kind === 'recovery' ? '错误状态' : '业务区域' }}
                        <select
                            :value="props.view.entityKey"
                            data-rpa-checkpoint-field="entity"
                            :disabled="props.view.entityRules.length === 0"
                            @change="props.onEntityChange(($event.target as HTMLSelectElement).value)"
                        >
                            <option v-if="props.view.entityRules.length === 0" value="">当前页面没有可用的业务标注</option>
                            <template v-else>
                                <option v-for="entity in props.view.entityRules" :key="entity.profileName + entity.businessTag" :value="entity.profileName + '\u0000' + entity.businessTag">
                                    {{ entity.label }}
                                </option>
                            </template>
                        </select>
                    </label>
                </div>
                <p class="checkpoint-note">
                    {{ props.view.kind === 'procedure'
                        ? '选中的业务区域会保持高亮。录制时可以直接点击和填写页面，高亮不会拦截操作。'
                        : '选中的错误状态会保持高亮。录制恢复动作时可以直接操作页面，高亮不会拦截操作。' }}
                </p>
                <p v-if="props.view.error" class="checkpoint-error">{{ props.view.error }}</p>
                <div class="checkpoint-actions">
                    <button type="button" data-rpa-checkpoint-action="setup-cancel" :disabled="props.view.busy" @click="props.onClose">取消</button>
                    <button class="primary" type="button" data-rpa-checkpoint-action="start" :disabled="props.view.busy || !props.view.selectedEntity" @click="props.onStart">
                        {{ props.view.busy ? '处理中…' : '开始录制' }}
                    </button>
                </div>
            </template>
            <template v-else-if="props.view.phase === 'recording'">
                <div class="checkpoint-status">
                    <span class="record-dot"></span>
                    <span class="checkpoint-copy">
                        {{ props.view.kind === 'recovery'
                            ? '请在错误状态下完成这个 Recovery。系统会记录命中的业务字段和操作。'
                            : '请在页面上完成这个 Procedure，完成后回来确认输入、输出和成立条件。' }}
                    </span>
                </div>
                <div class="checkpoint-actions">
                    <button class="danger" type="button" data-rpa-checkpoint-action="cancel" :disabled="props.view.busy" @click="props.onCancel">取消</button>
                    <button class="primary" type="button" data-rpa-checkpoint-action="stop" :disabled="props.view.busy" @click="props.onStop">
                        {{ props.view.busy ? '处理中…' : '完成录制' }}
                    </button>
                </div>
                <p v-if="props.view.error" class="checkpoint-error">{{ props.view.error }}</p>
            </template>
            <template v-else-if="props.view.phase === 'review' || props.view.phase === 'saving'">
                <div class="checkpoint-copy">{{ props.view.summary }}</div>
                <div class="checkpoint-grid">
                    <label>
                        名称
                        <input
                            type="text"
                            placeholder="例如：查询订单"
                            maxlength="80"
                            :value="props.view.name"
                            data-rpa-checkpoint-field="name"
                            @input="props.onNameChange(($event.target as HTMLInputElement).value)"
                        >
                    </label>
                    <label>
                        用途
                        <select :value="props.view.kind" data-rpa-checkpoint-field="kind" disabled>
                            <option value="procedure">Procedure（业务过程）</option>
                            <option value="recovery">Recovery（错误恢复）</option>
                        </select>
                    </label>
                </div>
                <div class="checkpoint-grid">
                    <template v-if="props.view.kind === 'procedure'">
                        <label>
                            成立条件
                            <select :value="props.view.entityKey" data-rpa-checkpoint-field="entity" disabled>
                                <option v-if="!props.view.selectedEntity" value="">当前页面没有可用的业务标注</option>
                                <option v-else :value="props.view.entityKey">{{ props.view.selectedEntity.label }} 可识别时</option>
                            </select>
                        </label>
                        <label>
                            输出
                            <select :value="props.view.outputKind" data-rpa-checkpoint-field="output" @change="props.onOutputChange(($event.target as HTMLSelectElement).value as OutputKind)">
                                <option v-for="output in props.view.outputOptions" :key="output.kind" :value="output.kind">{{ output.label }}</option>
                            </select>
                        </label>
                        <section class="checkpoint-section">
                            <strong>输入与操作</strong>
                            <p v-if="!props.view.selectedEntity" class="checkpoint-note">请先标注页面中的业务区域、字段和操作，再创建 Procedure。</p>
                            <div v-else class="checkpoint-map-list">
                                <label v-for="step in props.view.procedureSteps" :key="step.stepId" class="checkpoint-map-row">
                                    <span class="checkpoint-map-copy">
                                        {{ step.label }}
                                        <small v-if="step.recordedText">（录制值：{{ step.recordedText }}）</small>
                                        <small v-if="step.rowTargetText">{{ step.rowTargetText }}</small>
                                    </span>
                                    <select :value="step.mapping" :data-rpa-checkpoint-map="step.stepId" @change="props.onMappingChange(step.stepId, ($event.target as HTMLSelectElement).value)">
                                        <option v-for="option in step.options" :key="option.value" :value="option.value">{{ option.label }}</option>
                                    </select>
                                </label>
                                <p v-if="props.view.procedureSteps.length === 0" class="checkpoint-note">本次录制没有需要参数化的填写或点击操作。</p>
                            </div>
                        </section>
                    </template>
                    <template v-else>
                        <label>
                            错误状态
                            <select :value="props.view.entityKey" data-rpa-checkpoint-field="entity" disabled>
                                <option :value="props.view.entityKey">{{ props.view.selectedEntity?.label ?? '未选择错误状态' }}</option>
                            </select>
                        </label>
                        <label>
                            原操作类型
                            <select :value="props.view.operation" @change="props.onOperationChange(($event.target as HTMLSelectElement).value as OperationKind)">
                                <option value="any">任何操作</option>
                                <option value="click">点击</option>
                                <option value="fill">填写</option>
                                <option value="select">选择</option>
                                <option value="assert">检查</option>
                            </select>
                        </label>
                        <label class="checkpoint-check">
                            <input type="checkbox" :checked="props.view.retryOriginal" @change="props.onRetryChange(($event.target as HTMLInputElement).checked)">
                            恢复完成后重试原操作
                        </label>
                    </template>
                </div>
                <p v-if="props.view.error" class="checkpoint-error">{{ props.view.error }}</p>
                <div class="checkpoint-actions">
                    <button class="danger" type="button" data-rpa-checkpoint-action="discard" :disabled="props.view.busy" @click="props.onCancel">放弃</button>
                    <button type="button" data-rpa-checkpoint-action="restart" :disabled="props.view.busy" @click="props.onRestart">重新录制</button>
                    <button class="primary" type="button" data-rpa-checkpoint-action="save" :disabled="props.view.busy || props.view.steps.length === 0 || !props.view.selectedEntity" @click="props.onSave">
                        {{ props.view.phase === 'saving' || props.view.busy ? '保存中…' : `保存 ${props.view.kind === 'recovery' ? 'Recovery' : 'Procedure'}` }}
                    </button>
                </div>
            </template>
            <template v-else-if="props.view.phase === 'success'">
                <span class="checkpoint-success">
                    {{ props.view.kind === 'procedure' ? '以后可以用新的输入重复执行这个 Procedure。' : '以后遇到相同错误时可以自动执行这个 Recovery。' }}
                </span>
            </template>
        </div>
    </section>
</template>
