import type {Action} from './protocol.js';
import {isRequestActionType} from './types.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (value: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
const LEGACY_ENVELOPE_FIELDS = ['scope', 'workspaceId', 'tabToken', 'tabName', 'tabId', 'windowId', 'chromeTabNo'] as const;
const LEGACY_PAYLOAD_FIELDS = ['scope', 'workspaceId', 'tabToken', 'tabId'] as const;

export type EnvelopeOk = {ok: true; action: Action};
export type EnvelopeErr = {ok: false; code: string; message: string};

const validateAddress = (action: Record<string, unknown>): string | null => {
    if (LEGACY_ENVELOPE_FIELDS.some((field) => has(action, field))) {return 'legacy address fields are not allowed';}
    const payload = action.payload;
    if (!isRecord(payload)) {return null;}
    if (has(payload, 'workspaceName') && typeof action.workspaceName === 'string' && action.workspaceName.trim().length > 0) {
        return 'workspaceName conflict: top-level and payload.workspaceName cannot both be set';
    }
    if (LEGACY_PAYLOAD_FIELDS.some((field) => has(payload, field))) {return 'legacy payload address fields are not allowed';}
    return null;
};

export const validateActionEnvelope = (incoming: unknown): EnvelopeOk | EnvelopeErr => {
    if (!isRecord(incoming) || incoming.v !== 1 || typeof incoming.id !== 'string' || typeof incoming.type !== 'string') {
        return {ok: false, code: 'ERR_BAD_ARGS', message: 'invalid action envelope'};
    }
    const addressError = validateAddress(incoming);
    if (addressError) {return {ok: false, code: 'ERR_BAD_ARGS', message: addressError};}
    if (!isRequestActionType(incoming.type)) {
        return {ok: false, code: 'ERR_BAD_ARGS', message: `unsupported command type '${incoming.type}'`};
    }
    return {ok: true, action: incoming as Action};
};

export const parseActionEnvelope = (incoming: Action): Action => {
    const record = incoming as unknown as Record<string, unknown>;
    const addressError = validateAddress(record);
    if (addressError) {throw new Error(addressError);}
    return incoming;
};
