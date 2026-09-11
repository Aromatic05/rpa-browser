import test from 'node:test';
import assert from 'node:assert/strict';
import {handleWorkspaceControlAction, type WorkspaceRegistry} from '@rpa/control/workspace';
import {defaultRunnerConfig} from '@rpa/shared/config';
import {initLogger} from '@rpa/shared/logging';

test('forwarded extension debug logs remain debug instead of becoming info or warning', async () => {
    initLogger({
        ...defaultRunnerConfig,
        observability: {
            ...defaultRunnerConfig.observability,
            consoleLogLevel: 'debug',
            extConsoleEnabled: true,
            extFileEnabled: false,
        },
    });
    const observed: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {observed.push(args);};
    try {
        await handleWorkspaceControlAction({
            action: {
                v: 1,
                id: 'log-debug-1',
                type: 'log.ext',
                payload: {
                    entries: [{
                        scope: 'sw',
                        level: 'debug',
                        ts: 1,
                        args: ['[RPA:ws.tap]', {stage: 'client.outbound'}],
                    }],
                },
                at: 1,
            },
            registry: {} as WorkspaceRegistry,
        });
    } finally {
        console.warn = originalWarn;
    }

    assert.equal(observed.length, 1);
    assert.equal(observed[0]?.[0], '[ext][debug]');
    assert.equal(observed[0]?.[1], '[ext:sw]');
    assert.equal(observed[0]?.[2], '[RPA:ws.tap]');
});
