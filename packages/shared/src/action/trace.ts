export type ActionTransportTap = (stage: string, data: Record<string, unknown>) => void;

export const summarizeActionEnvelope = (raw: unknown): Record<string, unknown> => {
    if (!raw || typeof raw !== 'object') {
        return {kind: typeof raw, isObject: false};
    }
    const record = raw as Record<string, unknown>;
    const payload = record.payload;
    return {
        v: record.v,
        id: typeof record.id === 'string' ? record.id : undefined,
        replyTo: typeof record.replyTo === 'string' ? record.replyTo : undefined,
        type: typeof record.type === 'string' ? record.type : undefined,
        workspaceName: typeof record.workspaceName === 'string' ? record.workspaceName : undefined,
        payloadType: Array.isArray(payload) ? 'array' : typeof payload,
        payloadKeys: payload && typeof payload === 'object' ? Object.keys(payload).slice(0, 12) : [],
    };
};
