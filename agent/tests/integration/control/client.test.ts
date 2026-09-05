import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createControlServer, sendControlEval } from '../../../src/interface/control';
import {runControlEval} from '../../../src/automation/runtime/control/eval';

const createTestEndpoint = (): string =>
    process.platform === 'win32'
        ? `\\\\.\\pipe\\rpa-browser-agent-test-${process.pid}-${Date.now()}`
        : path.join(os.tmpdir(), `rpa-browser-agent-test-${process.pid}-${Date.now()}.sock`);

test('sendControlEval can call eval over control server', async () => {
    const prev = process.env.RPA_CONTROL_EVAL;
    process.env.RPA_CONTROL_EVAL = '1';
    const server = createControlServer({
        endpoint: createTestEndpoint(),
        evaluate: async (request) => await runControlEval(request, {
            deps: {} as any,
            workspaceRegistry: { getWorkspace: () => null } as any,
            config: {} as any,
            dispatch: async (action) => action,
            resolveWorkspace: () => null,
        }),
    });

    await server.start();
    try {
        const response = await sendControlEval(
            {
                source: 'return 40 + 2',
            },
            { endpoint: server.endpoint },
        );

        assert.equal(response.ok, true);
        if (!response.ok) {
            assert.fail('expected ok response');
        }
        assert.equal(response.result, 42);
    } finally {
        await server.close();
        if (typeof prev === 'string') {
            process.env.RPA_CONTROL_EVAL = prev;
        } else {
            delete process.env.RPA_CONTROL_EVAL;
        }
    }
});

test('control server survives a client disconnect before a delayed response write', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {release = resolve;});
    let first = true;
    const server = createControlServer({
        endpoint: createTestEndpoint(),
        evaluate: async (request) => {
            if (first) {
                first = false;
                await pending;
            }
            return {id: request.id, ok: true, logs: [], result: 42};
        },
    });

    await server.start();
    try {
        await new Promise<void>((resolve, reject) => {
            const socket = net.createConnection(server.endpoint, () => {
                socket.write(`${JSON.stringify({id: 'abandoned', source: 'return 1'})}\n`, () => {
                    socket.destroy();
                    resolve();
                });
            });
            socket.once('error', reject);
        });
        release();
        await new Promise((resolve) => setTimeout(resolve, 30));

        const response = await sendControlEval(
            {source: 'return 42'},
            {endpoint: server.endpoint},
        );
        assert.equal(response.ok, true);
        assert.equal(response.result, 42);
    } finally {
        release();
        await server.close();
    }
});
