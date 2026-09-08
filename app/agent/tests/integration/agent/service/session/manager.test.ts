import test from 'node:test';
import assert from 'node:assert/strict';
import {createSessionManager, SessionCancelledError, ActivityConflictError} from '@rpa/harness/session';
import type {AgentRunResult} from '@rpa/harness/execution';
import {deferred, flush, makeRequest, makeResult} from './helpers';

const pausedResult = (): AgentRunResult => makeResult({
    programs: [{source: 'output ok = input.ok', input: {}, status: 'paused'}],
});

test('run settles a completed session and returns the exact result', async () => {
    const result = makeResult();
    const manager = createSessionManager({runner: {run: async () => result}});

    const runResult = await manager.run(makeRequest());
    assert.deepEqual(runResult, result);

    const sessions = manager.list();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].state, 'completed');
    assert.equal(typeof sessions[0].sessionId, 'string');
    assert.deepEqual(sessions[0].result, result);
    assert.equal(sessions[0].error, null);
});

test('run maps a paused program to a retained paused session', async () => {
    const manager = createSessionManager({runner: {run: async () => pausedResult()}});
    await manager.run(makeRequest());

    const [session] = manager.list();
    assert.equal(session.state, 'paused');
    assert.equal(session.result?.programs?.[0].status, 'paused');
    assert.equal(session.error, null);
});

test('an invalid latest Program makes the session fail even if the model returns success text', async () => {
    const result = makeResult({
        text: 'task completed',
        programs: [{
            source: 'invalid source',
            input: {},
            status: 'invalid',
            error: {code: 'ERR_DSL_PARSE', message: 'parse failed'},
        }],
    });
    const manager = createSessionManager({runner: {run: async () => result}});
    await manager.run(makeRequest());

    const [session] = manager.list();
    assert.equal(session.state, 'failed');
    assert.equal(session.result?.programs?.[0].status, 'invalid');
});

test('a repaired completed Program determines the final session state after an earlier failed attempt', async () => {
    const result = makeResult({
        programs: [
            {source: 'first', input: {}, status: 'failed', error: {code: 'ERR_FIRST', message: 'first failed'}},
            {source: 'second', input: {}, status: 'completed'},
        ],
    });
    const manager = createSessionManager({runner: {run: async () => result}});
    await manager.run(makeRequest());

    const [session] = manager.list();
    assert.equal(session.state, 'completed');
});

test('a failed latest Program makes the final session state failed after an earlier completed attempt', async () => {
    const result = makeResult({
        programs: [
            {source: 'first', input: {}, status: 'completed'},
            {source: 'second', input: {}, status: 'failed', error: {code: 'ERR_SECOND', message: 'second failed'}},
        ],
    });
    const manager = createSessionManager({runner: {run: async () => result}});
    await manager.run(makeRequest());

    const [session] = manager.list();
    assert.equal(session.state, 'failed');
});

test('a governance stop fails the Task even when the latest Program completed', async () => {
    const result = makeResult({
        text: '',
        governance: {stopReason: 'max-recovery-attempts'},
        programs: [{source: 'output ok = true', input: {}, status: 'completed', text: '{"ok":true}'}],
    });
    const manager = createSessionManager({runner: {run: async () => result}});
    await manager.run(makeRequest());

    const [session] = manager.list();
    assert.equal(session.state, 'failed');
    assert.deepEqual(session.error, {
        code: 'ERR_AGENT_GOVERNANCE_STOP',
        message: 'agent stopped by governance: max-recovery-attempts',
    });
});

test('run rethrows runner errors and retains a failed session with the error code', async () => {
    const manager = createSessionManager({
        runner: {run: async () => {throw Object.assign(new Error('boom'), {code: 'ERR_BOOM'});}},
    });

    await assert.rejects(() => manager.run(makeRequest()), /boom/);

    const [session] = manager.list();
    assert.equal(session.state, 'failed');
    assert.deepEqual(session.error, {code: 'ERR_BOOM', message: 'boom'});
    assert.equal(session.result, null);
});

test('start returns a running snapshot before the runner settles', async () => {
    const pending = deferred<AgentRunResult>();
    const manager = createSessionManager({runner: {run: () => pending.promise}});

    const snapshot = manager.start(makeRequest());
    assert.equal(snapshot.state, 'running');
    assert.equal(manager.status(snapshot.sessionId)?.state, 'running');

    pending.resolve(makeResult());
    await flush();

    assert.equal(manager.status(snapshot.sessionId)?.state, 'completed');
});

test('Session activity preserves Pi thinking boundaries while coalescing streaming deltas', async () => {
    const manager = createSessionManager({
        runner: {
            run: async (_request, control) => {
                control?.onActivity?.({kind: 'assistant_thinking_started'});
                control?.onActivity?.({kind: 'assistant_thinking_delta', delta: 'Inspecting '});
                control?.onActivity?.({kind: 'assistant_thinking_delta', delta: 'page'});
                control?.onActivity?.({kind: 'assistant_thinking_end'});
                return makeResult();
            },
        },
    });
    const events: unknown[] = [];
    manager.subscribeActivity((_sessionId, event) => {events.push(event);});

    await manager.run(makeRequest());

    assert.deepEqual(events, [
        {kind: 'assistant_thinking_started'},
        {kind: 'assistant_thinking_output', text: 'Inspecting page'},
        {kind: 'assistant_thinking_end'},
    ]);
});

test('Session settlement closes buffered thinking before terminal state and leaves no delayed activity', async () => {
    const manager = createSessionManager({
        runner: {
            run: async (_request, control) => {
                control?.onActivity?.({kind: 'assistant_thinking_started'});
                control?.onActivity?.({kind: 'assistant_thinking_delta', delta: 'unfinished thought'});
                return makeResult();
            },
        },
    });
    const events: unknown[] = [];
    manager.subscribeActivity((_sessionId, event) => {events.push(event);});

    await manager.run(makeRequest());
    assert.deepEqual(events, [
        {kind: 'assistant_thinking_started'},
        {kind: 'assistant_thinking_output', text: 'unfinished thought'},
        {kind: 'assistant_thinking_end'},
    ]);

    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(events.length, 3, 'settlement must cancel the buffered thinking timer');
});

test('Session failure closes buffered thinking before publishing the failed terminal state', async () => {
    const manager = createSessionManager({
        runner: {
            run: async (_request, control) => {
                control?.onActivity?.({kind: 'assistant_thinking_started'});
                control?.onActivity?.({kind: 'assistant_thinking_delta', delta: 'failed thought'});
                throw Object.assign(new Error('runner failed'), {code: 'ERR_RUNNER_FAILED'});
            },
        },
    });
    const events: unknown[] = [];
    manager.subscribeActivity((_sessionId, event) => {events.push(event);});

    await assert.rejects(() => manager.run(makeRequest()), /runner failed/u);
    assert.deepEqual(events, [
        {kind: 'assistant_thinking_started'},
        {kind: 'assistant_thinking_output', text: 'failed thought'},
        {kind: 'assistant_thinking_end'},
    ]);
    assert.equal(manager.list()[0]?.state, 'failed');
});

test('Amend and Follow-up are queued through the retained Pi live control without a second runner', async () => {
    const pending = deferred<AgentRunResult>();
    const steered: string[] = [];
    const followed: string[] = [];
    let runCalls = 0;
    const manager = createSessionManager({
        runner: {
            run: (_request, control) => {
                runCalls += 1;
                control?.bindLiveControl?.({
                    steer: async (text) => {steered.push(text);},
                    followUp: async (text) => {followed.push(text);},
                    abort: async () => undefined,
                });
                return pending.promise;
            },
        },
    });

    const snapshot = manager.start(makeRequest());
    assert.equal(await manager.amend(snapshot.sessionId, '  use the other tab  '), true);
    assert.equal(await manager.followUp(snapshot.sessionId, '  then summarize  '), true);
    assert.deepEqual(steered, ['use the other tab']);
    assert.deepEqual(followed, ['then summarize']);
    assert.equal(runCalls, 1);

    pending.resolve(makeResult());
    await flush();
    assert.equal(await manager.amend(snapshot.sessionId, 'too late'), false);
    assert.equal(await manager.followUp(snapshot.sessionId, 'too late'), false);
});

test('user pause is cooperative, resumable, and keeps the same task reservation', async () => {
    const entered = deferred<void>();
    let runCalls = 0;
    let resumeCalls = 0;
    const manager = createSessionManager({
        runner: {
            run: async (_request, control) => {
                runCalls += 1;
                entered.resolve();
                while (control?.pauseRequested?.() !== true) {
                    await new Promise((resolve) => setTimeout(resolve, 1));
                }
                return makeResult({
                    pausedByUser: true,
                    continuation: {
                        resume: async () => {
                            resumeCalls += 1;
                            return makeResult({text: 'resumed'});
                        },
                    },
                });
            },
        },
    });

    const snapshot = manager.start(makeRequest());
    await entered.promise;
    assert.equal(manager.pause(snapshot.sessionId)?.state, 'running', 'pause request is cooperative until a safe boundary');

    for (let index = 0; index < 20 && manager.status(snapshot.sessionId)?.state !== 'paused'; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const paused = manager.status(snapshot.sessionId);
    assert.equal(paused?.state, 'paused');
    assert.equal(paused?.resumable, true);
    assert.equal(paused?.result?.pausedByUser, true);
    assert.equal(manager.activityReservation().owner, 'task', 'paused task keeps its workspace reservation');

    const resumed = await manager.resume(snapshot.sessionId);
    assert.equal(resumed?.state, 'running', 'resume returns immediately while retained execution continues');
    assert.equal(runCalls, 1, 'resume never creates a second runner invocation');
    for (let index = 0; index < 20 && manager.status(snapshot.sessionId)?.state !== 'completed'; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    assert.equal(manager.status(snapshot.sessionId)?.state, 'completed');
    assert.equal(resumeCalls, 1, 'resume uses the retained continuation');
    assert.equal(manager.activityReservation().owner, 'none', 'completion releases the reservation');
});

test('cancel aborts a running session and marks it cancelled', async () => {
    const pending = deferred<AgentRunResult>();
    const manager = createSessionManager({runner: {run: () => pending.promise}});

    const snapshot = manager.start(makeRequest());
    const cancelled = manager.cancel(snapshot.sessionId);

    assert.equal(cancelled?.state, 'cancelled');
    assert.deepEqual(cancelled?.error, {code: 'ERR_SESSION_CANCELLED', message: `session ${snapshot.sessionId} was cancelled`});
    await flush();
    assert.equal(manager.status(snapshot.sessionId)?.state, 'cancelled');
});

test('cancel is idempotent after a terminal state and unknown ids return null', async () => {
    const manager = createSessionManager({runner: {run: async () => makeResult()}});
    await manager.run(makeRequest());

    const [session] = manager.list();
    assert.equal(manager.cancel(session.sessionId)?.state, 'completed');
    assert.equal(manager.cancel('missing'), null);
});

test('run rethrows a SessionCancelledError when the session is aborted externally', async () => {
    const pending = deferred<AgentRunResult>();
    const manager = createSessionManager({runner: {run: () => pending.promise}});

    const runPromise = manager.run(makeRequest());
    const sessions = manager.list();
    assert.equal(sessions.length, 1);

    manager.cancel(sessions[0].sessionId);
    await assert.rejects(() => runPromise, SessionCancelledError);
    await flush();

    assert.equal(manager.status(sessions[0].sessionId)?.state, 'cancelled');
});

test('one active task holds the workspace reservation and rejects a second start', async () => {
    const first = deferred<AgentRunResult>();
    const second = deferred<AgentRunResult>();
    const manager = createSessionManager({
        runner: {
            run: (request) => request.prompt === 'first' ? first.promise : second.promise,
        },
    });

    const a = manager.start(makeRequest({prompt: 'first'}));
    assert.notEqual(a.sessionId, '');
    assert.equal(manager.activityReservation().owner, 'task');
    assert.throws(
        () => manager.start(makeRequest({prompt: 'second'})),
        ActivityConflictError,
        'a second task must be rejected while the first holds the reservation',
    );

    first.resolve(makeResult({text: 'a'}));
    await flush();
    assert.equal(manager.status(a.sessionId)?.state, 'completed');
    assert.equal(manager.activityReservation().owner, 'none', 'terminal settle releases the reservation');

    const b = manager.start(makeRequest({prompt: 'second'}));
    assert.equal(manager.activityReservation().owner, 'task');
    second.resolve(makeResult({text: 'b'}));
    await flush();
    assert.equal(manager.status(b.sessionId)?.state, 'completed');
    assert.equal(manager.activityReservation().owner, 'none');
    assert.equal(manager.list().length, 2);
});

test('runTracked exposes the stable session id alongside the result', async () => {
    const manager = createSessionManager({runner: {run: async () => makeResult()}});
    const tracked = await manager.runTracked(makeRequest());

    assert.equal(typeof tracked.sessionId, 'string');
    assert.deepEqual(tracked.result, makeResult());
    assert.equal(manager.list()[0].sessionId, tracked.sessionId);
});
