import type {ObservationNodeId} from '@rpa/snapshot/model';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';

export const descendants = (
    entry: PageSnapshotSessionEntry,
    rootNodeId: ObservationNodeId,
): ObservationNodeId[] => {
    const out: ObservationNodeId[] = [];
    const stack = [...entry.capture.control.observation.children[rootNodeId]];
    while (stack.length > 0) {
        const current = stack.shift()!;
        out.push(current);
        stack.unshift(...entry.capture.control.observation.children[current]);
    }
    return out;
};

export const readNodeName = (entry: PageSnapshotSessionEntry, nodeId: ObservationNodeId): string | undefined => {
    const observation = entry.capture.control.observation;
    const attrs = observation.attributes[nodeId];
    return normalizeText(observation.accessibility[nodeId]?.name)
        ?? normalizeText(attrs['aria-label'])
        ?? normalizeText(attrs.title)
        ?? normalizeText(attrs.id)
        ?? readNodeText(entry, nodeId);
};

export const readNodeSearchText = (entry: PageSnapshotSessionEntry, nodeId: ObservationNodeId): string | undefined =>
    normalizeText([readNodeName(entry, nodeId), readNodeText(entry, nodeId)].filter(Boolean).join(' '));

const readNodeText = (entry: PageSnapshotSessionEntry, nodeId: ObservationNodeId): string | undefined => {
    const observation = entry.capture.control.observation;
    const values: string[] = [];
    const stack = [nodeId];
    while (stack.length > 0) {
        const current = stack.shift()!;
        const text = normalizeText(observation.text[current]);
        if (text && !values.includes(text)) {values.push(text);}
        stack.unshift(...observation.children[current]);
    }
    return normalizeText(values.join(' '));
};

const normalizeText = (value: string | undefined): string | undefined => {
    const normalized = value?.replace(/\s+/g, ' ').trim();
    return normalized || undefined;
};
