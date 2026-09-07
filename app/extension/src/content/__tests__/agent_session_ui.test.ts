import test from 'node:test';
import assert from 'node:assert/strict';
import {
    AGENT_APPROVAL_ACTOR,
    buildAgentSessionView,
    normalizeAgentInteraction,
    normalizeAgentSession,
    normalizeAgentSessionReport,
    sanitizeForDisplay,
    type AgentSessionHandlers,
} from '../panels/agent_session/model.js';

const handlers = (patch: Partial<AgentSessionHandlers> = {}): AgentSessionHandlers => ({
    start: () => undefined,
    list: () => undefined,
    status: () => undefined,
    cancel: () => undefined,
    clear: () => undefined,
    ...patch,
});

const inputs = () => ({prompt: '', provider: '', model: '', executionMode: ''});

const session = (sessionId: string, state: string, createdAt = 1): Record<string, unknown> => ({
    sessionId,
    state,
    createdAt,
    startedAt: 1,
    endedAt: state === 'running' ? null : 2,
    request: {prompt: `prompt-${sessionId}`, provider: 'anthropic', model: 'claude-sonnet', executionMode: 'program'},
    result: state === 'running' ? null : {
        text: `final-text-${sessionId}`,
        executionMode: 'program',
        programs: [{source: 'main', status: state === 'paused' ? 'paused' : 'completed'}],
    },
    error: state === 'failed' ? {code: 'ERR_RUN_FAILED', message: `boom-${sessionId}`} : null,
    reportAvailable: state === 'completed',
    resumable: state === 'paused',
});

const interaction = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'it-1',
    kind: 'irreversible-effect-approval',
    status: 'pending',
    createdAt: 1000,
    deadlineAt: 901000,
    revision: 3,
    prompt: 'Approve irreversible effect',
    evidence: {
        summary: 'Send order to downstream API',
        riskLevel: 'high',
        toolName: 'http.send',
        tags: ['world-changing', 7],
        args: {apiKey: 'CANARY-EVIDENCE-ARGS'},
    },
    rawArgs: {apiKey: 'CANARY-TOP-LEVEL-RAW'},
    decision: null,
    ...overrides,
});

test('model normalizes sessions, reports, and recursively masks display secrets', () => {
    const sanitized = sanitizeForDisplay({
        provider: 'anthropic',
        payload: {apiKey: 'sk-abc', nested: {API_KEY: 'x', authorization: 'Bearer y', safe: 1}, list: [{secret: 's'}]},
    }) as Record<string, unknown>;
    assert.equal((sanitized.payload as Record<string, unknown>).apiKey, '***');
    assert.equal(((sanitized.payload as Record<string, unknown>).nested as Record<string, unknown>).authorization, '***');
    assert.equal(((sanitized.payload as Record<string, unknown>).nested as Record<string, unknown>).safe, 1);
    assert.equal((((sanitized.payload as Record<string, unknown>).list as Array<Record<string, unknown>>)[0]).secret, '***');

    const normalized = normalizeAgentSession(session('session-1', 'completed'));
    assert.ok(normalized);
    assert.equal(normalized.state, 'completed');
    assert.equal(normalized.reportAvailable, true);
    assert.equal(normalized.result?.programs?.[0]?.source, 'main');
    assert.equal(normalizeAgentSession({sessionId: 'invalid', state: 'unknown'}), null);

    const report = normalizeAgentSessionReport({
        run: {provider: 'anthropic', model: 'claude-sonnet', executionMode: 'program'},
        terminal: {status: 'completed', output: 'orders summarized'},
        toolMetrics: {turns: 4, toolCalls: 5, effectCalls: 2, failedToolCalls: 0, repair: {rewindCalls: 0, rollbackCalls: 0, patchCalls: 0, recomputeCalls: 0, refreshCalls: 1}},
        effects: {availability: 'program-journal', worldEffectCalls: 2, failedWorldChangingEffects: [], compensationEffects: []},
        programs: [{index: 0, status: 'completed', source: 'main', effectsExposed: true, effectCount: 2}],
        savedArtifacts: [{kind: 'program', name: 'orders.program.json', artifactRevision: 'rev-1'}],
        toolCalls: [{toolName: 'browser.click', args: {apiKey: 'sk-super-secret'}}],
    });
    assert.ok(report);
    assert.equal(report.toolCallCount, 1);
    assert.equal(report.effects?.failedWorldChangingEffects, 0);
    assert.equal(report.programs[0]?.effectCount, 2);
    assert.equal(normalizeAgentSessionReport({terminal: {status: 'unknown'}}), null);
});

test('model whitelists interaction evidence and decision fields', () => {
    const normalized = normalizeAgentInteraction(interaction());
    assert.ok(normalized);
    assert.equal(normalized.id, 'it-1');
    assert.equal(normalized.evidence?.summary, 'Send order to downstream API');
    assert.equal(normalized.evidence?.riskLevel, 'high');
    assert.deepEqual(normalized.evidence?.tags, ['world-changing']);
    assert.equal('args' in (normalized.evidence ?? {}), false);
    assert.equal(JSON.stringify(normalized).includes('CANARY'), false);

    const denied = normalizeAgentInteraction(interaction({
        status: 'denied',
        revision: 4,
        decision: {kind: 'deny', deniedBy: AGENT_APPROVAL_ACTOR, deniedAt: 5, reason: 'not safe'},
    }));
    assert.ok(denied);
    assert.equal(denied.decision?.kind, 'deny');
    assert.equal(denied.decision?.actor, AGENT_APPROVAL_ACTOR);
    assert.equal(denied.decision?.reason, 'not safe');
    assert.equal(normalizeAgentInteraction({id: 'x', status: 'mystery', revision: 0}), null);
    assert.equal(normalizeAgentInteraction({id: 'x', status: 'pending', revision: -1}), null);
});

test('model builds a complete report view without raw tool calls', () => {
    const normalized = normalizeAgentSession(session('session-report', 'completed'));
    assert.ok(normalized);
    const report = normalizeAgentSessionReport({
        run: {provider: 'anthropic', model: 'claude-sonnet', executionMode: 'program'},
        terminal: {status: 'completed', output: 'orders summarized'},
        toolMetrics: {turns: 4, toolCalls: 5, effectCalls: 2, failedToolCalls: 0, repair: {rewindCalls: 0, rollbackCalls: 0, patchCalls: 0, recomputeCalls: 0, refreshCalls: 1}},
        effects: {availability: 'program-journal', worldEffectCalls: 2, failedWorldChangingEffects: [], compensationEffects: []},
        programs: [{index: 0, status: 'completed', source: 'main', effectsExposed: true, effectCount: 2}],
        savedArtifacts: [{kind: 'program', name: 'orders.program.json', artifactRevision: 'rev-1'}],
        toolCalls: [{toolCallId: 'tc-1', toolName: 'browser.click', args: {apiKey: 'sk-super-secret'}}],
    });
    assert.ok(report);
    const view = buildAgentSessionView({
        sessions: [normalized],
        inputs: inputs(),
        handlers: handlers({report: () => undefined}),
        report: {sessionId: 'session-report', status: 'loaded', report},
    });
    assert.equal(view.report?.title, 'Report — session-report');
    assert.equal(view.report?.missing, false);
    assert.equal(view.report?.lines.some((line) => line.includes('terminal: completed')), true);
    assert.equal(view.report?.lines.some((line) => line.includes('governance: unavailable')), true);
    assert.equal(view.report?.lines.some((line) => line.includes('tool calls recorded: 1 (arguments not shown)')), true);
    assert.equal(view.report?.lines.some((line) => line.includes('browser.click')), false);
    assert.equal(view.report?.lines.some((line) => line.includes('sk-super-secret')), false);
    assert.equal(buildAgentSessionView({sessions: [normalized], inputs: inputs(), handlers: handlers(), report: {sessionId: 'session-report', status: 'missing'}}).report?.missing, true);
});

test('model builds paused approval, status, report, and cancellation view state', () => {
    const paused = normalizeAgentSession(session('session-paused', 'paused', 3));
    const running = normalizeAgentSession(session('session-running', 'running', 2));
    const failed = normalizeAgentSession(session('session-failed', 'failed', 1));
    assert.ok(paused && running && failed);

    const unselected = buildAgentSessionView({
        sessions: [paused],
        inputs: inputs(),
        handlers: handlers({select: () => undefined}),
    });
    assert.equal(unselected.sessions[0]?.pausedMessage, 'Paused — select to review approval(s).');
    assert.equal(unselected.sessions[0]?.approval, null);

    const selected = buildAgentSessionView({
        sessions: [paused],
        inputs: inputs(),
        handlers: handlers({approve: () => undefined, deny: () => undefined}),
        selectedSessionId: 'session-paused',
        interactionsSessionId: 'session-paused',
        interactions: [normalizeAgentInteraction(interaction())!],
        denyReasons: {},
    });
    const selectedSession = selected.sessions[0];
    assert.ok(selectedSession?.approval);
    assert.equal(selectedSession.approval.interactions[0]?.status, 'pending');
    assert.equal(selectedSession.approval.interactions[0]?.denyDisabled, true);
    assert.match(selectedSession.approval.interactions[0]?.lines.join(' ') ?? '', /revision: 3/);
    selected.denyReasons['it-1'] = 'not safe';
    assert.equal(selectedSession.approval.interactions[0]?.denyDisabled, false);

    const loading = buildAgentSessionView({
        sessions: [running],
        inputs: inputs(),
        handlers: handlers(),
        status: {kind: 'loading', loading: 'start'},
    });
    assert.equal(loading.startLabel, 'Starting…');
    assert.equal(loading.startPending, true);
    assert.equal(loading.sessions[0]?.state, 'running');

    const errored = buildAgentSessionView({
        sessions: [failed],
        inputs: inputs(),
        handlers: handlers(),
        status: {kind: 'error', message: 'connection lost'},
    });
    assert.equal(errored.status.kind, 'error');
    assert.equal(errored.sessions[0]?.errorText, 'ERR_RUN_FAILED: boom-session-failed');

    const reportable = normalizeAgentSession(session('session-reportable', 'completed', 4));
    assert.ok(reportable);
    const reportGated = buildAgentSessionView({
        sessions: [reportable, failed],
        inputs: inputs(),
        handlers: handlers({report: () => undefined}),
    });
    assert.equal(reportGated.sessions[0]?.showReport, true);
    assert.equal(reportGated.sessions[1]?.showReport, false);
    assert.equal(reportGated.sessions[0]?.selected, false);
});
