export const PRODUCT_FAULT_CATEGORIES = [
    'precondition',
    'unsupported',
    'conflict',
    'stale',
    'credential',
    'transport',
    'cancelled',
    'internal',
] as const;

export type ProductFaultCategory = (typeof PRODUCT_FAULT_CATEGORIES)[number];

export const PRODUCT_FAULT_OWNERS = [
    'product',
    'workspace',
    'model',
    'authoring',
    'transport',
    'chat',
    'program',
    'resource',
    'run',
] as const;

export type ProductFaultOwner = (typeof PRODUCT_FAULT_OWNERS)[number];

export const PRODUCT_SUGGESTED_ACTIONS = [
    'retry',
    'refresh',
    'open_settings',
    'open_target_page',
    'cancel',
] as const;

export type ProductSuggestedAction = (typeof PRODUCT_SUGGESTED_ACTIONS)[number];

/** Product-safe failure semantics. Raw provider payloads, request ids, stack
 * traces, transport frames and internal action names never belong here. */
export type ProductFault = Readonly<{
    code: string;
    category: ProductFaultCategory;
    message: string;
    retryable: boolean;
    suggestedActions: readonly ProductSuggestedAction[];
    owner: ProductFaultOwner;
}>;

export type ProductOperation<T> =
    | Readonly<{status: 'succeeded'; value: T}>
    | Readonly<{status: 'rejected'; fault: ProductFault}>
    | Readonly<{status: 'failed'; fault: ProductFault}>;

export const productFault = (input: Readonly<{
    code: string;
    category: ProductFaultCategory;
    message: string;
    retryable?: boolean;
    suggestedActions?: readonly ProductSuggestedAction[];
    owner: ProductFaultOwner;
}>): ProductFault => Object.freeze({
    code: input.code,
    category: input.category,
    message: input.message,
    retryable: input.retryable === true,
    suggestedActions: Object.freeze([...(input.suggestedActions ?? [])]),
    owner: input.owner,
});

export const productSucceeded = <T>(value: T): ProductOperation<T> => Object.freeze({status: 'succeeded', value});
export const productRejected = <T = never>(fault: ProductFault): ProductOperation<T> => Object.freeze({status: 'rejected', fault});
export const productFailed = <T = never>(fault: ProductFault): ProductOperation<T> => Object.freeze({status: 'failed', fault});

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringIn = <T extends string>(value: unknown, values: readonly T[]): value is T =>
    typeof value === 'string' && values.some((candidate) => candidate === value);

const PRODUCT_FAULT_KEYS = new Set([
    'code',
    'category',
    'message',
    'retryable',
    'suggestedActions',
    'owner',
]);

export const isProductFault = (value: unknown): value is ProductFault => {
    if (!isRecord(value)) {return false;}
    const keys = Object.keys(value);
    return keys.length === PRODUCT_FAULT_KEYS.size
        && keys.every((key) => PRODUCT_FAULT_KEYS.has(key))
        && typeof value.code === 'string'
        && value.code.trim().length > 0
        && isStringIn(value.category, PRODUCT_FAULT_CATEGORIES)
        && typeof value.message === 'string'
        && value.message.trim().length > 0
        && typeof value.retryable === 'boolean'
        && Array.isArray(value.suggestedActions)
        && value.suggestedActions.every((action) => isStringIn(action, PRODUCT_SUGGESTED_ACTIONS))
        && isStringIn(value.owner, PRODUCT_FAULT_OWNERS);
};

export class ProductFaultError extends Error {
    readonly fault: ProductFault;

    constructor(fault: ProductFault) {
        super(fault.message);
        this.name = 'ProductFaultError';
        this.fault = fault;
    }
}
