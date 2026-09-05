import type {AgentMessage} from '@earendil-works/pi-agent-core';
import type {ImageContent} from '@earendil-works/pi-ai';
import type {AgentRunAttachment, AgentRunRequest} from './types';

const attachmentHeader = (attachment: AgentRunAttachment): string =>
    `${attachment.name} (${attachment.mediaType}, ${String(attachment.size)} bytes)`;

/** Materialize text attachments into the user text passed to Pi while keeping
 * image data in Pi's native `images` option. The product transcript remains
 * metadata-only; this function is the single model-visible attachment seam. */
export const materializeAgentUserInput = (
    request: Pick<AgentRunRequest, 'prompt' | 'attachments'>,
): Readonly<{text: string; images: readonly ImageContent[]; message: AgentMessage}> => {
    const attachments = request.attachments ?? [];
    const textAttachments = attachments.filter((attachment): attachment is Extract<AgentRunAttachment, {kind: 'text'}> =>
        attachment.kind === 'text');
    const imageAttachments = attachments.filter((attachment): attachment is Extract<AgentRunAttachment, {kind: 'image'}> =>
        attachment.kind === 'image');
    const parts = request.prompt.trim().length > 0 ? [request.prompt] : [];
    for (const attachment of textAttachments) {
        parts.push([
            `<attachment name=${JSON.stringify(attachment.name)} mediaType=${JSON.stringify(attachment.mediaType)} size=${String(attachment.size)}>`,
            attachment.text,
            '</attachment>',
        ].join('\n'));
    }
    if (imageAttachments.length > 0) {
        parts.push(`Attached images:\n${imageAttachments.map((attachment) => `- ${attachmentHeader(attachment)}`).join('\n')}`);
    }
    const text = parts.join('\n\n');
    const images = imageAttachments.map((attachment): ImageContent => ({
        type: 'image',
        data: attachment.data,
        mimeType: attachment.mediaType,
    }));
    const content = [
        {type: 'text' as const, text},
        ...images,
    ];
    const message: AgentMessage = {role: 'user', content, timestamp: Date.now()};
    return Object.freeze({
        text,
        images: Object.freeze(images),
        message,
    });
};
