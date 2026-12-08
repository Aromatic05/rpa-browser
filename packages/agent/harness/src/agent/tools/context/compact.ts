import type {AgentMessage} from '@earendil-works/pi-agent-core';
import {parseCompactSnapshotHeader} from './snapshot_text';

export const COMPACTABLE_SNAPSHOT_MIN_CHARS = 1500;
export const RETAINED_GET_CONTENT_RESULTS = 4;

type CompactableBrowserTool = 'browser.snapshot' | 'browser.get_content' | 'browser.take_screenshot';

const RETAINED_COUNT_BY_TOOL: Record<CompactableBrowserTool, number> = {
    'browser.snapshot': 1,
    'browser.take_screenshot': 1,
    'browser.get_content': RETAINED_GET_CONTENT_RESULTS,
};

const resolveCompactableTool = (toolName: unknown): CompactableBrowserTool | null => {
    if (toolName === 'browser.snapshot' || toolName === 'browser__snapshot') {
        return 'browser.snapshot';
    }
    if (toolName === 'browser.get_content' || toolName === 'browser__get_content') {
        return 'browser.get_content';
    }
    if (toolName === 'browser.take_screenshot' || toolName === 'browser__take_screenshot') {
        return 'browser.take_screenshot';
    }
    return null;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;

const extractTextContent = (content: unknown): string => {
    if (typeof content === 'string') {return content;}
    if (!Array.isArray(content)) {return '';}
    const parts: string[] = [];
    for (const block of content) {
        const record = asRecord(block);
        if (record?.type === 'text' && typeof record.text === 'string') {
            parts.push(record.text);
        }
    }
    return parts.join('\n');
};

const extractSnapshotMeta = (rawText: string): Record<string, unknown> => {
    const compactMeta = parseCompactSnapshotHeader(rawText);
    if (compactMeta) {return compactMeta;}

    let parsed: unknown;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        return {};
    }
    const root = asRecord(parsed);
    if (!root) {return {};}

    const candidates: Record<string, unknown>[] = [];
    const pushCandidate = (value: unknown): void => {
        const record = asRecord(value);
        if (record) {candidates.push(record);}
    };
    pushCandidate(root);
    pushCandidate(root.meta);
    const data = asRecord(root.data);
    if (data) {
        pushCandidate(data);
        pushCandidate(data.meta);
    }
    const content = asRecord(root.content);
    if (content) {
        pushCandidate(content);
        pushCandidate(content.meta);
    }

    const meta: Record<string, unknown> = {};
    for (const candidate of candidates) {
        if (meta.url === undefined) {
            if (typeof candidate.url === 'string' && candidate.url.length > 0) {
                meta.url = candidate.url;
            } else if (typeof candidate.pageUrl === 'string' && candidate.pageUrl.length > 0) {
                meta.url = candidate.pageUrl;
            }
        }
        if (meta.pageEpoch === undefined) {
            if (typeof candidate.pageEpoch === 'string' || typeof candidate.pageEpoch === 'number') {
                meta.pageEpoch = candidate.pageEpoch;
            }
        }
        if (meta.captureRevision === undefined && typeof candidate.captureRevision === 'number') {
            meta.captureRevision = candidate.captureRevision;
        }
        if (meta.mode === undefined) {
            if (typeof candidate.viewMode === 'string' && candidate.viewMode.length > 0) {
                meta.mode = candidate.viewMode;
            } else if (typeof candidate.mode === 'string' && candidate.mode.length > 0) {
                meta.mode = candidate.mode;
            }
        }
    }
    return meta;
};

const buildCompactedSummary = (
    tool: CompactableBrowserTool,
    originalChars: number,
    meta: Record<string, unknown>,
): string => {
    const note = tool === 'browser.snapshot'
        ? 'Older snapshot compacted to preserve context budget; call browser.snapshot again if fresh page detail is needed.'
        : 'Older content compacted to preserve context budget; call browser.get_content again if fresh page detail is needed.';
    const payload: Record<string, unknown> = {
        compacted: true,
        tool,
        note,
        originalChars,
        ...(Object.keys(meta).length > 0 ? {meta} : {}),
    };
    return JSON.stringify(payload);
};

const cloneWithCompactedText = (
    message: Extract<AgentMessage, {role: 'toolResult'}>,
    compactedText: string,
): AgentMessage => {
    const existingContent = Array.isArray(message.content) ? message.content : [];
    const nonTextBlocks = existingContent.filter((block) => block.type !== 'text');
    return {
        ...message,
        content: [{type: 'text', text: compactedText}, ...nonTextBlocks],
    };
};

/**
 * Compacts historical large `browser.snapshot`, `browser.take_screenshot`, and
 * `browser.get_content` tool results while retaining the most recent result(s)
 * of each tool intact (`browser.snapshot` and `browser.take_screenshot` retain
 * the latest 1; `browser.get_content` retains the latest 4 so cross-page
 * reading/aggregation does not lose earlier extracted text).
 * Pure helper: never mutates the input messages array or any message object.
 */
export const compactHistoricalBrowserSnapshots = (
    messages: readonly AgentMessage[],
): AgentMessage[] => {
    const indicesByTool = new Map<CompactableBrowserTool, number[]>();
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        if (message.role !== 'toolResult') {continue;}
        const tool = resolveCompactableTool((message as {toolName?: unknown}).toolName);
        if (!tool) {continue;}
        const list = indicesByTool.get(tool) ?? [];
        list.push(index);
        indicesByTool.set(tool, list);
    }

    const retainedIndices = new Set<number>();
    for (const [tool, indices] of indicesByTool) {
        const retainCount = RETAINED_COUNT_BY_TOOL[tool];
        for (const keptIndex of indices.slice(-retainCount)) {
            retainedIndices.add(keptIndex);
        }
    }

    return messages.map((message, index) => {
        if (message.role !== 'toolResult') {return message;}
        const tool = resolveCompactableTool((message as {toolName?: unknown}).toolName);
        if (!tool || retainedIndices.has(index)) {return message;}
        const rawText = extractTextContent((message as {content?: unknown}).content);
        if (rawText.length <= COMPACTABLE_SNAPSHOT_MIN_CHARS) {return message;}
        const meta = extractSnapshotMeta(rawText);
        const summary = buildCompactedSummary(tool, rawText.length, meta);
        return cloneWithCompactedText(message, summary);
    });
};
