import {
    ProductFaultError,
    productFault,
    type ProductFault,
    type ProductFaultCategory,
    type ProductFaultOwner,
    type ProductSuggestedAction,
} from '@rpa/shared/product';

const categoryFor = (code: string): ProductFaultCategory => {
    if (code === 'ERR_STALE' || code === 'ERR_NOT_FOUND') {return 'stale';}
    if (code === 'ERR_CONFLICT' || code === 'ERR_ACTIVITY_CONFLICT') {return 'conflict';}
    if (code === 'ERR_UNSUPPORTED') {return 'unsupported';}
    if (code === 'ERR_CREDENTIAL') {return 'credential';}
    if (code === 'ERR_TRANSPORT') {return 'transport';}
    if (code === 'ERR_CANCELLED') {return 'cancelled';}
    if (code === 'ERR_INTERNAL') {return 'internal';}
    return 'precondition';
};

const defaultsFor = (category: ProductFaultCategory): Readonly<{
    retryable: boolean;
    suggestedActions: readonly ProductSuggestedAction[];
}> => {
    switch (category) {
        case 'stale': return {retryable: false, suggestedActions: ['refresh']};
        case 'conflict': return {retryable: true, suggestedActions: ['retry']};
        case 'credential': return {retryable: false, suggestedActions: ['open_settings']};
        case 'transport': return {retryable: true, suggestedActions: ['retry']};
        default: return {retryable: false, suggestedActions: []};
    }
};

export const makeProductFault = (
    code: string,
    message: string,
    owner: ProductFaultOwner = 'product',
    overrides: Readonly<{
        category?: ProductFaultCategory;
        retryable?: boolean;
        suggestedActions?: readonly ProductSuggestedAction[];
    }> = {},
): ProductFault => {
    const category = overrides.category ?? categoryFor(code);
    const defaults = defaultsFor(category);
    return productFault({
        code,
        category,
        message,
        owner,
        retryable: overrides.retryable ?? defaults.retryable,
        suggestedActions: overrides.suggestedActions ?? defaults.suggestedActions,
    });
};

export const productError = (
    code: string,
    message: string,
    owner: ProductFaultOwner = 'product',
    overrides?: Readonly<{
        category?: ProductFaultCategory;
        retryable?: boolean;
        suggestedActions?: readonly ProductSuggestedAction[];
    }>,
): ProductFaultError => new ProductFaultError(makeProductFault(code, message, owner, overrides));

export const productFaultHttpStatus = (fault: ProductFault): number => {
    if (fault.category === 'credential') {return 401;}
    if (fault.code === 'ERR_NOT_FOUND' || fault.code === 'ERR_LIBRARY_UNAVAILABLE') {return 404;}
    if (fault.code === 'ERR_BAD_STATE' || fault.category === 'conflict' || fault.category === 'stale' || fault.category === 'cancelled') {return 409;}
    if (fault.category === 'precondition' || fault.category === 'unsupported') {return 400;}
    return 500;
};
