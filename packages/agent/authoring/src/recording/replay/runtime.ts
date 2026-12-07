/**
 * replay：执行录制产出的 Step 序列。
 *
 * 设计说明：
 * - 回放不再直接调用旧 execute/action，而是走统一 Step 模型
 * - 当前录制已统一为 Step 序列
 */

import type { RunStepsResult } from '@rpa/script/steps';
import type { StepUnion } from '@rpa/script/steps';
import type { StepResolve } from '@rpa/script/steps';
import type {RunStepsDeps} from '@rpa/runner/runtime';
import {runStepList} from '@rpa/runner/runtime';
import type {RecordingEnhancementMap} from '../types';
import type {ExecutorPageRegistryPort, ExecutorWorkspaceContext} from '@rpa/executor/context';
import type {ExecutionBindings} from '@rpa/executor/execution';
import { isValidStepResolve } from '@rpa/script/steps';
import { getLogger } from '@rpa/shared/logging';
import {asRuntimeTabId, type RuntimeTabId} from '@rpa/shared/tab';
import type {RecordedTabRef} from '@rpa/workflow/artifact';
import crypto from 'node:crypto';

export type ReplayOptions = {
    clickDelayMs: number;
    stepIntervalMs: number;
    scroll: { minDelta: number; maxDelta: number; minSteps: number; maxSteps: number };
};

const REPLAY_ERROR_CODES = {
    TAB_NOT_BOUND: 'ERR_REPLAY_TAB_NOT_BOUND',
    TAB_EFFECT_CONFLICT: 'ERR_REPLAY_TAB_EFFECT_CONFLICT',
    TAB_EFFECT_MISMATCH: 'ERR_REPLAY_TAB_EFFECT_MISMATCH',
    TAB_INIT_FAILED: 'ERR_REPLAY_TAB_INIT_FAILED',
    TAB_CREATE_RESULT_INVALID: 'ERR_REPLAY_TAB_CREATE_RESULT_INVALID',
    TAB_TOPOLOGY_INVALID: 'ERR_REPLAY_TAB_TOPOLOGY_INVALID',
} as const;

export type ReplayTopology = Readonly<{
    entryTabRef: RecordedTabRef;
    initialTabs: ReadonlyArray<Readonly<{
        tabRef: RecordedTabRef;
        url: string;
        title: string;
        active: boolean;
    }>>;
    tabs: ReadonlyArray<Readonly<{tabRef: RecordedTabRef; url?: string}>>;
    stepTabRefs: Readonly<Record<string, RecordedTabRef>>;
}>;

type ReplayRequest = {
    workspaceName: string;
    initialTabName: string;
    steps: StepUnion[];
    enrichments?: RecordingEnhancementMap;
    stepResolves?: Record<string, StepResolve>;
    recordingTopology?: ReplayTopology;
    stopOnError: boolean;
    workspace: ExecutorWorkspaceContext;
    runtime: ExecutionBindings;
    pageRegistry: ExecutorPageRegistryPort;
    isCanceled?: () => boolean;
    onEvent?: (event: ReplayEvent) => void | Promise<void>;
    deps: RunStepsDeps;
    replayOptions?: ReplayOptions;
};

type ReplayResult = RunStepsResult & { error?: { code: string; message: string; details?: unknown } };
type ReplayError = NonNullable<ReplayResult['error']>;

export type ReplayEvent =
    | {
          type: 'step.started';
          index: number;
          total: number;
          stepId: string;
          stepName: string;
      }
    | {
          type: 'step.finished';
          index: number;
          total: number;
          stepId: string;
          stepName: string;
          ok: boolean;
          stepDurationMs: number;
          stepIntervalMs: number;
          sleepMs: number;
          data?: unknown;
          error?: { code: string; message: string; details?: unknown };
      }
    | {
          type: 'progress';
          completed: number;
          total: number;
      };

const asRecord = (value: unknown): Record<string, unknown> =>
    (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;

const TAB_LIFECYCLE_STEPS = new Set(['browser.create_tab', 'browser.switch_tab', 'browser.close_tab']);

const isTabLifecycleStep = (stepName: string): boolean => TAB_LIFECYCLE_STEPS.has(stepName);

const readStepStringArg = (step: StepUnion, key: string): string | undefined => {
    const args = asRecord(step.args);
    return typeof args[key] === 'string' ? args[key] : undefined;
};

type ReplayTabBinding = {
    recordedTabRef: RecordedTabRef;
    runtimeTabId?: RuntimeTabId;
    runtimeUrl?: string;
    status: 'reused' | 'created';
    closed?: boolean;
};

type ReplayTabBindings = Map<RecordedTabRef, ReplayTabBinding>;

type TabEffectSlot<T> =
    | { state: 'empty' }
    | { state: 'ready'; value: T }
    | { state: 'conflict'; reason: string };

type TabCreatedEffect = {
    runtimeTabId: RuntimeTabId;
    url: string;
    title: string;
    createdAt: number;
};

type TabEffectRegister = {
    pendingCreatedTab: TabEffectSlot<TabCreatedEffect>;
    pendingClosedTab: TabEffectSlot<{ runtimeTabId: RuntimeTabId }>;
};

const createTabEffectRegister = (): TabEffectRegister => ({
    pendingCreatedTab: { state: 'empty' },
    pendingClosedTab: { state: 'empty' },
});

const recordCreatedTabEffect = (register: TabEffectRegister, runtimeTabName: string, facts?: Partial<Omit<TabCreatedEffect, 'runtimeTabId'>>): void => {
    const runtimeTabId = asRuntimeTabId(runtimeTabName);
    if (register.pendingCreatedTab.state === 'conflict') {return;}
    if (register.pendingCreatedTab.state === 'ready') {
        register.pendingCreatedTab = {
            state: 'conflict',
            reason: `duplicate created tab effect: ${register.pendingCreatedTab.value.runtimeTabId}, ${runtimeTabId}`,
        };
        return;
    }
    register.pendingCreatedTab = {
        state: 'ready',
        value: {
            runtimeTabId,
            url: facts?.url || '',
            title: facts?.title || '',
            createdAt: facts?.createdAt || Date.now(),
        },
    };
};

const recordClosedTabEffect = (register: TabEffectRegister, runtimeTabName: string): void => {
    const runtimeTabId = asRuntimeTabId(runtimeTabName);
    if (register.pendingClosedTab.state === 'conflict') {return;}
    if (register.pendingClosedTab.state === 'ready') {
        register.pendingClosedTab = {
            state: 'conflict',
            reason: `duplicate closed tab effect: ${register.pendingClosedTab.value.runtimeTabId}, ${runtimeTabId}`,
        };
        return;
    }
    register.pendingClosedTab = { state: 'ready', value: { runtimeTabId } };
};

const clearPendingCreatedTabEffect = (register: TabEffectRegister): void => {
    register.pendingCreatedTab = { state: 'empty' };
};

const clearPendingClosedTabEffect = (register: TabEffectRegister): void => {
    register.pendingClosedTab = { state: 'empty' };
};

const snapshotRuntimeTabNames = (workspace: ExecutorWorkspaceContext): Set<string> =>
    new Set(workspace.tabs.listTabs().map((tab) => tab.runtimeTabId));

const waitForNewTabEffect = async (
    workspace: ExecutorWorkspaceContext,
    before: Set<string>,
    timeoutMs: number,
): Promise<Set<string>> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const current = snapshotRuntimeTabNames(workspace);
        if ([...current].some((name) => !before.has(name))) {
            return current;
        }
    }
    return snapshotRuntimeTabNames(workspace);
};

const collectTabEffectsFromDiff = (
    register: TabEffectRegister,
    before: Set<string>,
    after: Set<string>,
    currentStepName: string,
    workspace?: ExecutorWorkspaceContext,
): void => {
    for (const tabName of after) {
        if (!before.has(tabName) && currentStepName !== 'browser.create_tab') {
            const tab = workspace?.tabs.getTab(tabName);
            recordCreatedTabEffect(register, tabName, {
                url: typeof tab?.url === 'string' ? tab.url : '',
                title: typeof tab?.title === 'string' ? tab.title : '',
                createdAt: Date.now(),
            });
        }
    }
    for (const tabName of before) {
        if (!after.has(tabName) && currentStepName !== 'browser.close_tab') {
            recordClosedTabEffect(register, tabName);
        }
    }
};

export const createTabEffectRegisterForTest = createTabEffectRegister;
export const recordCreatedTabEffectForTest = recordCreatedTabEffect;
export const recordClosedTabEffectForTest = recordClosedTabEffect;
export const collectTabEffectsFromDiffForTest = collectTabEffectsFromDiff;

const withResolveFromEnhancement = (step: StepUnion, enhancement?: RecordingEnhancementMap[string]): StepUnion => {
    if (!enhancement) {return step;}
    const nextResolve = {
        hint: enhancement.resolveHint,
        policy: enhancement.resolvePolicy,
    };
    if (!isValidStepResolve(nextResolve)) {return step;}
    return {
        ...step,
        resolve: nextResolve,
    };
};

const tabNotBoundError = (): ReplayError => ({
    code: REPLAY_ERROR_CODES.TAB_NOT_BOUND,
    message: 'replay target tab not bound',
});

const resolveRuntimeTabId = (
    recordedTabRef: RecordedTabRef | undefined,
    tabBindings: ReplayTabBindings,
): {ok: true; runtimeTabId: RuntimeTabId} | {ok: false; error: ReplayError} => {
    if (!recordedTabRef) {return {ok: false, error: tabNotBoundError()};}
    const binding = tabBindings.get(recordedTabRef);
    if (!binding?.runtimeTabId || binding.closed) {return {ok: false, error: tabNotBoundError()};}
    return {ok: true, runtimeTabId: binding.runtimeTabId};
};

const remapLifecycleStepTabName = (
    step: StepUnion,
    recordedTabRef: RecordedTabRef | undefined,
    tabBindings: ReplayTabBindings,
): {ok: true; step: StepUnion} | {ok: false; error: ReplayError} => {
    const resolved = resolveRuntimeTabId(recordedTabRef, tabBindings);
    if (!resolved.ok) {return resolved;}
    return {
        ok: true,
        step: {
            ...step,
            args: {...asRecord(step.args), tabName: resolved.runtimeTabId},
        } as StepUnion,
    };
};

const recordedTabRefForStep = (step: StepUnion, topology: ReplayTopology | undefined): RecordedTabRef | undefined => {
    const recordedTabRef = topology?.stepTabRefs[step.id];
    if (!recordedTabRef) {return undefined;}
    if (isTabLifecycleStep(step.name)) {
        const explicit = readStepStringArg(step, 'tabName');
        if (explicit && explicit !== recordedTabRef) {return undefined;}
    }
    return recordedTabRef;
};

const isTargetClosedFailure = (response: RunStepsResult): boolean => {
    let sawClosedTarget = false;
    for (const result of response.results) {
        if (result.ok) {continue;}
        const error = asRecord(result.error);
        const message = typeof error.message === 'string' ? error.message : '';
        if (!/target page, context or browser has been closed/i.test(message)) {return false;}
        sawClosedTarget = true;
    }
    return sawClosedTarget;
};

const acceptExpectedSelfClose = (
    response: RunStepsResult,
    input: Readonly<{
        currentRecordedTabRef: RecordedTabRef;
        currentRuntimeTabId?: RuntimeTabId;
        closedEffect: TabEffectSlot<{runtimeTabId: RuntimeTabId}>;
        followingSteps: readonly StepUnion[];
        topology: ReplayTopology;
    }>,
): RunStepsResult => {
    if (response.ok || input.closedEffect.state !== 'ready' || !input.currentRuntimeTabId) {return response;}
    if (input.closedEffect.value.runtimeTabId !== input.currentRuntimeTabId) {return response;}
    let matchingCloseAhead = false;
    for (const step of input.followingSteps) {
        if (!isTabLifecycleStep(step.name)) {break;}
        const ref = recordedTabRefForStep(step, input.topology);
        if (!ref) {break;}
        if (step.name === 'browser.close_tab' && ref === input.currentRecordedTabRef) {
            matchingCloseAhead = true;
            break;
        }
    }
    if (!matchingCloseAhead) {return response;}
    if (!isTargetClosedFailure(response)) {return response;}
    return {
        ok: true,
        results: response.results.map((result) => result.ok ? result : {...result, ok: true, error: undefined}),
    };
};

/**
 * replayRecording：执行已录制的 Step 列表。
 */
export const replayRecording = async (req: ReplayRequest): Promise<ReplayResult> => {
    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const stepLogger = getLogger('step');
    const stepIntervalMs =
        typeof req.replayOptions?.stepIntervalMs === 'number' && req.replayOptions.stepIntervalMs > 0
            ? Math.floor(req.replayOptions.stepIntervalMs)
            : 0;
    const runOne = async (step: StepUnion, runtimeTabId?: RuntimeTabId): Promise<RunStepsResult> => {
        const {pipe, checkpoint} = await runStepList(req.workspaceName, [step], req.deps, {
            stopOnError: true,
            stepResolves: req.stepResolves,
            runtimeTabId,
            recordingReplay: true,
        });
        const items = pipe.items;
        const results = items.map((item) => ({ stepId: item.stepId, ok: item.ok, data: item.data, error: item.error }));
        return { ok: checkpoint.status !== 'failed' && results.every((item) => item.ok), results };
    };
    const tabBindings: ReplayTabBindings = new Map();
    const tabEffectRegister = createTabEffectRegister();
    const effectStateSnapshot = () => ({
        pendingCreatedTab: tabEffectRegister.pendingCreatedTab.state,
        pendingClosedTab: tabEffectRegister.pendingClosedTab.state,
    });
    const logEffectStateChange = (stepId: string, reason: string, before: ReturnType<typeof effectStateSnapshot>) => {
        const after = effectStateSnapshot();
        if (before.pendingCreatedTab !== after.pendingCreatedTab || before.pendingClosedTab !== after.pendingClosedTab) {
            stepLogger.info('[RPA:replay:tab-effects]', { stepId, reason, before, after });
        }
    };
    const upsertTabBinding = (recordedTabRef: RecordedTabRef, patch: Partial<ReplayTabBinding>) => {
        const before = tabBindings.get(recordedTabRef);
        const current = before || {
            recordedTabRef,
            runtimeTabId: patch.runtimeTabId,
            runtimeUrl: patch.runtimeUrl,
            status: patch.status || 'reused',
            closed: patch.closed,
        };
        const next = { ...current, ...patch };
        tabBindings.set(recordedTabRef, next);
        if (!before || JSON.stringify(before) !== JSON.stringify(next)) {
            stepLogger.info('[RPA:replay:tab-binding]', { recordedTabRef, before, after: next });
        }
    };
    const topology = req.recordingTopology;
    if (!topology) {
        return {
            ok: false,
            results: [],
            error: {code: REPLAY_ERROR_CODES.TAB_TOPOLOGY_INVALID, message: 'recording topology is required'},
        };
    }
    if (!topology.initialTabs.some((tab) => tab.tabRef === topology.entryTabRef)) {
        return {
            ok: false,
            results: [],
            error: {code: REPLAY_ERROR_CODES.TAB_TOPOLOGY_INVALID, message: 'entryTabRef is not an initial tab'},
        };
    }
    if (!req.workspace.tabs.hasTab(req.initialTabName)) {
        return {
            ok: false,
            results: [],
            error: {code: REPLAY_ERROR_CODES.TAB_INIT_FAILED, message: `replay entry runtime tab missing: ${req.initialTabName}`},
        };
    }
    upsertTabBinding(topology.entryTabRef, {
        runtimeTabId: asRuntimeTabId(req.initialTabName),
        runtimeUrl: req.workspace.tabs.getTab(req.initialTabName)?.url,
        closed: false,
        status: 'reused',
    });
    const referencedTabRefs = new Set(Object.values(topology.stepTabRefs));
    for (const initialTab of topology.initialTabs) {
        if (initialTab.tabRef === topology.entryTabRef) {continue;}
        if (!referencedTabRefs.has(initialTab.tabRef)) {continue;}
        // Only the replay entry tab has an explicit pre-existing runtime binding:
        // it is the tab from which the user started replay. Every other tab that
        // existed when the recording began and is actually referenced by a step
        // gets a replay-owned runtime identity. Unused topology is never materialized.
        // URL/title are descriptive topology facts, never identity keys.
        const runtimeTabId = asRuntimeTabId(`replay-tab:${crypto.randomUUID()}`);
        try {
            await req.runtime.createExecutableTab({
                workspace: req.workspace,
                pageRegistry: req.pageRegistry,
                tabName: runtimeTabId,
                startUrl: initialTab.url || undefined,
                timeoutMs: req.deps.config.waitPolicy.pageReadyTimeoutMs,
            });
        } catch (error) {
            return {
                ok: false,
                results: [],
                error: {
                    code: REPLAY_ERROR_CODES.TAB_INIT_FAILED,
                    message: 'replay initial tab initialization failed',
                    details: {
                        recordedTabRef: initialTab.tabRef,
                        runtimeTabId,
                        reason: error instanceof Error ? error.message : String(error),
                    },
                },
            };
        }
        if (!req.workspace.tabs.hasTab(runtimeTabId)) {
            return {
                ok: false,
                results: [],
                error: {
                    code: REPLAY_ERROR_CODES.TAB_INIT_FAILED,
                    message: 'replay initial tab missing after initialization',
                    details: {recordedTabRef: initialTab.tabRef, runtimeTabId, status: 'created'},
                },
            };
        }
        upsertTabBinding(initialTab.tabRef, {
            runtimeTabId,
            runtimeUrl: req.workspace.tabs.getTab(runtimeTabId)?.url,
            closed: false,
            status: 'created',
        });
    }
    const stepResults: RunStepsResult['results'] = [];

    for (let index = 0; index < req.steps.length; index += 1) {
        const startedAt = Date.now();
        const effectBeforeStep = effectStateSnapshot();
        const originalStep = withResolveFromEnhancement(
            req.steps[index],
            req.enrichments?.[req.steps[index].id],
        );
        if (req.isCanceled?.()) {
            return { ok: false, results: stepResults, error: { code: 'ERR_CANCELED', message: 'replay canceled' } };
        }
        await req.onEvent?.({
            type: 'step.started',
            index,
            total: req.steps.length,
            stepId: originalStep.id,
            stepName: originalStep.name,
        });

        const isLifecycleStep = isTabLifecycleStep(originalStep.name);
        const recordedTabRef = recordedTabRefForStep(originalStep, topology);
        if (!recordedTabRef) {
            return {
                ok: false,
                results: stepResults,
                error: {
                    code: REPLAY_ERROR_CODES.TAB_TOPOLOGY_INVALID,
                    message: `recording step has invalid tab identity: ${originalStep.id}`,
                },
            };
        }
        let remappedStep = originalStep;
        let executionRuntimeTabId: RuntimeTabId | undefined;
        let syntheticResponse: RunStepsResult | undefined;
        const runtimeTabsBeforeStep = snapshotRuntimeTabNames(req.workspace);

        if (originalStep.name === 'browser.switch_tab') {
            const remapped = remapLifecycleStepTabName(originalStep, recordedTabRef, tabBindings);
            if (!remapped.ok) { return { ok: false, results: stepResults, error: remapped.error }; }
            remappedStep = remapped.step;
        } else if (originalStep.name === 'browser.close_tab') {
            const mapped = tabBindings.get(recordedTabRef);
            if (!mapped) {
                return { ok: false, results: stepResults, error: tabNotBoundError() };
            }
            const mappedRuntimeTabId = mapped.runtimeTabId;
            if (mapped.closed) {
                syntheticResponse = { ok: true, results: [{ stepId: originalStep.id, ok: true }] };
            } else if (tabEffectRegister.pendingClosedTab.state === 'conflict') {
                return { ok: false, results: stepResults, error: { code: REPLAY_ERROR_CODES.TAB_EFFECT_CONFLICT, message: tabEffectRegister.pendingClosedTab.reason } };
            } else if (tabEffectRegister.pendingClosedTab.state === 'ready') {
                if (!mappedRuntimeTabId || tabEffectRegister.pendingClosedTab.value.runtimeTabId !== mappedRuntimeTabId) {
                    return {
                        ok: false,
                        results: stepResults,
                        error: {
                            code: REPLAY_ERROR_CODES.TAB_EFFECT_MISMATCH,
                            message: `pending closed tab mismatch: expected ${mappedRuntimeTabId || 'unbound'}, got ${tabEffectRegister.pendingClosedTab.value.runtimeTabId}`,
                        },
                    };
                }
                upsertTabBinding(recordedTabRef, { closed: true });
                clearPendingClosedTabEffect(tabEffectRegister);
                logEffectStateChange(originalStep.id, 'consume_pending_closed_effect', effectBeforeStep);
                syntheticResponse = { ok: true, results: [{ stepId: originalStep.id, ok: true }] };
            } else if (mappedRuntimeTabId && req.workspace.tabs.hasTab(mappedRuntimeTabId)) {
                const remapped = remapLifecycleStepTabName(originalStep, recordedTabRef, tabBindings);
                if (!remapped.ok) { return { ok: false, results: stepResults, error: remapped.error }; }
                remappedStep = remapped.step;
            } else {
                return {
                    ok: false,
                    results: stepResults,
                    error: {
                        code: REPLAY_ERROR_CODES.TAB_NOT_BOUND,
                        message: `runtime tab missing for close: ${mappedRuntimeTabId || 'unbound'}`,
                    },
                };
            }
        } else if (originalStep.name === 'browser.create_tab') {
            if (tabEffectRegister.pendingCreatedTab.state === 'ready') {
                const createdEffect = tabEffectRegister.pendingCreatedTab.value;
                const runtimeTabId = createdEffect.runtimeTabId;
                upsertTabBinding(recordedTabRef, { runtimeTabId, runtimeUrl: req.workspace.tabs.getTab(runtimeTabId)?.url, closed: false, status: 'created' });
                clearPendingCreatedTabEffect(tabEffectRegister);
                logEffectStateChange(originalStep.id, 'consume_pending_created_effect', effectBeforeStep);
                syntheticResponse = { ok: true, results: [{ stepId: originalStep.id, ok: true, data: { tabName: runtimeTabId } }] };
            }
            if (!syntheticResponse && tabEffectRegister.pendingCreatedTab.state === 'conflict') {
                return { ok: false, results: stepResults, error: { code: REPLAY_ERROR_CODES.TAB_EFFECT_CONFLICT, message: tabEffectRegister.pendingCreatedTab.reason } };
            }
            if (!syntheticResponse) {
                remappedStep = {
                    ...originalStep,
                    args: {},
                };
            }
        } else {
            const target = resolveRuntimeTabId(recordedTabRef, tabBindings);
            if (!target.ok) {return {ok: false, results: stepResults, error: target.error};}
            executionRuntimeTabId = target.runtimeTabId;
        }

        const response = syntheticResponse || await runOne(remappedStep, executionRuntimeTabId);
        if (remappedStep.name === 'browser.create_tab' && response.ok) {
            const createResult = response.results[response.results.length - 1];
            const data = asRecord(createResult.data);
            const createdTabName =
                (typeof data.tabName === 'string' ? data.tabName : undefined)
                || (typeof data.tab_id === 'string' ? data.tab_id : undefined);
            if (!createdTabName) {
                return {
                    ok: false,
                    results: stepResults,
                    error: {
                        code: REPLAY_ERROR_CODES.TAB_CREATE_RESULT_INVALID,
                        message: 'browser.create_tab missing data.tabName',
                        details: { stepId: remappedStep.id },
                    },
                };
            }
            const runtimeTabId = asRuntimeTabId(createdTabName);
            upsertTabBinding(recordedTabRef, { runtimeTabId, runtimeUrl: req.workspace.tabs.getTab(runtimeTabId)?.url, status: 'created', closed: false });
            clearPendingCreatedTabEffect(tabEffectRegister);
            logEffectStateChange(originalStep.id, 'create_tab_success', effectBeforeStep);
        }
        let runtimeTabsAfterStep = snapshotRuntimeTabNames(req.workspace);
        if (!isLifecycleStep) {
            const hasNewTabs = [...runtimeTabsAfterStep].some((name) => !runtimeTabsBeforeStep.has(name));
            if (!hasNewTabs) {
                const nextStep = req.steps.at(index + 1);
                if (nextStep?.name === 'browser.create_tab') {
                    runtimeTabsAfterStep = await waitForNewTabEffect(req.workspace, runtimeTabsBeforeStep, 2000);
                }
            }
        }
        collectTabEffectsFromDiff(tabEffectRegister, runtimeTabsBeforeStep, runtimeTabsAfterStep, remappedStep.name, req.workspace);
        if (tabEffectRegister.pendingCreatedTab.state === 'conflict' || tabEffectRegister.pendingClosedTab.state === 'conflict') {
            let conflictReason: string;
            if (tabEffectRegister.pendingCreatedTab.state === 'conflict') {
                conflictReason = tabEffectRegister.pendingCreatedTab.reason;
            } else if (tabEffectRegister.pendingClosedTab.state === 'conflict') {
                conflictReason = tabEffectRegister.pendingClosedTab.reason;
            } else {
                throw new Error('unreachable tab effect conflict state');
            }
            return {
                ok: false,
                results: stepResults,
                error: { code: REPLAY_ERROR_CODES.TAB_EFFECT_CONFLICT, message: conflictReason },
            };
        }
        logEffectStateChange(originalStep.id, 'collect_step_tab_diff', effectBeforeStep);
        const bindingAfterStep = tabBindings.get(recordedTabRef);
        const effectiveResponse = isLifecycleStep
            ? response
            : acceptExpectedSelfClose(response, {
                currentRecordedTabRef: recordedTabRef,
                currentRuntimeTabId: bindingAfterStep?.runtimeTabId,
                closedEffect: tabEffectRegister.pendingClosedTab,
                followingSteps: req.steps.slice(index + 1),
                topology,
            });
        if (!response.ok && effectiveResponse.ok) {
            stepLogger.info('[RPA:replay:expected-self-close]', {
                workspaceName: req.workspaceName,
                stepId: originalStep.id,
                recordedTabRef,
                runtimeTabId: bindingAfterStep?.runtimeTabId,
            });
        }
        const stepDurationMs = Date.now() - startedAt;
        const sleepMs = Math.max(0, stepIntervalMs - stepDurationMs);
        stepResults.push(...effectiveResponse.results);
        const primary = effectiveResponse.results[effectiveResponse.results.length - 1];
        await req.onEvent?.({
            type: 'step.finished',
            index,
            total: req.steps.length,
            stepId: remappedStep.id,
            stepName: remappedStep.name,
            ok: effectiveResponse.ok,
            stepDurationMs,
            stepIntervalMs,
            sleepMs,
            data: primary.data,
            error: primary.error,
        });
        stepLogger.info('[RPA:replay:step]', {
            workspaceName: req.workspaceName,
            stepId: remappedStep.id,
            stepName: remappedStep.name,
            stepDurationMs,
            stepIntervalMs,
            sleepMs,
            ok: effectiveResponse.ok,
        });
        await req.onEvent?.({
            type: 'progress',
            completed: index + 1,
            total: req.steps.length,
        });
        if (!effectiveResponse.ok && req.stopOnError) {
            return { ok: false, results: stepResults };
        }
        if (remappedStep.name === 'browser.close_tab' && response.ok) {
            upsertTabBinding(recordedTabRef, { closed: true });
            logEffectStateChange(originalStep.id, 'close_tab_success', effectBeforeStep);
        }
        if (sleepMs > 0) {
            await wait(sleepMs);
        }
    }

    return {
        ok: stepResults.every((item) => item.ok),
        results: stepResults,
    };
};
