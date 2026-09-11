import {ProductFaultError, productFault} from '@rpa/shared/product';
import type {ProductBackendClient, WorkbenchBackendClient} from '../shared/product_transport.js';

export type ContentCommandAuthority = Readonly<{
    isActive: () => boolean;
    dispose?: () => void;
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
    'chatEvents',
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
    'runHistory',
    'runEvents',
]);

const AUTHORITY_ERROR = 'trusted user event required for privileged Workbench command';

const COMMAND_EVENT_TYPES = [
    'click',
    'auxclick',
    'dblclick',
    'contextmenu',
    'keydown',
    'keyup',
    'beforeinput',
    'input',
    'change',
    'submit',
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'touchstart',
    'touchend',
    'drop',
] as const;

/**
 * Event-derived authority for the content surface. Browser userActivation is
 * an ambient capability that a synthetic event can borrow after a real click.
 * Instead, the isolated content world records the provenance of the latest
 * relevant DOM input event in capture phase.
 *
 * The lease intentionally survives the originating handler because legitimate
 * Workbench operations (Chat resolution, Build, editor persistence) cross
 * Promise boundaries before reaching the backend. Any later synthetic event
 * overwrites the lease with false before its handler runs, so it cannot borrow
 * a previous real event's authority.
 */
export const browserContentCommandAuthority = (
    target: Document = document,
): ContentCommandAuthority => {
    let active = false;
    const onEvent = (event: Event): void => {
        active = event.isTrusted;
    };
    for (const type of COMMAND_EVENT_TYPES) {
        target.addEventListener(type, onEvent, true);
    }
    return {
        isActive: () => active,
        dispose: () => {
            active = false;
            for (const type of COMMAND_EVENT_TYPES) {
                target.removeEventListener(type, onEvent, true);
            }
        },
    };
};

export const requireContentCommandAuthority = (authority: ContentCommandAuthority): void => {
    if (!authority.isActive()) {
        throw new ProductFaultError(productFault({
            code: 'ERR_UNTRUSTED_PRODUCT_CALLER',
            category: 'precondition',
            message: AUTHORITY_ERROR,
            retryable: false,
            suggestedActions: [],
            owner: 'product',
        }));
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
 * default unless the currently dispatching browser event is trusted.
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
