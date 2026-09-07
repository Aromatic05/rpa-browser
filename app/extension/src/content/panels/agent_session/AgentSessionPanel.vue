<script setup lang="ts">
import type {AgentSessionHandlers, AgentSessionViewModel} from './model.js';

const {view, handlers} = defineProps<{
    view: AgentSessionViewModel;
    handlers: AgentSessionHandlers;
}>();
</script>

<template>
    <div>
        <div class="section">
            <div class="title">Agent Session</div>
            <textarea v-model="view.inputs.prompt" placeholder="prompt"></textarea>
            <input v-model="view.inputs.provider" placeholder="provider">
            <input v-model="view.inputs.model" placeholder="model">
            <select v-model="view.inputs.executionMode">
                <option value="">executionMode: auto</option>
                <option value="program">program</option>
                <option value="react-baseline">react-baseline</option>
            </select>
            <div class="row">
                <button class="primary" :disabled="view.startPending" @click="handlers.start(view.inputs)">{{ view.startLabel }}</button>
                <button :disabled="view.listPending" @click="handlers.list()">{{ view.listLabel }}</button>
            </div>
            <div v-if="view.startPending" class="hint" data-status-hint="start">Starting session…</div>
            <div class="row">
                <button @click="handlers.list()">agent.sessions.list</button>
                <button @click="handlers.clear()">Clear View</button>
            </div>
        </div>

        <div v-if="view.status.kind === 'error'" class="hint agent-error" data-status-hint="error">agent: {{ view.status.message }}</div>

        <div v-if="view.report" class="section">
            <div class="title">{{ view.report.title }}</div>
            <div v-if="handlers.report" class="row">
                <button @click="handlers.report(view.report.sessionId)">Refresh Report</button>
            </div>
            <div v-for="line in view.report.lines" :key="line" class="hint">{{ line }}</div>
        </div>

        <div class="section">
            <div class="title">Sessions</div>
            <div v-if="view.showPrune" class="row">
                <button @click="handlers.prune?.(view.pruneMaxCount)">Prune</button>
            </div>
            <div v-if="view.listPending" class="hint" data-status-hint="list">Refreshing sessions…</div>
            <div v-if="view.noSessions" class="hint">No agent sessions.</div>
            <div v-for="session in view.sessions" :key="session.sessionId" class="log-item" :data-session-id="session.sessionId" :data-session-state="session.state" :data-report-available="String(session.reportAvailable)" :data-resumable="String(session.resumable)" :data-selected="String(session.selected)">
                <div :class="['hint', {selectable: handlers.select}]" @click="handlers.select?.(session.sessionId)">{{ session.heading }}</div>
                <div v-if="session.showStatus || session.showCancel || session.showReport" class="row">
                    <button v-if="session.showStatus" @click="handlers.status(session.sessionId)">Status</button>
                    <button v-if="session.showCancel" :disabled="session.cancelDisabled" @click="handlers.cancel(session.sessionId)">{{ session.cancelLabel }}</button>
                    <button v-if="session.showReport" @click="handlers.report?.(session.sessionId)">Report</button>
                </div>
                <div v-if="session.pausedMessage" class="hint">{{ session.pausedMessage }}</div>
                <div v-if="session.approval" class="section">
                    <div class="title">Approval Required</div>
                    <div v-if="session.approval.loading" class="hint" data-interactions-loading="true">Loading approvals…</div>
                    <div v-if="session.approval.error" class="hint agent-error" data-interaction-error="true">interaction error: {{ session.approval.error }}</div>
                    <div v-if="session.approval.empty" class="hint">No pending approvals.</div>
                    <div v-for="interaction in session.approval.interactions" :key="interaction.id" class="log-item interaction" :data-interaction-id="interaction.id" :data-interaction-status="interaction.status">
                        <div v-for="line in interaction.lines" :key="line" class="hint">{{ line }}</div>
                        <div v-if="interaction.pending" class="row3">
                            <button class="primary" :disabled="interaction.pending" @click="handlers.approve?.({sessionId: interaction.sessionId, interactionId: interaction.id, revision: interaction.revision})">Approve</button>
                            <input v-model="view.denyReasons[interaction.id]" :disabled="interaction.pending" placeholder="deny reason (required)">
                            <button :disabled="interaction.denyDisabled" @click="handlers.deny?.({sessionId: interaction.sessionId, interactionId: interaction.id, revision: interaction.revision, reason: view.denyReasons[interaction.id] || ''})">Deny</button>
                        </div>
                        <div v-else class="hint">{{ interaction.decisionText }}</div>
                    </div>
                </div>
                <div v-if="session.errorText" class="hint">{{ session.errorText }}</div>
                <div v-if="session.resultText" class="hint">{{ session.resultText }}</div>
                <div v-for="text in session.programStatusTexts" :key="text" class="hint">{{ text }}</div>
                <div class="hint">report: {{ session.reportAvailable ? 'available' : 'unavailable' }}</div>
            </div>
        </div>
    </div>
</template>
