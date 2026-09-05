import assert from 'node:assert/strict';
import test from 'node:test';
import {projectChatTurnMachine} from '../model/chatMachine.js';
import type {WorkbenchChatBlock, WorkbenchActiveTurn} from '../model/workbenchDocuments.js';

const running: WorkbenchActiveTurn = {chatId: 'chat-1', sessionId: 'session-1', state: 'running', resumable: false};

test('Chat turn machine derives pending/thinking/tool/responding from block FSMs', () => {
    const pending = projectChatTurnMachine({activeTurn: running, controlBusy: null, blocks: []});
    assert.equal(pending.state, 'pending_model');
    assert.equal(pending.primaryAction, 'stop');
    assert.equal(pending.canPause, true);
    const thinking: WorkbenchChatBlock = {kind: 'thinking', blockId: 'thinking-1', text: 'Inspecting', status: 'streaming', startedAt: 1};
    assert.equal(projectChatTurnMachine({activeTurn: running, controlBusy: null, blocks: [thinking]}).state, 'thinking');
    const tool: WorkbenchChatBlock = {
        kind: 'tool_call',
        blockId: 'tool-1',
        call: {toolCallId: 'call-1', toolName: 'browser.snapshot', classification: 'read', title: 'Inspect page', status: 'running', fields: []},
        at: 2,
    };
    assert.equal(projectChatTurnMachine({activeTurn: running, controlBusy: null, blocks: [thinking, tool]}).state, 'tool_running');
    const assistant: WorkbenchChatBlock = {kind: 'assistant_message', blockId: 'a-1', text: 'Done', status: 'streaming', startedAt: 3};
    assert.equal(projectChatTurnMachine({activeTurn: running, controlBusy: null, blocks: [thinking, {...tool, call: {...tool.call, status: 'succeeded'}}, assistant]}).state, 'responding');
});

test('Chat turn machine scopes runtime state to the newest turn and surfaces HITL waiting', () => {
    const historical: WorkbenchChatBlock = {
        kind: 'tool_call',
        blockId: 'old-tool',
        call: {toolCallId: 'old-call', toolName: 'browser.snapshot', classification: 'read', title: 'Inspect page', status: 'running', fields: []},
        at: 1,
    };
    const user: WorkbenchChatBlock = {kind: 'user_message', blockId: 'new-user', text: 'Continue', createdAt: 2};
    const waiting: WorkbenchChatBlock = {
        kind: 'interaction',
        blockId: 'approval-1',
        interaction: {kind: 'approval', headline: 'Approve submission', status: 'pending'},
    };
    assert.equal(projectChatTurnMachine({activeTurn: running, controlBusy: null, blocks: [historical, user]}).state, 'pending_model');
    const machine = projectChatTurnMachine({activeTurn: running, controlBusy: null, blocks: [historical, user, waiting]});
    assert.equal(machine.state, 'waiting_user');
    assert.equal(machine.primaryAction, 'stop');
    assert.equal(machine.canPause, false);
});

test('Chat turn machine gives control transitions and pause priority over model activity', () => {
    const stopping = projectChatTurnMachine({activeTurn: running, controlBusy: 'stopping', blocks: []});
    assert.equal(stopping.state, 'stopping');
    assert.equal(stopping.primaryDisabled, true);
    assert.equal(projectChatTurnMachine({activeTurn: running, controlBusy: 'pausing', blocks: []}).state, 'pausing');
    const paused = projectChatTurnMachine({activeTurn: {...running, state: 'paused', resumable: true}, controlBusy: null, blocks: []});
    assert.equal(paused.state, 'paused');
    assert.equal(paused.primaryAction, 'continue');
    const idle = projectChatTurnMachine({controlBusy: null, blocks: []});
    assert.equal(idle.state, 'idle');
    assert.equal(idle.primaryAction, 'send');
});
