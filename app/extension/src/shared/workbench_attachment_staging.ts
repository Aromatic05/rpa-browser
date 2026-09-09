import {
    stagedAttachmentReference,
    type WorkbenchAttachmentStagingStore,
    type WorkbenchChatAttachmentPayload,
    type WorkbenchStagedAttachmentReference,
} from '@rpa/ex-workbench/shell';
import {MSG} from './protocol.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

type RuntimeReply = Readonly<{ok?: boolean; data?: unknown; error?: unknown}>;

const sendRuntimeRequest = async (message: Record<string, unknown>): Promise<unknown> =>
    await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(message, (reply: RuntimeReply | undefined) => {
            const runtimeError = chrome.runtime.lastError;
            if (runtimeError) {reject(new Error(runtimeError.message)); return;}
            if (!reply?.ok) {
                reject(new Error(typeof reply?.error === 'string' ? reply.error : 'attachment staging request failed'));
                return;
            }
            resolve(reply.data);
        });
    });

const attachmentPayload = (value: unknown, reference: WorkbenchStagedAttachmentReference): WorkbenchChatAttachmentPayload => {
    if (!isRecord(value)
        || value.attachmentId !== reference.attachmentId
        || value.kind !== reference.kind
        || value.name !== reference.name
        || value.mediaType !== reference.mediaType
        || value.size !== reference.size) {
        throw new Error('The staged attachment no longer matches its reference.');
    }
    if (value.kind === 'text' && typeof value.text === 'string') {return value as WorkbenchChatAttachmentPayload;}
    if (value.kind === 'image' && typeof value.data === 'string') {return value as WorkbenchChatAttachmentPayload;}
    throw new Error('The staged attachment body is unavailable.');
};

export const createRuntimeWorkbenchAttachmentStagingStore = (
    workspaceName: string,
): WorkbenchAttachmentStagingStore => Object.freeze({
    stage: async (payload) => {
        const data = await sendRuntimeRequest({
            type: MSG.WORKBENCH_ATTACHMENT_STAGING,
            operation: 'stage',
            workspaceName,
            attachment: payload,
        });
        if (!isRecord(data) || typeof data.stageId !== 'string' || data.stageId.length === 0) {
            throw new Error('attachment staging did not return an id');
        }
        return stagedAttachmentReference(payload, data.stageId);
    },
    resolve: async (reference) => attachmentPayload(await sendRuntimeRequest({
        type: MSG.WORKBENCH_ATTACHMENT_STAGING,
        operation: 'resolve',
        workspaceName,
        stageId: reference.stageId,
    }), reference),
    release: async (reference) => {
        await sendRuntimeRequest({
            type: MSG.WORKBENCH_ATTACHMENT_STAGING,
            operation: 'release',
            workspaceName,
            stageId: reference.stageId,
        });
    },
});
