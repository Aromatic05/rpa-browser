import {Buffer} from 'node:buffer';
import type {ChatAttachmentPayload} from './contracts';

export const CHAT_ATTACHMENT_LIMITS = Object.freeze({
    maxCount: 8,
    maxTextBytes: 512 * 1024,
    maxImageBytes: 5 * 1024 * 1024,
    maxTotalBytes: 12 * 1024 * 1024,
    maxNameLength: 180,
    maxMediaTypeLength: 120,
});

const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const TEXT_APPLICATION_MEDIA_TYPES = new Set([
    'application/json',
    'application/jsonl',
    'application/javascript',
    'application/xml',
    'application/yaml',
    'application/x-yaml',
    'application/toml',
]);

export class ChatAttachmentValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ChatAttachmentValidationError';
    }
}

const fail = (message: string): never => {throw new ChatAttachmentValidationError(message);};

const requiredText = (record: Record<string, unknown>, field: string, maxLength: number): string => {
    const value = record[field];
    if (typeof value !== 'string' || value.trim().length === 0) {return fail(`${field} must be a non-empty string`);}
    const normalized = value.trim();
    if (normalized.length > maxLength) {return fail(`${field} is too long`);}
    return normalized;
};

const exactFields = (record: Record<string, unknown>, fields: readonly string[], index: number): void => {
    const allowed = new Set(fields);
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {fail(`attachments[${String(index)}] contains unsupported field: ${key}`);}
    }
};

const decodedBase64Size = (data: string): number => {
    if (data.length === 0 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(data)) {
        return fail('image attachment data must be canonical base64');
    }
    const decoded = Buffer.from(data, 'base64');
    const canonical = decoded.toString('base64');
    if (canonical !== data) {return fail('image attachment data must be canonical base64');}
    return decoded.byteLength;
};

const isTextMediaType = (mediaType: string): boolean =>
    mediaType.startsWith('text/') || TEXT_APPLICATION_MEDIA_TYPES.has(mediaType);

export const normalizeChatAttachments = (value: unknown): readonly ChatAttachmentPayload[] => {
    if (value === undefined) {return Object.freeze([]);}
    if (!Array.isArray(value)) {return fail('attachments must be an array');}
    if (value.length > CHAT_ATTACHMENT_LIMITS.maxCount) {
        return fail(`attachments may contain at most ${String(CHAT_ATTACHMENT_LIMITS.maxCount)} items`);
    }
    const ids = new Set<string>();
    let totalBytes = 0;
    const attachments = value.map((entry, index): ChatAttachmentPayload => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
            return fail(`attachments[${String(index)}] must be an object`);
        }
        const record = entry as Record<string, unknown>;
        const kind = record.kind;
        if (kind !== 'text' && kind !== 'image') {return fail(`attachments[${String(index)}].kind must be text or image`);}
        exactFields(record, kind === 'text'
            ? ['attachmentId', 'name', 'kind', 'mediaType', 'size', 'text']
            : ['attachmentId', 'name', 'kind', 'mediaType', 'size', 'data'], index);
        const attachmentId = requiredText(record, 'attachmentId', 120);
        if (ids.has(attachmentId)) {return fail(`duplicate attachment id: ${attachmentId}`);}
        ids.add(attachmentId);
        const name = requiredText(record, 'name', CHAT_ATTACHMENT_LIMITS.maxNameLength);
        const hasControlCharacter = Array.from(name).some((character) => character.charCodeAt(0) <= 0x1f);
        if (name.includes('/') || name.includes('\\') || hasControlCharacter) {
            return fail(`attachments[${String(index)}].name must be a plain file name`);
        }
        const mediaType = requiredText(record, 'mediaType', CHAT_ATTACHMENT_LIMITS.maxMediaTypeLength).toLowerCase();
        const size = record.size;
        if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
            return fail(`attachments[${String(index)}].size must be a non-negative integer`);
        }
        if (kind === 'text') {
            if (!isTextMediaType(mediaType)) {return fail(`unsupported text attachment media type: ${mediaType}`);}
            if (typeof record.text !== 'string') {return fail(`attachments[${String(index)}].text must be a string`);}
            const actualSize = Buffer.byteLength(record.text, 'utf8');
            if (actualSize !== size) {return fail(`attachments[${String(index)}].size does not match text bytes`);}
            if (actualSize > CHAT_ATTACHMENT_LIMITS.maxTextBytes) {return fail(`text attachment is too large: ${name}`);}
            totalBytes += actualSize;
            return Object.freeze({attachmentId, name, kind, mediaType, size, text: record.text});
        }
        if (!IMAGE_MEDIA_TYPES.has(mediaType)) {return fail(`unsupported image attachment media type: ${mediaType}`);}
        if (typeof record.data !== 'string') {return fail(`attachments[${String(index)}].data must be a base64 string`);}
        const actualSize = decodedBase64Size(record.data);
        if (actualSize !== size) {return fail(`attachments[${String(index)}].size does not match image bytes`);}
        if (actualSize > CHAT_ATTACHMENT_LIMITS.maxImageBytes) {return fail(`image attachment is too large: ${name}`);}
        totalBytes += actualSize;
        return Object.freeze({attachmentId, name, kind, mediaType, size, data: record.data});
    });
    if (totalBytes > CHAT_ATTACHMENT_LIMITS.maxTotalBytes) {return fail('combined attachments are too large');}
    return Object.freeze(attachments);
};
