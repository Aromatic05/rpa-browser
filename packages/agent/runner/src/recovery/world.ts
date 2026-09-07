import type {EntityKind} from '@rpa/script/steps';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import {buildPageSessionEntityView, filterPageSessionEntities} from '../session/entity_view';

export const entityExistsInPageSessionEntities = async (
    entry: PageSnapshotSessionEntry,
    args: {query: string; kind?: EntityKind | EntityKind[]; businessTag?: string | string[]},
): Promise<boolean> => {
    const entities = buildPageSessionEntityView(entry).entities;
    const matched = filterPageSessionEntities(entities, {
        kind: args.kind,
        businessTag: args.businessTag,
        query: args.query,
    });
    return matched.length > 0;
};

const normalizeText = (value: string | undefined): string | undefined => {
    const normalized = value?.replace(/\s+/g, ' ').trim();
    return normalized || undefined;
};

const visibleTextOfPageSession = (entry: PageSnapshotSessionEntry): string => {
    const observation = entry.capture.control.observation;
    const chunks: string[] = [];
    for (const nodeId of Object.keys(observation.nodes)) {
        if (!Object.hasOwn(observation.activity, nodeId)) {continue;}
        const facts = observation.activity[nodeId];
        if (!facts.rendered || facts.hiddenByStyle || !facts.subtreeActive || facts.inert) {continue;}
        const text = normalizeText(observation.text[nodeId]);
        if (text && !chunks.includes(text)) {chunks.push(text);}
    }
    return chunks.join(' ');
};

export const textVisibleInPageSession = async (
    entry: PageSnapshotSessionEntry,
    needle: string,
): Promise<boolean> => {
    const text = normalizeText(needle);
    if (!text) {return false;}
    return visibleTextOfPageSession(entry).includes(text);
};
