import type {AgentTool} from '@earendil-works/pi-agent-core';
import {Type} from '@earendil-works/pi-ai';
import {validateModelRequestedInteraction, type ModelRequestedInteraction} from '../../agent/interaction';

export const REQUEST_INTERACTION_TOOL = 'agent.request_interaction';

/**
 * Model-facing discriminator. Only the three allowed kinds are expressible;
 * `approval` is structurally absent because it is generated solely from an
 * objectively detected irreversible barrier. Every branch is closed
 * (`additionalProperties:false`) so no session/run/continuation/internal id can
 * be smuggled through the tool arguments. `validateModelRequestedInteraction`
 * remains the authoritative runtime validator.
 */
export const requestInteractionSchema = Type.Unsafe<Record<string, unknown>>({
    type: 'object',
    required: ['kind'],
    oneOf: [
        {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'question', 'schema'],
            properties: {
                kind: {const: 'clarification'},
                question: {type: 'string', minLength: 1},
                schema: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['field', 'type'],
                    properties: {
                        field: {type: 'string', minLength: 1},
                        type: {enum: ['text', 'number', 'date', 'select']},
                        allowed: {type: 'array', items: {type: 'string'}},
                        min: {type: 'number'},
                        max: {type: 'number'},
                        maxLength: {type: 'number'},
                        default: {},
                        safeOnTimeout: {type: 'boolean'},
                    },
                },
            },
        },
        {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'failureSummary', 'options'],
            properties: {
                kind: {const: 'recovery_decision'},
                failureSummary: {type: 'string', minLength: 1},
                options: {
                    type: 'array',
                    minItems: 1,
                    items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['id', 'kind', 'label', 'eligible'],
                        properties: {
                            id: {type: 'string', minLength: 1},
                            kind: {enum: ['retry', 'repair', 'rollback', 'rewind', 'terminate']},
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
            },
        },
        {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'reason', 'guidanceModes'],
            properties: {
                kind: {const: 'takeover'},
                reason: {type: 'string', minLength: 1},
                scope: {enum: ['workspace', 'tab']},
                guidanceModes: {type: 'array', minItems: 1, items: {enum: ['manual', 'teach', 'annotate']}},
                teachKind: {enum: ['procedure', 'recovery', 'demonstration']},
            },
        },
    ],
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
    execute: async () => {
        throw new Error(`${REQUEST_INTERACTION_TOOL} is intercepted before execution and pauses the task`);
    },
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
