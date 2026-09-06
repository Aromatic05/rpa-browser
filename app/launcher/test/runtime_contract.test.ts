import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

type RootPackage = Readonly<{
    scripts: Record<string, string>;
}>;

const rootPackage = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8')) as RootPackage;
const runtimeSource = await readFile(new URL('../src/dev.ts', import.meta.url), 'utf8').catch(() => '');

test('dev and dev:cdp share the launcher development supervisor', () => {
    assert.equal(rootPackage.scripts.dev, 'exec pnpm --filter ./app/launcher dev');
    assert.equal(rootPackage.scripts['dev:cdp'], 'exec pnpm --filter ./app/launcher dev:cdp');
    assert.match(runtimeSource, /dev-runtime\.lock/);
    assert.match(runtimeSource, /test:runner:bundle:watch/);
});

test('development runtime watches only tracked extension inputs', () => {
    assert.equal(runtimeSource.includes('app/extension/vite.config.ts'), false);
    assert.match(runtimeSource, /existsSync/);
});

test('product start is owned by the launcher application', () => {
    assert.equal(rootPackage.scripts.start, 'exec pnpm --filter ./app/launcher start');
});
