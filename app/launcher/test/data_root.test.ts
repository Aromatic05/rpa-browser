import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import {resolveDevDataRoot, resolveProductDataRoot} from '../src/data_root';

test('resolveProductDataRoot matches OS standard user directories and respects RPA_DATA_ROOT', () => {
    assert.equal(
        resolveProductDataRoot({
            platform: 'win32',
            env: {LOCALAPPDATA: 'C:\\Users\\Bob\\AppData\\Local'},
            homedir: 'C:\\Users\\Bob',
        }),
        'C:\\Users\\Bob\\AppData\\Local\\RPABrowser',
    );
    assert.equal(
        resolveProductDataRoot({
            platform: 'darwin',
            env: {},
            homedir: '/Users/bob',
        }),
        '/Users/bob/Library/Application Support/RPABrowser',
    );
    assert.equal(
        resolveProductDataRoot({
            platform: 'linux',
            env: {},
            homedir: '/home/bob',
        }),
        '/home/bob/.local/share/rpa-browser',
    );
    assert.equal(
        resolveProductDataRoot({
            platform: 'linux',
            env: {RPA_DATA_ROOT: '/tmp/custom-rpa-data'},
            homedir: '/home/bob',
        }),
        path.resolve('/tmp/custom-rpa-data'),
    );
});

test('resolveDevDataRoot isolates development data inside the repo unless RPA_DATA_ROOT is set', () => {
    assert.equal(
        resolveDevDataRoot('/repo', {}),
        path.join('/repo', '.rpa-data', 'dev'),
    );
    assert.equal(
        resolveDevDataRoot('/repo', {RPA_DATA_ROOT: '/tmp/override-dev'}),
        path.resolve('/tmp/override-dev'),
    );
});
