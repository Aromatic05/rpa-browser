import type {WorkbenchChatAttachmentPayload} from '../model/workbenchDocuments.js';

export const COMPOSER_ATTACHMENT_LIMITS = Object.freeze({
    maxCount: 8,
    maxTextBytes: 512 * 1024,
    maxImageBytes: 5 * 1024 * 1024,
    maxTotalBytes: 12 * 1024 * 1024,
});

const TEXT_APPLICATION_MEDIA_TYPES = new Set([
    'application/json',
    'application/jsonl',
    'application/javascript',
    'application/xml',
    'application/yaml',
    'application/x-yaml',
    'application/toml',
]);
const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const TEXT_EXTENSIONS = new Set([
    'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'xml', 'html', 'htm',
    'js', 'jsx', 'ts', 'tsx', 'css', 'scss', 'py', 'rs', 'go', 'java', 'c', 'h', 'cpp', 'hpp', 'sh',
    'toml', 'ini', 'conf', 'log', 'sql', 'dsl',
]);
const IMAGE_EXTENSION_MEDIA = new Map([
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['webp', 'image/webp'],
]);

const nextId = (): string => globalThis.crypto.randomUUID();

const extensionOf = (name: string): string => {
    const index = name.lastIndexOf('.');
    return index < 0 ? '' : name.slice(index + 1).toLowerCase();
};

const textMediaType = (file: File): string | null => {
    const mediaType = file.type.toLowerCase();
    if (mediaType.startsWith('text/') || TEXT_APPLICATION_MEDIA_TYPES.has(mediaType)) {return mediaType || 'text/plain';}
    return TEXT_EXTENSIONS.has(extensionOf(file.name)) ? 'text/plain' : null;
};

const imageMediaType = (file: File): string | null => {
    const mediaType = file.type.toLowerCase();
    if (IMAGE_MEDIA_TYPES.has(mediaType)) {return mediaType;}
    return IMAGE_EXTENSION_MEDIA.get(extensionOf(file.name)) ?? null;
};

const readText = (file: File): Promise<string> => new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onerror = () => { reject(reader.error ?? new Error(`Unable to read ${file.name}`)); };
    reader.onload = () => { resolve(typeof reader.result === 'string' ? reader.result : ''); };
    reader.readAsText(file, 'utf-8');
});

const readBase64 = (file: File): Promise<string> => new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onerror = () => { reject(reader.error ?? new Error(`Unable to read ${file.name}`)); };
    reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const comma = result.indexOf(',');
        if (comma < 0) {reject(new Error(`Unable to encode ${file.name}`)); return;}
        resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
});

const totalSize = (attachments: readonly WorkbenchChatAttachmentPayload[]): number =>
    attachments.reduce((sum, attachment) => sum + attachment.size, 0);

const assertCapacity = (
    current: readonly WorkbenchChatAttachmentPayload[],
    nextBytes: number,
): void => {
    if (current.length >= COMPOSER_ATTACHMENT_LIMITS.maxCount) {
        throw new Error(`At most ${String(COMPOSER_ATTACHMENT_LIMITS.maxCount)} attachments can be added.`);
    }
    if (totalSize(current) + nextBytes > COMPOSER_ATTACHMENT_LIMITS.maxTotalBytes) {
        throw new Error('Combined attachments are too large.');
    }
};

export const pastedTextAttachment = (
    text: string,
    ordinal: number,
    current: readonly WorkbenchChatAttachmentPayload[],
): WorkbenchChatAttachmentPayload => {
    const size = new TextEncoder().encode(text).byteLength;
    if (size > COMPOSER_ATTACHMENT_LIMITS.maxTextBytes) {throw new Error('Pasted text is too large to attach.');}
    assertCapacity(current, size);
    return Object.freeze({
        attachmentId: nextId(),
        name: `Pasted text ${String(ordinal)}`,
        kind: 'text',
        mediaType: 'text/plain',
        size,
        text,
    });
};

export const fileAttachment = async (
    file: File,
    current: readonly WorkbenchChatAttachmentPayload[],
): Promise<WorkbenchChatAttachmentPayload> => {
    const imageType = imageMediaType(file);
    if (imageType) {
        if (file.size > COMPOSER_ATTACHMENT_LIMITS.maxImageBytes) {throw new Error(`${file.name} is too large.`);}
        assertCapacity(current, file.size);
        return Object.freeze({
            attachmentId: nextId(),
            name: file.name || 'Image',
            kind: 'image',
            mediaType: imageType,
            size: file.size,
            data: await readBase64(file),
        });
    }
    const mediaType = textMediaType(file);
    if (!mediaType) {throw new Error(`${file.name || 'This file'} is not a supported text or image attachment.`);}
    const text = await readText(file);
    const size = new TextEncoder().encode(text).byteLength;
    if (size > COMPOSER_ATTACHMENT_LIMITS.maxTextBytes) {throw new Error(`${file.name} is too large.`);}
    assertCapacity(current, size);
    return Object.freeze({
        attachmentId: nextId(),
        name: file.name || 'Text attachment',
        kind: 'text',
        mediaType,
        size,
        text,
    });
};

export const readableAttachmentSize = (bytes: number): string => {
    if (bytes < 1024) {return `${String(bytes)} B`;}
    if (bytes < 1024 * 1024) {return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;}
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
