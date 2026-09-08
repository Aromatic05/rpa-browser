import {
    ProductTransportError,
    type ProductBackendClient,
    type WorkbenchBackendClient,
} from '../shared/product_transport.js';

export type ContentCommandAuthority = Readonly<{
    isActive: () => boolean;
}>;

const PRODUCT_READ_METHODS = new Set<string>([
    'workspaceView',
    'modelStatus',
    'listTasks',
    'taskView',
    'taskDiagnostics',
    'events',
    'librarySummary',
]);

const WORKBENCH_READ_METHODS = new Set<string>([
    'snapshot',
    'chatOpen',
    'chatGet',
    'programDraftGet',
    'programList',
    'programOpen',
    'programValidate',
    'programValidateSource',
    'resourceList',
    'resourceOpen',
    'resourceRead',
    'resourceValidate',
    'runGet',
    'runEvents',
]);

const AUTHORITY_ERROR = 'trusted user activation required for privileged Workbench command';

export const browserContentCommandAuthority = (): ContentCommandAuthority => ({
    isActive: () => typeof navigator !== 'undefined' && navigator.userActivation?.isActive === true,
});

export const requireContentCommandAuthority = (authority: ContentCommandAuthority): void => {
    if (!authority.isActive()) {
        throw new ProductTransportError('auth', AUTHORITY_ERROR);
    }
};

const guardMethods = <T extends object>(
    target: T,
    readMethods: ReadonlySet<string>,
    authority: ContentCommandAuthority,
): T => new Proxy(target, {
    get(current, property, receiver) {
        const value = Reflect.get(current, property, receiver) as unknown;
        if (typeof value !== 'function') {return value;}
        const method = value as (...args: unknown[]) => unknown;
        const bound = method.bind(current);
        if (typeof property === 'string' && readMethods.has(property)) {return bound;}
        return (...args: unknown[]): unknown => {
            requireContentCommandAuthority(authority);
            return bound(...args);
        };
    },
});

/**
 * Content-surface authority boundary. Reads stay available for projection and
 * low-authority navigation. Every other Product/Workbench method is denied by
 * default unless the browser reports a current real-user activation.
 *
 * New methods therefore fail closed until explicitly classified as read-only.
 */
export const guardContentProductClient = (
    client: ProductBackendClient,
    authority: ContentCommandAuthority,
): ProductBackendClient => {
    const guardedWorkbench: WorkbenchBackendClient | undefined = client.workbench
        ? guardMethods(client.workbench, WORKBENCH_READ_METHODS, authority)
        : undefined;
    const guarded = guardMethods(client, PRODUCT_READ_METHODS, authority);
    return new Proxy(guarded, {
        get(current, property, receiver) {
            if (property === 'workbench') {return guardedWorkbench;}
            return Reflect.get(current, property, receiver) as unknown;
        },
    });
};

export const isReadOnlyAuthoringAction = (type: string): boolean =>
    type === 'checkpoint.record.get' || type === 'record.get';
