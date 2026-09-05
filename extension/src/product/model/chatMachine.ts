import type {WorkbenchActiveTurn, WorkbenchChatBlock} from './workbenchDocuments.js';

export type ChatTurnMachineState =
    | 'idle'
    | 'pending_model'
    | 'thinking'
    | 'tool_running'
    | 'responding'
    | 'waiting_user'
    | 'pausing'
    | 'paused'
    | 'resuming'
    | 'stopping';

export type ChatTurnPrimaryAction = 'send' | 'stop' | 'continue';

export type ChatTurnMachine = Readonly<{
    state: ChatTurnMachineState;
    label: string;
    active: boolean;
    primaryAction: ChatTurnPrimaryAction;
    primaryDisabled: boolean;
    canPause: boolean;
}>;

type ChatTurnMachineInput = Readonly<{
    activeTurn?: WorkbenchActiveTurn;
    waitingForUser?: boolean;
    controlBusy: 'pausing' | 'resuming' | 'stopping' | null;
    blocks: readonly WorkbenchChatBlock[];
}>;

const machine = (
    state: ChatTurnMachineState,
    label: string,
    active: boolean,
    primaryAction: ChatTurnPrimaryAction,
    primaryDisabled = false,
    canPause = false,
): ChatTurnMachine => Object.freeze({state, label, active, primaryAction, primaryDisabled, canPause});

/** Runtime blocks for the newest user turn only. Historical streaming artifacts
 * must never drive the current Composer or header state. */
const currentTurnBlocks = (blocks: readonly WorkbenchChatBlock[]): readonly WorkbenchChatBlock[] => {
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
        if (blocks[index]?.kind === 'user_message') {return blocks.slice(index);}
    }
    return blocks;
};

export const projectChatTurnMachine = (input: ChatTurnMachineInput): ChatTurnMachine => {
    if (input.controlBusy === 'stopping') {return machine('stopping', 'Stopping…', true, 'stop', true);}
    if (input.controlBusy === 'pausing') {return machine('pausing', 'Pausing…', true, 'stop', true);}
    if (input.controlBusy === 'resuming') {return machine('resuming', 'Resuming…', true, 'continue', true);}
    if (input.waitingForUser) {return machine('waiting_user', 'Waiting for you', true, 'stop');}
    if (input.activeTurn?.state === 'paused') {
        return machine('paused', 'Paused', true, 'continue', !input.activeTurn.resumable);
    }
    if (input.activeTurn?.state !== 'running') {return machine('idle', 'Idle', false, 'send');}

    const blocks = currentTurnBlocks(input.blocks);
    if (blocks.some((block) => block.kind === 'interaction' && block.interaction.status === 'pending')) {
        return machine('waiting_user', 'Waiting for you', true, 'stop');
    }
    if (blocks.some((block) => block.kind === 'tool_call' && block.call.status === 'running')) {
        return machine('tool_running', 'Running tool', true, 'stop', false, true);
    }
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
        const block = blocks[index];
        if (block.kind === 'thinking' && block.status === 'streaming') {
            return machine('thinking', 'Thinking', true, 'stop', false, true);
        }
        if (block.kind === 'assistant_message' && block.status === 'streaming' && block.text.length > 0) {
            return machine('responding', 'Responding', true, 'stop', false, true);
        }
    }
    return machine('pending_model', 'Pending', true, 'stop', false, true);
};
