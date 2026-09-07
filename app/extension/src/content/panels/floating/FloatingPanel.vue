<script setup lang="ts">
import AgentSessionPanel from '../agent_session/AgentSessionPanel.vue';
import type {AgentSessionHandlers} from '../agent_session/model.js';
import type {FloatingPanelActions, FloatingView, ViewKey} from './controller.js';

const {view, actions, agentHandlers} = defineProps<{
    view: FloatingView;
    actions: FloatingPanelActions;
    agentHandlers: AgentSessionHandlers;
}>();

const viewKeys: readonly ViewKey[] = ['Conn', 'WS', 'Tabs', 'Rec', 'Play', 'Flow', 'ER', 'Agent', 'Log'];
</script>

<template>
    <div class="wrap">
        <div class="launchers">
            <div data-rpa-checkpoint-launchers="true"></div>
            <div data-rpa-entity-rules-launchers="true"></div>
            <button class="ball" @click="actions.toggleOpen()">RPA</button>
        </div>
        <div :class="['panel', {open: view.isOpen}]">
            <div class="tabs">
                <button v-for="name in viewKeys" :key="name" :class="{active: view.activeView === name}" @click="actions.setActiveView(name)">{{ name }}</button>
            </div>
            <div class="body">
                <div v-if="view.activeView === 'Conn'">
                    <div class="section">
                        <div class="title">Connection</div>
                        <div class="hint">activeWorkspaceName: {{ view.activeWorkspaceName || '-' }}</div>
                        <div class="hint">activeTabName: {{ view.activeTabName || '-' }}</div>
                        <div class="hint">tabName: {{ view.tabName }}</div>
                        <div class="hint">url: {{ view.page.url }}</div>
                        <div class="hint">title: {{ view.page.title }}</div>
                        <div class="hint">extensionBuild: {{ view.page.buildId }}</div>
                        <div class="row">
                            <button class="primary" @click="actions.refresh()">Refresh</button>
                            <button @click="actions.resetDefault()">Reset Default</button>
                        </div>
                        <div class="row">
                            <button @click="actions.clearOutput()">Clear Output</button>
                            <button @click="actions.listRecordings()">record.list</button>
                        </div>
                    </div>
                </div>

                <div v-if="view.activeView === 'WS'">
                    <div class="section">
                        <div class="title">Workspaces</div>
                        <div class="list">
                            <button v-for="workspace in view.workspaces" :key="workspace.workspaceName" :class="{primary: workspace.workspaceName === view.activeWorkspaceName}" @click="actions.selectWorkspace(workspace.workspaceName)">{{ workspace.workspaceName }} ({{ workspace.tabCount }})</button>
                        </div>
                        <div class="row">
                            <button @click="actions.refreshWorkspaces()">Refresh WS</button>
                            <button @click="actions.createWorkspace()">Create WS</button>
                        </div>
                    </div>
                    <div class="section">
                        <div class="title">Workflow</div>
                        <input v-model="view.workflowName" placeholder="workflowName">
                        <div class="row">
                            <button @click="actions.listWorkflows()">workflow.list</button>
                            <button @click="actions.createWorkflow()">workflow.create</button>
                        </div>
                        <div class="row">
                            <button class="primary" @click="actions.openWorkflow()">workflow.open</button>
                        </div>
                        <div class="row">
                            <button @click="actions.resetDefault()">workflow.resetDefault</button>
                        </div>
                    </div>
                    <div class="section">
                        <div class="title">Save As</div>
                        <input v-model="view.targetName" placeholder="targetName">
                        <div class="row">
                            <button class="primary" @click="actions.saveAs()">workflow.saveAs</button>
                        </div>
                    </div>
                </div>

                <div v-if="view.activeView === 'Tabs'">
                    <div class="section">
                        <div class="title">Tabs @ {{ view.activeWorkspaceName || '-' }}</div>
                        <div class="list">
                            <button v-for="tab in view.tabs" :key="tab.tabName" :class="{primary: tab.active}" @click="actions.setActiveTab(tab.tabName)">{{ `${tab.tabName} ${tab.title || tab.url || ''}`.slice(0, 60) }}</button>
                        </div>
                        <div class="row">
                            <button @click="actions.refreshTabs()">tab.list</button>
                            <button @click="actions.createTab()">tab.create</button>
                        </div>
                        <div class="row">
                            <button @click="actions.closeActiveTab()">tab.close</button>
                        </div>
                    </div>
                </div>

                <div v-if="view.activeView === 'Rec'">
                    <div class="section">
                        <div class="title">Record</div>
                        <div class="row">
                            <button class="primary" @click="actions.startRecording()">record.start</button>
                            <button @click="actions.stopRecording()">record.stop</button>
                        </div>
                        <div class="row">
                            <button @click="actions.getRecording()">Get Unsaved</button>
                            <button @click="actions.clearRecording()">Clear Unsaved</button>
                        </div>
                        <div class="row3">
                            <input v-model="view.recordingName" placeholder="recordingName">
                            <button class="primary" @click="actions.saveRecording()">Save Recording</button>
                            <button @click="actions.listRecordings()">record.list</button>
                        </div>
                        <div class="list">
                            <div class="hint">unsaved stepCount: {{ view.unsavedStepCount }}</div>
                            <div v-for="recording in view.savedRecordings" :key="recording.recordingName" class="hint">{{ recording.recordingName }} ({{ recording.stepCount }})</div>
                        </div>
                    </div>
                </div>

                <div v-if="view.activeView === 'Play'">
                    <div class="section">
                        <div class="title">Play</div>
                        <select v-model="view.replaySource">
                            <option value="unsaved">Unsaved current recording</option>
                            <option v-for="recording in view.savedRecordings" :key="recording.recordingName" :value="recording.recordingName">{{ recording.recordingName }} ({{ recording.stepCount }})</option>
                        </select>
                        <div class="row">
                            <button class="primary" @click="actions.play()">Play</button>
                            <button @click="actions.stopPlaying()">Stop</button>
                        </div>
                        <div class="list">
                            <div v-for="event in view.playEvents.slice().reverse()" :key="event" class="hint">{{ event }}</div>
                        </div>
                    </div>
                </div>

                <div v-if="view.activeView === 'Flow'">
                    <div class="section">
                        <div class="title">DSL</div>
                        <textarea v-model="view.dslRaw"></textarea>
                        <div class="row">
                            <button @click="actions.flowAction('dsl.get', view.dslRaw)">dsl.get</button>
                            <button @click="actions.flowAction('dsl.save', view.dslRaw)">dsl.save</button>
                            <button @click="actions.flowAction('dsl.test', view.dslRaw)">dsl.test</button>
                            <button @click="actions.flowAction('dsl.run', view.dslRaw)">dsl.run</button>
                        </div>
                    </div>
                    <div class="section">
                        <div class="title">Checkpoint</div>
                        <textarea v-model="view.checkpointRaw"></textarea>
                        <div class="row">
                            <button @click="actions.flowAction('checkpoint.list', view.checkpointRaw)">checkpoint.list</button>
                            <button @click="actions.flowAction('checkpoint.get', view.checkpointRaw)">checkpoint.get</button>
                            <button @click="actions.flowAction('checkpoint.save', view.checkpointRaw)">checkpoint.save</button>
                            <button @click="actions.flowAction('checkpoint.delete', view.checkpointRaw)">checkpoint.delete</button>
                        </div>
                    </div>
                </div>

                <div v-if="view.activeView === 'ER'">
                    <div class="section">
                        <div class="title">Entity Rules State</div>
                        <div class="row">
                            <button @click="actions.copyDebug()">Copy JSON</button>
                            <button @click="actions.clearDebug()">Clear View</button>
                        </div>
                        <pre class="debug-json">{{ view.annotatorDebugText }}</pre>
                    </div>
                </div>

                <AgentSessionPanel v-if="view.activeView === 'Agent'" :view="view.agent" :handlers="agentHandlers"></AgentSessionPanel>

                <div v-if="view.activeView === 'Log'">
                    <div class="section">
                        <div class="title">Recent Actions (50)</div>
                        <div class="row">
                            <button @click="actions.clearLog()">Clear Log</button>
                            <button @click="actions.copyLast()">Copy Last</button>
                        </div>
                        <div class="log-list">
                            <div v-for="line in view.logLines" :key="line" class="log-item">{{ line }}</div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="footer"><pre>{{ view.lastReply }}</pre></div>
        </div>
        <div data-rpa-checkpoint-surface="true"></div>
        <div data-rpa-entity-rules-surface="true"></div>
    </div>
</template>
