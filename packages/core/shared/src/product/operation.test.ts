import assert from 'node:assert/strict';
import test from 'node:test';
import {
    isProductFault,
    productFault,
    productRejected,
    productSucceeded,
} from './operation';

test('ProductFault accepts only the product-safe canonical shape', () => {
    const fault = productFault({
        code: 'ERR_STALE',
        category: 'stale',
        message: 'This view is out of date.',
        retryable: false,
        suggestedActions: ['refresh'],
        owner: 'product',
    });
    assert.equal(isProductFault(fault), true);
    assert.equal(isProductFault({...fault, requestId: 'req-sensitive'}), false);
    assert.equal(isProductFault({...fault, rawResponse: {error: 'provider detail'}}), false);
    assert.equal(isProductFault({...fault, suggestedActions: ['refresh', 'inspect_raw']}), false);
});

test('ProductOperation keeps rejection distinct from execution failure', () => {
    const fault = productFault({
        code: 'ERR_UNSUPPORTED',
        category: 'unsupported',
        message: 'This action is not supported.',
        retryable: false,
        suggestedActions: [],
        owner: 'product',
    });
    assert.deepEqual(productSucceeded({id: 'ok'}), {status: 'succeeded', value: {id: 'ok'}});
    assert.deepEqual(productRejected(fault), {status: 'rejected', fault});
});
