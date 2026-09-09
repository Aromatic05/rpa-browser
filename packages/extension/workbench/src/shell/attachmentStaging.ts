import type {WorkbenchChatAttachment, WorkbenchChatAttachmentPayload} from './workbenchDocuments.js';

export type WorkbenchStagedAttachmentReference = Readonly<WorkbenchChatAttachment & {
    /** Opaque extension-owned staging identity. No attachment body is stored in Presentation state. */
    stageId: string;
}>;

export type WorkbenchAttachmentStagingStore = Readonly<{
    stage(payload: WorkbenchChatAttachmentPayload): Promise<WorkbenchStagedAttachmentReference>;
    resolve(reference: WorkbenchStagedAttachmentReference): Promise<WorkbenchChatAttachmentPayload>;
    release(reference: WorkbenchStagedAttachmentReference): Promise<void>;
}>;

export const stagedAttachmentReference = (
    payload: WorkbenchChatAttachmentPayload,
    stageId: string,
): WorkbenchStagedAttachmentReference => Object.freeze({
    stageId,
    attachmentId: payload.attachmentId,
    name: payload.name,
    kind: payload.kind,
    mediaType: payload.mediaType,
    size: payload.size,
});

/** Volatile fallback used by isolated Workbench/tests. Real extension composition
 * injects an extension-owned durable staging store. */
export const createMemoryWorkbenchAttachmentStagingStore = (): WorkbenchAttachmentStagingStore => {
    const payloads = new Map<string, WorkbenchChatAttachmentPayload>();
    return Object.freeze({
        stage: (payload) => {
            const stageId = globalThis.crypto.randomUUID();
            payloads.set(stageId, payload);
            return Promise.resolve(stagedAttachmentReference(payload, stageId));
        },
        resolve: (reference) => {
            const payload = payloads.get(reference.stageId);
            if (payload?.attachmentId !== reference.attachmentId) {
                return Promise.reject(new Error('The staged attachment is no longer available.'));
            }
            return Promise.resolve(payload);
        },
        release: (reference) => {
            payloads.delete(reference.stageId);
            return Promise.resolve();
        },
    });
};
