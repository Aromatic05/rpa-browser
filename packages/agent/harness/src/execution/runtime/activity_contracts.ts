import type {AgentToolActivityEvent} from '../../agent/trace/contracts';

export type AgentRunActivityEvent =
    | AgentToolActivityEvent
    | Readonly<{kind: 'assistant_text_delta'; delta: string}>
    | Readonly<{kind: 'assistant_text_end'}>
    | Readonly<{kind: 'assistant_thinking_started'}>
    | Readonly<{kind: 'assistant_thinking_delta'; delta: string}>
    | Readonly<{kind: 'assistant_thinking_end'}>
    | Readonly<{
        kind: 'browser_action';
        action: Readonly<{
            presentationActionId: string;
            verb: string;
            entity?: string;
            entityBinding?: Readonly<{
                label: string;
                profileName: string;
                entityKey: string;
                businessTag: string;
            }>;
            effectSemantics: 'unknown' | 'reversible' | 'compensatable' | 'irreversible';
            state: 'started' | 'finished';
            status?: 'succeeded' | 'failed';
            sourceLocation?: Readonly<{source: string; line?: number}>;
        }>;
    }>;
