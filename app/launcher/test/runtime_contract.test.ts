import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

type RootPackage = Readonly<{
    scripts: Record<string, string>;
}>;

const rootPackage = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8')) as RootPackage;
const runtimeSource = await readFile(new URL('../src/dev.ts', import.meta.url), 'utf8').catch(() => '');

test('dev and dev:cdp share the launcher development supervisor', () => {
    assert.equal(rootPackage.scripts.dev, 'exec node --import ./app/launcher/node_modules/tsx/dist/loader.mjs app/launcher/src/dev.ts --mode=extension');
    assert.equal(rootPackage.scripts['dev:cdp'], 'exec node --import ./app/launcher/node_modules/tsx/dist/loader.mjs app/launcher/src/dev.ts --mode=cdp');
    assert.equal(rootPackage.scripts.dev.includes('pnpm --filter ./app/launcher'), false, 'terminal signals must reach the launcher directly');
    assert.equal(rootPackage.scripts['dev:cdp'].includes('pnpm --filter ./app/launcher'), false, 'terminal signals must reach the launcher directly');
    assert.equal(rootPackage.scripts.dev.includes('/tsx/dist/cli.mjs'), false, 'tsx CLI must not sit between the terminal and launcher process');
    assert.equal(rootPackage.scripts['dev:cdp'].includes('/tsx/dist/cli.mjs'), false, 'tsx CLI must not sit between the terminal and launcher process');
    assert.match(runtimeSource, /dev-runtime\.lock/);
    assert.match(runtimeSource, /runnerWatchArgs/);
    assert.equal(runtimeSource.includes("['--filter', './app/agent', 'test:runner:bundle:watch']"), false, 'runner watcher must not be wrapped by pnpm');
    assert.match(runtimeSource, /spawnManagedProcess\(process\.execPath, \['--import', agentTsxLoader, 'src\/entrypoints\/agent\.ts'\]/u);
    assert.equal(runtimeSource.includes("spawnManagedProcess(pnpmCommand, ['--filter', './app/agent', agentScript]"), false, 'agent must not be wrapped by pnpm during supervised restart/shutdown');
});

test('development runtime watches only tracked extension inputs', () => {
    assert.equal(runtimeSource.includes('app/extension/vite.config.ts'), false);
    assert.match(runtimeSource, /existsSync/);
});

test('operator shutdown is a clean supervisor-owned stop', () => {
    assert.equal(runtimeSource.includes('detached: false'), false, 'long-lived children must not share the terminal process group');
    assert.match(runtimeSource, /shutdown\('SIGTERM', 0\)/u);
    assert.match(runtimeSource, /\[rpa-dev\] stopped/u);
    assert.equal(runtimeSource.includes("beginSignalShutdown('SIGINT', 130)"), false);
    assert.equal(runtimeSource.includes("beginSignalShutdown('SIGTERM', 143)"), false);
    assert.match(runtimeSource, /process\.on\('SIGINT'/u, 'duplicate SIGINT forwarding must remain handled during async shutdown');
    assert.match(runtimeSource, /process\.on\('SIGTERM'/u, 'duplicate SIGTERM forwarding must remain handled during async shutdown');
});

test('product start is owned by the launcher application', () => {
    assert.equal(rootPackage.scripts.start, 'exec pnpm --filter ./app/launcher start');
});
