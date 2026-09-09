import type {WorkbenchChatAttachmentPayload} from '@rpa/ex-workbench/shell';

export type WorkbenchAttachmentStagingRepository = Readonly<{
    stage(workspaceName: string, attachment: WorkbenchChatAttachmentPayload): Promise<string>;
    resolve(workspaceName: string, stageId: string): Promise<WorkbenchChatAttachmentPayload | null>;
    release(workspaceName: string, stageId: string): Promise<void>;
}>;

type StageRecord = Readonly<{
    key: string;
    workspaceName: string;
    stageId: string;
    attachment: WorkbenchChatAttachmentPayload;
    stagedAt: number;
}>;

const DB_NAME = 'rpa-workbench-attachment-staging';
const STORE_NAME = 'attachments';
const DB_VERSION = 1;

const recordKey = (workspaceName: string, stageId: string): string => `${workspaceName}\u0000${stageId}`;

const openDatabase = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => {reject(request.error ?? new Error('attachment staging database open failed'));};
    request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
            database.createObjectStore(STORE_NAME, {keyPath: 'key'});
        }
    };
    request.onsuccess = () => {resolve(request.result);};
});

const requestValue = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
    request.onerror = () => {reject(request.error ?? new Error('attachment staging request failed'));};
    request.onsuccess = () => {resolve(request.result);};
});

const transactionDone = (transaction: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
    transaction.oncomplete = () => {resolve();};
    transaction.onerror = () => {reject(transaction.error ?? new Error('attachment staging transaction failed'));};
    transaction.onabort = () => {reject(transaction.error ?? new Error('attachment staging transaction aborted'));};
});

export const createIndexedDbWorkbenchAttachmentStagingRepository = (): WorkbenchAttachmentStagingRepository => {
    let databasePromise: Promise<IDBDatabase> | null = null;
    const database = (): Promise<IDBDatabase> => {
        databasePromise ??= openDatabase();
        return databasePromise;
    };

    return Object.freeze({
        stage: async (workspaceName, attachment) => {
            const stageId = crypto.randomUUID();
            const db = await database();
            const transaction = db.transaction(STORE_NAME, 'readwrite');
            const record: StageRecord = {
                key: recordKey(workspaceName, stageId),
                workspaceName,
                stageId,
                attachment,
                stagedAt: Date.now(),
            };
            transaction.objectStore(STORE_NAME).put(record);
            await transactionDone(transaction);
            return stageId;
        },
        resolve: async (workspaceName, stageId) => {
            const db = await database();
            const transaction = db.transaction(STORE_NAME, 'readonly');
            const record = await requestValue(transaction.objectStore(STORE_NAME).get(recordKey(workspaceName, stageId))) as StageRecord | undefined;
            await transactionDone(transaction);
            return record?.attachment ?? null;
        },
        release: async (workspaceName, stageId) => {
            const db = await database();
            const transaction = db.transaction(STORE_NAME, 'readwrite');
            transaction.objectStore(STORE_NAME).delete(recordKey(workspaceName, stageId));
            await transactionDone(transaction);
        },
    });
};
