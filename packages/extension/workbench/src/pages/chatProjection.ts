/**
 * Chat projection (AgentProductUI §10-§11): derives the Codex-style transcript
 * blocks from the sanitized active-task timeline. This is the compat mapping
 * between the current `AgentTaskView` projection and the product Chat
 * document contract.
 *
 * Hard rules enforced here (W10):
 * - raw tool events (`tool_started` / `tool_finished`) never become blocks;
 * - durations, call indices and args summaries are dropped, not reformatted;
 * - internal phase changes stay invisible;
 * - consecutive assistant output merges into ONE growing block (spec §10.1).
 */
import type { AgentTaskView, InteractionRequest } from "../contracts/product";
import { isTerminalStatus } from "../shell/projection";

export type ChatBlock =
    | { kind: 'user_message'; text: string }
    | { kind: 'assistant_message'; text: string; streaming: boolean }
    | { kind: 'browser_action'; summary: string; status: 'done' | 'failed' }
    | { kind: 'interaction_note'; summary: string; resolved: boolean }
    | { kind: 'artifact'; label: string }
    | { kind: 'system_notice'; text: string; tone: 'info' | 'warning' };

export type ChatTranscript = {
    blocks: ChatBlock[];
    /** The live interaction to resolve inline, if the task is waiting. */
    pendingInteraction?: InteractionRequest;
    /** True while the task is still producing output. */
    active: boolean;
    /** Terminal outcome label, once the task settles in place (I17). */
    outcome?: string;
};

const TERMINAL_LABELS: Record<string, string> = {
    completed: 'Task completed',
    failed: 'Task failed',
    cancelled: 'Task stopped',
    interrupted: 'Task interrupted',
};

/**
 * Project the sanitized timeline into chat blocks. Unknown or internal events
 * are skipped silently; nothing is fabricated.
 */
type ChatProjectionOptions = Readonly<{trustedInteractionSurface?: boolean}>;

const interactionTimelineSummary = (
    event: Extract<AgentTaskView['timeline'][number], {kind: 'interaction_requested' | 'interaction_resolved'}>,
    trusted: boolean,
): string => {
    if (trusted || event.interactionKind === 'clarification' || event.interactionKind === 'takeover') {
        return event.summary;
    }
    const recovery = event.interactionKind === 'recovery_decision';
    return event.kind === 'interaction_resolved'
        ? recovery ? 'Recovery confirmation resolved' : 'Confirmation resolved'
        : recovery ? 'Recovery confirmation required' : 'Confirmation required';
};

export const projectChatTranscript = (
    task: AgentTaskView | undefined,
    options: ChatProjectionOptions = {},
): ChatTranscript => {
    if (!task) {
        return { blocks: [], active: false };
    }
    const blocks: ChatBlock[] = [];
    let assistant: Extract<ChatBlock, { kind: 'assistant_message' }> | null = null;
    const closeAssistant = (): void => {
        assistant = null;
    };
    for (const event of task.timeline) {
        switch (event.kind) {
            case 'task_created':
                closeAssistant();
                blocks.push({ kind: 'user_message', text: event.summary });
                break;
            case 'assistant_output':
                if (!assistant) {
                    assistant = { kind: 'assistant_message', text: '', streaming: false };
                    blocks.push(assistant);
                }
                assistant.text += event.text;
                break;
            case 'effect_applied':
                closeAssistant();
                blocks.push({
                    kind: 'browser_action',
                    summary: event.summary,
                    status: event.status === 'ok' ? 'done' : 'failed',
                });
                break;
            case 'interaction_requested':
                closeAssistant();
                blocks.push({
                    kind: 'interaction_note',
                    summary: interactionTimelineSummary(event, options.trustedInteractionSurface === true),
                    resolved: false,
                });
                break;
            case 'interaction_resolved':
                closeAssistant();
                blocks.push({
                    kind: 'interaction_note',
                    summary: interactionTimelineSummary(event, options.trustedInteractionSurface === true),
                    resolved: true,
                });
                break;
            case 'human_guidance_started':
            case 'human_guidance_completed':
                closeAssistant();
                blocks.push({ kind: 'system_notice', text: event.summary, tone: 'info' });
                break;
            case 'world_conflict':
                closeAssistant();
                blocks.push({ kind: 'system_notice', text: event.summary, tone: 'warning' });
                break;
            case 'report_ready':
                closeAssistant();
                blocks.push({ kind: 'artifact', label: 'Report ready' });
                break;
            case 'task_terminated':
                closeAssistant();
                break;
            case 'phase_changed':
            case 'activity':
            case 'tool_started':
            case 'tool_finished':
                // Internal / raw tool activity: never rendered in Chat (W10).
                closeAssistant();
                break;
        }
    }
    const active = !isTerminalStatus(task.status);
    if (assistant && active) {
        assistant.streaming = task.status === 'running';
    }
    const pendingInteraction = task.status === 'waiting_for_user' ? task.interaction : undefined;
    return {
        blocks,
        ...(pendingInteraction ? { pendingInteraction } : {}),
        active,
        ...(isTerminalStatus(task.status) ? { outcome: TERMINAL_LABELS[task.status] ?? task.status } : {}),
    };
};
