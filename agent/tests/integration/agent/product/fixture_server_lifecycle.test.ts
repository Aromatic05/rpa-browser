import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import test from 'node:test';
import {setTimeout as sleep} from 'node:timers/promises';

test('fixture server cannot keep a failed setup worker alive', async () => {
    const child = spawn(process.execPath, [
        '--import',
        'tsx',
        '--input-type=module',
        '--eval',
        "const {startFixtureServer}=await import('./tests/helpers/server.ts'); await startFixtureServer();",
    ], {
        cwd: process.cwd(),
        stdio: 'ignore',
    });

    const result = await Promise.race([
        new Promise<{code: number | null; signal: NodeJS.Signals | null}>((resolve, reject) => {
            child.once('error', reject);
            child.once('exit', (code, signal) => resolve({code, signal}));
        }),
        sleep(2000).then(() => null),
    ]);

    if (!result) {
        child.kill('SIGKILL');
        assert.fail('fixture server kept the child test worker alive');
    }
    assert.equal(result.signal, null);
    assert.equal(result.code, 0);
});
