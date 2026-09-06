export type AgentRunActivityEvent =
    | Readonly<{kind: 'assistant_text_delta'; delta: string}>
    | Readonly<{kind: 'assistant_text_end'}>
    | Readonly<{kind: 'assistant_thinking_started'}>
    | Readonly<{kind: 'assistant_thinking_delta'; delta: string}>
    | Readonly<{kind: 'assistant_thinking_end'}>
    | Readonly<{
        kind: 'tool_started';
        toolCallId: string;
        toolName: string;
        classification: 'read' | 'control' | 'effect';
        args: unknown;
        startedAt: number;
    }>
    | Readonly<{
        kind: 'tool_finished';
        toolCallId: string;
        toolName: string;
        classification: 'read' | 'control' | 'effect';
        isError: boolean;
        durationMs: number;
    }>
    | Readonly<{
        kind: 'tool_output_update';
        toolCallId: string;
        toolName: string;
        classification: 'read' | 'control' | 'effect';
    }>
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
