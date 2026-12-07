import type {AgentTool} from '@earendil-works/pi-agent-core';
import {Type} from '@earendil-works/pi-ai';
import {validateModelRequestedInteraction, type ModelRequestedInteraction} from '../../agent/interaction';

export const REQUEST_INTERACTION_TOOL = 'agent.request_interaction';

/**
 * Model-facing OpenAI-compatible flat tool schema. Only the three allowed kinds
 * are expressible (`clarification`, `recovery_decision`, `takeover`); `approval`
 * is structurally absent because it is generated solely from an objectively
 * detected irreversible barrier. The top-level object is flat (top-level
 * `properties` with no top-level `oneOf`/`anyOf`/`allOf`) so OpenAI-compatible
 * providers and proxies accept it, and closed (`additionalProperties: false`)
 * so no session/run/continuation/internal id can be smuggled through tool
 * arguments. `validateModelRequestedInteraction` remains the authoritative
 * runtime validator enforcing per-kind required and allowed fields.
 */
export const requestInteractionSchema = Type.Unsafe<Record<string, unknown>>({
    type: 'object',
    additionalProperties: false,
    required: ['kind'],
    properties: {
        kind: {
            type: 'string',
            enum: ['clarification', 'recovery_decision', 'takeover'],
            description: 'Interaction kind to request.',
        },
        question: {
            type: 'string',
            minLength: 1,
            description: 'Required for kind="clarification". Bounded question shown to the user.',
        },
        schema: {
            type: 'object',
            additionalProperties: false,
            required: ['field', 'type'],
            description: 'Required for kind="clarification". Answer field schema.',
            properties: {
                field: {type: 'string', minLength: 1},
                type: {type: 'string', enum: ['text', 'number', 'date', 'select']},
                allowed: {type: 'array', items: {type: 'string'}},
                min: {type: 'number'},
                max: {type: 'number'},
                maxLength: {type: 'number'},
                default: {
                    anyOf: [
                        {type: 'string'},
                        {type: 'number'},
                        {type: 'boolean'},
                    ],
                },
                safeOnTimeout: {type: 'boolean'},
            },
        },
        failureSummary: {
            type: 'string',
            minLength: 1,
            description: 'Required for kind="recovery_decision". Summary of the failed step.',
        },
        options: {
            type: 'array',
            minItems: 1,
            description: 'Required for kind="recovery_decision". Explicit recovery options.',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['id', 'kind', 'label', 'eligible'],
                properties: {
                    id: {type: 'string', minLength: 1},
                    kind: {type: 'string', enum: ['retry', 'repair', 'rollback', 'rewind', 'terminate']},
                    label: {type: 'string', minLength: 1},
                    eligible: {type: 'boolean'},
                    block: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['code', 'message'],
                        properties: {
                            code: {type: 'string', minLength: 1},
                            message: {type: 'string', minLength: 1},
                        },
                    },
                },
            },
        },
        reason: {
            type: 'string',
            minLength: 1,
            description: 'Required for kind="takeover". Why human takeover or guidance is needed.',
        },
        scope: {
            type: 'string',
            enum: ['workspace', 'tab'],
            description: 'Optional for kind="takeover". Scope of takeover ("workspace" or "tab").',
        },
        guidanceModes: {
            type: 'array',
            minItems: 1,
            description: 'Required for kind="takeover". Allowed guidance modes.',
            items: {type: 'string', enum: ['manual', 'teach', 'annotate']},
        },
        teachKind: {
            type: 'string',
            enum: ['procedure', 'recovery', 'demonstration'],
            description: 'Optional for kind="takeover". Teaching mode subtype.',
        },
    },
});

/**
 * Read/control-only request seam: the model asks for a bounded human
 * interaction (clarification / recovery decision / takeover) instead of a
 * generic message. It is intercepted in `beforeToolCall` and never executes; an
 * invalid payload is blocked with the validation error so the model can retry,
 * a valid payload pauses the run and the SessionManager creates the typed
 * InteractionRecord. It exposes no session/run/continuation ids to the model.
 */
export const requestInteractionTool: AgentTool = {
    name: REQUEST_INTERACTION_TOOL,
    label: REQUEST_INTERACTION_TOOL,
    description: [
        'Request a structured user interaction. Use it only when the task genuinely requires bounded human input:',
        '"clarification" (missing bounded information with a schema),',
        '"recovery_decision" (a failed step needs human judgment between explicit backend options), or',
        '"takeover" (manual/teach/annotate guidance such as 2FA).',
        'The task pauses for the user and resumes from the SAME retained execution after the answer.',
        '"approval" cannot be requested; it is generated only when an objectively irreversible effect is detected.',
        'Do not use it for routine recoverable DOM drift or to ask open-ended questions.',
    ].join(' '),
    parameters: requestInteractionSchema,
    execute: () => Promise.reject(new Error(`${REQUEST_INTERACTION_TOOL} is intercepted before execution and pauses the task`)),
};

export const tryValidateInteractionRequest = (
    args: unknown,
): {ok: true; payload: ModelRequestedInteraction} | {ok: false; error: string} => {
    try {
        return {ok: true, payload: validateModelRequestedInteraction(args)};
    } catch (error) {
        return {ok: false, error: error instanceof Error ? error.message : String(error)};
    }
};
