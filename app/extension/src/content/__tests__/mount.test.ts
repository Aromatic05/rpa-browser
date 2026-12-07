import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildAuthoringBridge, mountProductFromContent as mountProductFromContentImpl } from '../../content/product_mount.js';
import type { ProductMountHandle, ProductMountOptions } from '../../content/product_mount.js';
import type {RpaLanguageService} from '@rpa/ex-workbench/contracts';
import {
    type BackendEventsResponse,
    type BackendTaskDiagnostics,
    type BackendTaskList,
    type BackendTaskView,
    type BackendWorkbenchSnapshot,
    type BackendWorkspaceView,
    type ProductBackendClient,
    type WorkbenchBackendClient,
} from '../../shared/product_transport.js';
import {ProductFaultError, productFault} from '@rpa/shared/product';
import {mountProductUI, type ProductUIHandle, type WorkbenchAutomationRun} from "@rpa/ex-workbench/shell";
import {createCheckpointRecorderController} from '../../content/panels/checkpoint/controller.js';
import type {CheckpointRecorderUIHandle, CheckpointRecorderUIOptions} from '../../content/panels/checkpoint/controller.js';

const mountTestRecorder = (options: CheckpointRecorderUIOptions): CheckpointRecorderUIHandle => {
    const controller = createCheckpointRecorderController(options);
    return {
        setVisible: controller.setVisible,
        onPageChanged: controller.onPageChanged,
        unmount: controller.unmount,
        begin: controller.begin,
        stop: async () => {
            if (controller.view.phase === 'recording') {await controller.stop();}
        },
        save: async () => {
            if (controller.view.phase === 'review') {return await controller.save();}
            return false;
        },
        cancel: async () => {
            if (controller.view.phase === 'setup') {controller.close(); return;}
            if (controller.view.phase === 'recording' || controller.view.phase === 'review') {
                await controller.cancel();
            }
        },
    };
};

type CallLog = { name: string; args: unknown[] };

const settle = async (): Promise<void> => {
    for (let index = 0; index < 12; index += 1) {
        await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let index = 0; index < 8; index += 1) {
        await Promise.resolve();
    }
};

test('Library asset bridge reuses the existing dsl.run and play.start execution actions', async () => {
    const dispatched: Array<{type: string; payload: Record<string, unknown>}> = [];
    const bridge = buildAuthoringBridge({
        workspaceName: 'ws-1',
        dispatchAction: (type, payload) => {
            dispatched.push({type, payload: payload ?? {}});
            return Promise.resolve({v: 1, id: 'reply', type: `${type}.result`, payload: {started: true}});
        },
    }, () => undefined);
    try {
        assert.equal(await bridge.runAutomation('weekly-report'), true);
        assert.equal(await bridge.replayDemonstration('vendor-onboarding'), true);
        assert.deepEqual(dispatched, [
            {type: 'dsl.run', payload: {dslName: 'weekly-report'}},
            {type: 'play.start', payload: {recordingName: 'vendor-onboarding'}},
        ]);
    } finally {
        bridge.dispose();
    }
});

test('Library Replay bridge preserves the canonical Action fault instead of collapsing it to false', async () => {
    const fault = productFault({
        code: 'ERR_BAD_ARGS',
        category: 'precondition',
        message: 'This demonstration does not apply to the current page.',
        owner: 'authoring',
        retryable: false,
        suggestedActions: [],
    });
    const bridge = buildAuthoringBridge({
        workspaceName: 'ws-1',
        dispatchAction: (type) => Promise.resolve({
            v: 1,
            id: 'reply',
            type: `${type}.failed`,
            payload: {code: 'ERR_BAD_ARGS', details: {productFault: fault}},
        }),
    }, () => undefined);
    try {
        await assert.rejects(
            () => bridge.replayDemonstration('vendor-onboarding'),
            (error: unknown) => {
                assert.ok(error instanceof ProductFaultError);
                assert.deepEqual(error.fault, fault);
                return true;
            },
        );
    } finally {
        bridge.dispose();
    }
});

test('a new content bridge reads a live demonstration recording from backend state', async () => {
    const backend = {status: 'recording' as const, stepCount: 2};
    const dispatchAction = (type: string): Promise<unknown> => {
        if (type === 'record.get') {
            return Promise.resolve({
                v: 1,
                id: 'record-get',
                type: 'record.get.result',
                payload: {
                    status: backend.status,
                    steps: [],
                    manifest: {},
                    enrichments: [],
                    unsaved: {stepCount: backend.stepCount},
                },
            });
        }
        return Promise.resolve({v: 1, id: 'reply', type: `${type}.result`, payload: {}});
    };
    const secondTabBridge = buildAuthoringBridge({workspaceName: 'ws-1', dispatchAction}, () => undefined);
    try {
        assert.deepEqual(
            await secondTabBridge.readDemonstrationState(),
            {status: 'recording', stepCount: 2},
            'a fresh tab must adopt the workspace recording instead of guessing review from its own local state',
        );
    } finally {
        secondTabBridge.dispose();
    }
});

const task = (overrides: Record<string, unknown> = {}): BackendTaskView => ({
    taskId: 'task-1',
    status: 'running',
    title: 'Fill the order form',
    promptSummary: 'Fill the order form and submit',
    reportAvailable: false,
    resumable: false,
    createdAt: 1000,
    endedAt: null,
    lastSeq: 1,
    ...overrides,
});

const connectedClient = (): ProductBackendClient & { live: CallLog[] } => {
    const live: CallLog[] = [];
    const future: BackendTaskView = task({
        status: 'waiting_for_user',
        phase: 'interacting',
        interaction: {
            kind: 'approval',
            interactionToken: 'tok-12345',
            actionName: 'browser.submit',
            summary: 'Submits the order',
            risk: 'irreversible',
        },
        sessionId: 'session-leak',
        runId: 'run-leak',
        continuationId: 'cont-leak',
    });
    return {
        live,
        workspaceView: async (): Promise<BackendWorkspaceView> => {
            live.push({ name: 'workspaceView', args: [] });
            const value: BackendWorkspaceView = {
                workspace: 'ws-1',
                activity: {revision: 1, kind: 'agent', phase: 'waiting', ownerTaskId: 'task-1', humanControl: 'none'},
                activeTask: future,
            };
            return await Promise.resolve(value);
        },
        listTasks: async (): Promise<BackendTaskList> => {
            live.push({ name: 'listTasks', args: [] });
            return await Promise.resolve({ active: [], history: [] });
        },
        startTask: async (prompt): Promise<BackendTaskView> => {
            live.push({ name: 'startTask', args: [prompt] });
            return await Promise.resolve(future);
        },
        taskView: async () => await Promise.resolve(future),
        events: async (_taskId, afterSeq): Promise<BackendEventsResponse> => {
            live.push({ name: 'events', args: [afterSeq] });
            return await Promise.resolve(
                afterSeq === 0
                    ? {
                          events: [
                              { seq: 1, taskId: 'task-1', at: 10, kind: 'task_created', promptSummary: 'Fill the order form', startedAt: 10 },
                              { seq: 2, taskId: 'task-1', at: 20, kind: 'interaction_requested', interactionKind: 'irreversible-effect-approval', headline: 'browser.submit', deadlineAt: 60 },
                          ],
                          nextSeq: 2,
                          gap: false,
                      }
                    : { events: [], nextSeq: 2, gap: false },
            );
        },
        pauseTask: async () => await Promise.resolve(future),
        resumeTask: async () => await Promise.resolve(future),
        saveAutomation: async (_taskId, name) => await Promise.resolve({saved: true, name}),
        stopTask: async () => await Promise.resolve(future),
        retryTask: async () => await Promise.resolve(future),
        approve: async () => await Promise.resolve(future),
        deny: async () => await Promise.resolve(future),
        answer: async () => await Promise.resolve(future),
        chooseRecovery: async () => await Promise.resolve(future),
        beginGuidance: async () => await Promise.resolve(future),
        returnControl: async () => await Promise.resolve(future),
        beginAuthoring: async (): Promise<BackendWorkspaceView> => await Promise.resolve(
            {workspace: 'ws-1', activity: {revision: 1, kind: 'idle', humanControl: 'none'}},
        ),
        endAuthoring: async (): Promise<BackendWorkspaceView> => await Promise.resolve(
            {workspace: 'ws-1', activity: {revision: 1, kind: 'idle', humanControl: 'none'}},
        ),
        librarySummary: async (): Promise<Record<string, unknown>> => await Promise.resolve({}),
    };
};

const idleCommandClient = (): ProductBackendClient & {live: CallLog[]} => {
    const client = connectedClient();
    client.workspaceView = async (): Promise<BackendWorkspaceView> => {
        client.live.push({name: 'workspaceView', args: []});
        return {
            workspace: 'ws-1',
            modelConfigured: true,
            activity: {revision: 1, kind: 'idle', humanControl: 'none'},
        };
    };
    client.listTasks = async (): Promise<BackendTaskList> => {
        client.live.push({name: 'listTasks', args: []});
        return {active: [], history: []};
    };
    return client;
};

const TEST_LANGUAGE_SERVICE: RpaLanguageService = Object.freeze({
    analyze: async () => ({
        diagnostics: [],
        symbols: [],
        folds: [],
        definitionAt: () => null,
        referencesAt: () => [],
        renameAt: () => [],
        selectionRangesAt: () => [],
        breadcrumbsAt: () => [],
        completionsAt: () => [],
    }),
    dispose: () => undefined,
});

const mountProductFromContent = (options: ProductMountOptions): ProductMountHandle =>
    mountProductFromContentImpl({
        ...options,
        languageService: options.languageService ?? Promise.resolve(TEST_LANGUAGE_SERVICE),
    });

const setupDom = (): { dom: JSDOM; shadowFor: (host: HTMLElement) => ShadowRoot; restore: () => void } => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.test/orders' });
    const nativeAttachShadow = dom.window.Element.prototype.attachShadow;
    const closedRoots = new WeakMap<Element, ShadowRoot>();
    const localStorageState: Record<string, unknown> = {};
    const existingChrome = globalThis.chrome as unknown as Record<string, unknown> | undefined;
    const existingChromeStorage = existingChrome?.storage as Record<string, unknown> | undefined;
    dom.window.Element.prototype.attachShadow = function(this: Element, init: ShadowRootInit): ShadowRoot {
        const root = nativeAttachShadow.call(this, init);
        closedRoots.set(this, root);
        return root;
    };
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
        HTMLElement: globalThis.HTMLElement,
        Node: globalThis.Node,
        Event: globalThis.Event,
        KeyboardEvent: globalThis.KeyboardEvent,
        location: globalThis.location,
        HTMLButtonElement: globalThis.HTMLButtonElement,
        HTMLInputElement: globalThis.HTMLInputElement,
        HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
        HTMLSelectElement: globalThis.HTMLSelectElement,
        HTMLOptionElement: globalThis.HTMLOptionElement,
        chrome: globalThis.chrome,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        HTMLElement: dom.window.HTMLElement,
        Node: dom.window.Node,
        Event: dom.window.Event,
        KeyboardEvent: dom.window.KeyboardEvent,
        location: dom.window.location,
        HTMLButtonElement: dom.window.HTMLButtonElement,
        HTMLInputElement: dom.window.HTMLInputElement,
        HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
        HTMLSelectElement: dom.window.HTMLSelectElement,
        HTMLOptionElement: dom.window.HTMLOptionElement,
        chrome: {
            ...(existingChrome ?? {}),
            i18n: {
                getUILanguage: () => 'en-US',
            },
            storage: {
                ...(existingChromeStorage ?? {}),
                local: {
                    get: async (keys: string[]) => Object.fromEntries(
                        keys.filter((key) => Object.hasOwn(localStorageState, key))
                            .map((key) => [key, localStorageState[key]]),
                    ),
                    set: async (items: Record<string, unknown>) => {
                        Object.assign(localStorageState, items);
                    },
                },
            },
        } as unknown as typeof chrome,
    });
    return {
        dom,
        shadowFor: (host) => {
            const shadow = closedRoots.get(host);
            if (!shadow) {throw new Error('expected captured ShadowRoot');}
            return shadow;
        },
        restore: () => {
            dom.window.Element.prototype.attachShadow = nativeAttachShadow;
            Object.assign(globalThis, previous);
            dom.window.close();
        },
    };
};

const bodyText = (shadow: ShadowRoot, panel: HTMLElement): string => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullable per lib.dom
    const text = `${shadow.textContent ?? ''}${panel.textContent ?? ''}`;
    return text.replace(/\s+/gu, ' ').trim();
};

test('mounting the product panel from the content surface is idempotent', async () => {
    const { restore } = setupDom();
    try {
        const client = connectedClient();
        const first = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
        });
        await settle();

        assert.equal(document.getElementById('rpa-product-panel') !== null, true, 'panel host mounted');
        const callsAfterFirst = client.live.filter((entry) => entry.name === 'workspaceView').length;

        const second = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
        });
        await settle();
        assert.equal(
            document.querySelectorAll('#rpa-product-panel').length,
            1,
            'no second host is created',
        );
        assert.equal(
            client.live.filter((entry) => entry.name === 'workspaceView').length,
            callsAfterFirst,
            'the second mount does not start a second controller',
        );

        first.unmount();
        assert.equal(document.getElementById('rpa-product-panel'), null, 'unmount removes the host');
        const third = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
        });
        assert.ok(third !== second, 'a fresh mount after unmount is a live handle');
        third.unmount();
    } finally {
        restore();
    }
});

test('workspace rebind destroys and remounts the workspace-scoped workbench', async () => {
    const { restore } = setupDom();
    try {
        const client = connectedClient();
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
        });
        await settle();
        const firstHost = document.getElementById('rpa-product-panel');
        assert.ok(firstHost, 'panel host mounted');
        const pollsAfterMount = client.live.filter((entry) => entry.name === 'workspaceView').length;

        handle.setWorkspace('ws-1');
        await settle();
        assert.equal(
            document.getElementById('rpa-product-panel'),
            firstHost,
            'rebinding the same workspace keeps the mounted shell',
        );

        handle.setWorkspace('ws-2');
        await settle();
        const secondHost = document.getElementById('rpa-product-panel');
        assert.ok(secondHost, 'a fresh panel host is mounted for the new workspace');
        assert.notEqual(secondHost, firstHost, 'workspace rebind replaces the shell instead of hot-swapping state');
        assert.equal(firstHost.isConnected, false, 'the old workspace shell is detached');
        assert.ok(
            client.live.filter((entry) => entry.name === 'workspaceView').length > pollsAfterMount,
            'the new workspace controller starts polling',
        );

        handle.unmount();
        assert.equal(document.getElementById('rpa-product-panel'), null, 'unmount removes the rebound host');
    } finally {
        restore();
    }
});

test('workbench snapshot refresh is single-flight and coalesced', async () => {
    const { restore } = setupDom();
    try {
        const pendingSnapshots: Array<(value: BackendWorkbenchSnapshot) => void> = [];
        const snapshot = (): BackendWorkbenchSnapshot => ({
            workspace: 'ws-1',
            modelConfigured: true,
            chats: [],
            programs: [],
            openPrograms: [],
            activeTurns: [],
            runs: [],
            connection: 'connected',
        });
        const workbench = {
            snapshot: () => new Promise<BackendWorkbenchSnapshot>((resolve) => {pendingSnapshots.push(resolve);}),
        } as unknown as WorkbenchBackendClient;
        const client = {...connectedClient(), workbench};
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
        });
        await settle();
        const baseline = pendingSnapshots.length;
        assert.ok(baseline >= 1, 'mount triggers an initial workbench snapshot');

        await handle.refresh();
        await handle.refresh();
        await settle();
        assert.equal(pendingSnapshots.length, baseline, 'an in-flight snapshot is never duplicated');

        for (const resolve of pendingSnapshots.splice(0)) {resolve(snapshot());}
        await settle();
        assert.equal(pendingSnapshots.length, 1, 'queued refreshes coalesce into exactly one follow-up snapshot');

        for (const resolve of pendingSnapshots.splice(0)) {resolve(snapshot());}
        await settle();
        assert.equal(pendingSnapshots.length, 0, 'no further snapshot without a new view emission');
        handle.unmount();
    } finally {
        restore();
    }
});

test('the ordinary product surface never renders internal identifiers', async () => {
    const { dom, shadowFor, restore } = setupDom();
    try {
        const client = connectedClient();
        const handle: ProductMountHandle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
        });
        try {
            await settle();
            const host = document.getElementById('rpa-product-panel') as HTMLElement;
            const shadow = shadowFor(host);
            const launcher = shadow.querySelector('[data-rpa-product-launcher]') as HTMLButtonElement;
            launcher.click();

            const panel = shadow.querySelector('[data-rpa-product-panel]') as HTMLElement;
            const text = bodyText(shadow, panel);
            assert.equal(text.includes('Fill the order form'), true, 'task title is rendered');
            assert.match(text, /Confirmation required/, 'ordinary page gets only the trusted confirmation affordance');
            assert.equal(text.includes('browser.submit'), false, 'approval action semantics stay out of page-side projection');
            assert.equal(text.includes('Submits the order'), false, 'approval summary stays out of page-side projection');
            for (const secret of ['task-1', 'tok-12345', 'session-leak', 'run-leak', 'cont-leak', 'executionMode', 'provider']) {
                assert.equal(text.includes(secret), false, `identifier ${secret} must not be visible`);
            }
        } finally {
            handle.unmount();
            void dom;
        }
    } finally {
        restore();
    }
});

test('ordinary content mount passes only model status into Workbench and keeps configureModel out of the page-side capability graph', async () => {
    const { shadowFor, restore } = setupDom();
    try {
        const client = connectedClient();
        client.modelStatus = async () => ({
            configured: true,
            credentialConfigured: true,
            provider: 'openai-compatible',
            model: 'server-model',
            baseUrl: 'https://server.example/v1',
            thinkingLevel: 'medium',
        });
        const configureCalls: unknown[] = [];
        client.configureModel = async (input) => {
            configureCalls.push(input);
            return {configured: true, credentialConfigured: true};
        };
        let mountedOptions: Parameters<typeof mountProductUI>[0] | undefined;
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
            mountProductUIImpl: (options) => {
                mountedOptions = options;
                return mountProductUI(options);
            },
        });
        try {
            await settle();
            assert.ok(mountedOptions?.modelSettings, 'content receives the non-secret status reader');
            assert.equal(mountedOptions.modelSettings.save, undefined, 'configureModel is not reachable from the ordinary page-side shell');
            assert.equal(mountedOptions.modelSettings.test, undefined, 'testModel is not reachable from the ordinary page-side shell');
            const host = document.getElementById('rpa-product-panel') as HTMLElement;
            assert.equal(host.shadowRoot, null, 'ordinary page world cannot traverse Workbench private DOM');
            const shadow = shadowFor(host);
            (shadow.querySelector('[data-rpa-product-action="workbench-menu"]') as HTMLButtonElement).click();
            await settle();
            assert.equal(shadow.querySelector('input[type="password"]'), null);
            assert.deepEqual(configureCalls, []);
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

test('synthetic input plus synthetic click cannot emit an Agent prompt from the content Workbench', async () => {
    const {dom, shadowFor, restore} = setupDom();
    try {
        const client = idleCommandClient();
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
            isUserActivationActive: () => false,
        });
        try {
            await settle();
            const shadow = shadowFor(document.getElementById('rpa-product-panel') as HTMLElement);
            const composer = shadow.querySelector<HTMLTextAreaElement>('[data-rpa-product-composer="true"]');
            assert.ok(composer);
            composer.value = 'synthetic prompt';
            composer.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
            (shadow.querySelector('[data-rpa-product-action="send"]') as HTMLButtonElement).click();
            await settle();
            assert.equal(client.live.some((entry) => entry.name === 'startTask'), false);
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

test('synthetic keyboard submission cannot emit an Agent prompt from the content Workbench', async () => {
    const {dom, shadowFor, restore} = setupDom();
    try {
        const client = idleCommandClient();
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
            isUserActivationActive: () => false,
        });
        try {
            await settle();
            const shadow = shadowFor(document.getElementById('rpa-product-panel') as HTMLElement);
            const composer = shadow.querySelector<HTMLTextAreaElement>('[data-rpa-product-composer="true"]');
            assert.ok(composer);
            composer.value = 'synthetic enter prompt';
            composer.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
            composer.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
            }));
            await settle();
            assert.equal(client.live.some((entry) => entry.name === 'startTask'), false);
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

test('Developer mode renders bounded session/context/cache diagnostics without raw runtime payloads', async () => {
    const { shadowFor, restore } = setupDom();
    try {
        const client = connectedClient();
        client.taskDiagnostics = async (): Promise<BackendTaskDiagnostics> => ({
            taskId: 'task-1',
            sessionId: 'session-dev-1',
            state: 'completed',
            resumable: false,
            reportAvailable: true,
            createdAt: 1,
            startedAt: 2,
            endedAt: 3,
            run: {provider: 'bailian', model: 'deepseek-v4-flash', executionMode: 'program'},
            context: {
                lastChars: 4000,
                lastBytes: 4600,
                peakChars: 9000,
                peakBytes: 9800,
                exceededBudgetTurns: 1,
                turns: [
                    {turn: 1, chars: 4000, bytes: 4600, exceededBudget: false},
                    {turn: 2, chars: 9000, bytes: 9800, exceededBudget: true},
                ],
            },
            modelUsage: {
                requests: 2,
                inputTokens: 1000,
                outputTokens: 200,
                cacheReadTokens: 800,
                cacheWriteTokens: 50,
                totalTokens: 1200,
                promptCacheReadRatio: 0.8,
                costUsd: 0.012345,
            },
            toolMetrics: {
                turns: 2,
                toolCalls: 6,
                readCalls: 3,
                controlCalls: 1,
                effectCalls: 2,
                failedToolCalls: 1,
                postErrorEffectCalls: 0,
                repair: {rewindCalls: 1, rollbackCalls: 2, patchCalls: 3, recomputeCalls: 4, refreshCalls: 5},
            },
            rawPrompt: 'SECRET_PROMPT',
            toolArgs: {selector: '#SECRET_SELECTOR'},
            programSource: 'SECRET_PROGRAM_SOURCE',
        } as BackendTaskDiagnostics);
        const captured: {ui?: ProductUIHandle} = {};
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
            mountProductUIImpl: (options) => {
                const ui = mountProductUI(options);
                captured.ui = ui;
                return ui;
            },
        });
        try {
            await settle();
            assert.ok(captured.ui);
            captured.ui.setDeveloperEnabled(true);
            await settle();
            const host = document.getElementById('rpa-product-panel') as HTMLElement;
            const shadow = shadowFor(host);
            const panel = shadow.querySelector('[data-rpa-product-panel]') as HTMLElement;
            const text = bodyText(shadow, panel);
            for (const expected of [
                'Developer mode',
                'session-dev-1',
                'bailian',
                'deepseek-v4-flash',
                'Cache read ratio80.0%',
                'Over budget1',
                'Rollback2',
                'Recompute4',
            ]) {
                assert.equal(text.includes(expected), true, `${expected} is visible in Developer diagnostics`);
            }
            for (const secret of ['SECRET_PROMPT', 'SECRET_SELECTOR', 'SECRET_PROGRAM_SOURCE']) {
                assert.equal(text.includes(secret), false, `${secret} must not render in Developer diagnostics`);
            }
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

test('Developer mode identifies a selected Formal Run without falling back to legacy task diagnostics', async () => {
    const {restore} = setupDom();
    try {
        const client = connectedClient();
        let taskDiagnosticsCalls = 0;
        client.taskDiagnostics = async () => {
            taskDiagnosticsCalls += 1;
            throw new Error('Formal Run must not use legacy task diagnostics');
        };
        const formalRun: WorkbenchAutomationRun = {
            runId: 'formal-run-42',
            automation: {id: 'invoice', name: 'Invoice automation', revision: 'sha256:abcdef123456'},
            status: 'failed',
            startedAt: 1000,
            endedAt: 2000,
            location: 'submit_invoice · Line 12',
            progress: {completed: 3, total: 4},
            failure: {code: 'ERR_STEP_FAILED', message: 'Invoice submission failed.'},
            controls: undefined,
        };
        let developerRoot: HTMLElement | null = null;
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
            mountProductUIImpl: (options) => {
                const root = document.createElement('div');
                options.renderDeveloperSurface?.(root, {kind: 'service_run', run: formalRun});
                developerRoot = root;
                return {
                    setView: () => undefined,
                    setWorkbenchSnapshot: () => undefined,
                    setDeveloperEnabled: () => undefined,
                    unmount: () => undefined,
                    open: () => undefined,
                    close: () => undefined,
                };
            },
        });
        try {
            await settle();
            assert.ok(developerRoot);
            const text = developerRoot.textContent ?? '';
            for (const expected of [
                'Formal Run',
                'formal-run-42',
                'Invoice automation',
                'sha256:abcdef123456',
                'failed',
                'submit_invoice · Line 12',
                '3 / 4',
                'ERR_STEP_FAILED',
                'Invoice submission failed.',
                'Session, context and cache accounting are not available for Formal Runs on this surface.',
            ]) {
                assert.equal(text.includes(expected), true, `${expected} is visible for the selected Formal Run`);
            }
            assert.equal(text.includes('No active or selected task'), false);
            assert.equal(taskDiagnosticsCalls, 0);
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

test('reconnecting restores the connected surface after an offline window', async () => {
    const { shadowFor, restore } = setupDom();
    try {
        const client = connectedClient();
        const original = client.workspaceView.bind(client);
        let offline = false;
        client.workspaceView = async () => {
            if (offline) {
                throw new ProductFaultError(productFault({
                    code: 'ERR_TRANSPORT',
                    category: 'transport',
                    message: 'The product service is unavailable.',
                    retryable: true,
                    suggestedActions: ['retry'],
                    owner: 'transport',
                }));
            }
            return await original();
        };
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            dispatchAction: () => Promise.resolve({}),
            client,
        });
        try {
            await settle();
            offline = true;
            await handle.refresh();
            const host = document.getElementById('rpa-product-panel') as HTMLElement;
            const shadow = shadowFor(host);
            const banner = shadow.querySelector('.rpa-connection-banner') as HTMLElement;
            assert.equal(banner.hidden, false, 'disconnected banner appears while offline');

            offline = false;
            await handle.refresh();
            assert.equal(banner.hidden, true, 'banner clears after reconnect');
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

type AuthoringCall = { type: string; payload: Record<string, unknown> };

type TestActivityState = {current: Record<string, unknown>; revision: number};

const createTestActivity = (): TestActivityState => ({
    current: {revision: 1, kind: 'idle', humanControl: 'none'},
    revision: 1,
});

const updateTestActivity = (activity: TestActivityState, next: Record<string, unknown>): void => {
    activity.revision += 1;
    activity.current = {...next, revision: activity.revision};
};

const authoringClient = (
    activity: TestActivityState,
    live: CallLog[],
): ProductBackendClient => ({
    workspaceView: () => {
        live.push({ name: 'workspaceView', args: [] });
        return Promise.resolve({workspace: 'ws-1', activity: activity.current});
    },
    listTasks: () => {
        live.push({ name: 'listTasks', args: [] });
        return Promise.resolve({ active: [], history: [] });
    },
    startTask: () => {
        live.push({ name: 'startTask', args: [] });
        return Promise.resolve({});
    },
    taskView: () => Promise.resolve({}),
    events: () => Promise.resolve({ events: [], nextSeq: 0, gap: false }),
    pauseTask: () => Promise.resolve({}),
    resumeTask: () => Promise.resolve({}),
    saveAutomation: (_taskId, name) => Promise.resolve({saved: true, name}),
    stopTask: () => Promise.resolve({}),
    retryTask: () => Promise.resolve({}),
    approve: () => Promise.resolve({}),
    deny: () => Promise.resolve({}),
    answer: () => Promise.resolve({}),
    chooseRecovery: () => Promise.resolve({}),
    beginGuidance: () => Promise.resolve({}),
    returnControl: () => Promise.resolve({}),
    beginAuthoring: (input) => {
        live.push({ name: 'beginAuthoring', args: [input] });
        updateTestActivity(activity, input.activity === 'teach'
            ? {kind: 'teach', phase: 'setup', humanControl: 'none', teachKind: input.teachKind}
            : {kind: 'annotate', phase: 'active', humanControl: 'none'});
        return Promise.resolve({workspace: 'ws-1', activity: activity.current});
    },
    endAuthoring: (outcome) => {
        live.push({ name: 'endAuthoring', args: [outcome] });
        updateTestActivity(activity, {kind: 'idle', humanControl: 'none'});
        return Promise.resolve({workspace: 'ws-1', activity: activity.current});
    },
    librarySummary: () => {
        live.push({ name: 'librarySummary', args: [] });
        return Promise.resolve({ procedures: [{ name: '查询订单', health: 'needs_review' }] });
    },
});

const recorderReply = (type: string, payload: Record<string, unknown>): unknown => ({
    v: 1,
    id: 'reply-1',
    type: `${type}.result`,
    payload,
});

const entityRulePayload = {
    status: 'idle',
    stepCount: 0,
    steps: [],
    entityRules: [{
        profileName: 'orders',
        businessTag: 'order-form',
        entityKind: 'form',
        label: '订单表单',
        fields: [{ fieldKey: 'a', label: 'A', targetKind: 'form.field' }],
        actions: [{ actionIntent: 'submit', label: '提交', targetKind: 'form.action' }],
        rowActions: [],
        outputs: [{ kind: 'none', label: '无' }],
    }],
};

const openTeachSurface = (shadow: ShadowRoot, panel: HTMLElement): void => {
    const launcher = shadow.querySelector('[data-rpa-product-launcher]') as HTMLButtonElement;
    launcher.click();
    const palette = shadow.querySelector('[data-rpa-product-action="open-palette"]') as HTMLButtonElement;
    assert.ok(palette, 'the workbench offers the open-resource palette');
    palette.click();
    const filter = shadow.querySelector('[data-rpa-product-field="palette-filter"]') as HTMLInputElement;
    filter.value = '>';
    filter.dispatchEvent(new window.Event('input', {bubbles: true}));
    const teach = shadow.querySelector('[data-rpa-product-palette-item="command:teach-procedure"]') as HTMLButtonElement;
    assert.ok(teach, 'the Command Palette offers the Teach authoring operation');
    teach.click();
    void panel;
};

const openAnnotateFromPalette = (shadow: ShadowRoot): void => {
    const launcher = shadow.querySelector('[data-rpa-product-launcher]') as HTMLButtonElement;
    launcher.click();
    (shadow.querySelector('[data-rpa-product-action="open-palette"]') as HTMLButtonElement).click();
    const filter = shadow.querySelector('[data-rpa-product-field="palette-filter"]') as HTMLInputElement;
    filter.value = '>';
    filter.dispatchEvent(new window.Event('input', {bubbles: true}));
    const annotate = shadow.querySelector('[data-rpa-product-palette-item="command:annotate-page"]') as HTMLButtonElement;
    assert.ok(annotate, 'the Command Palette offers the Annotate authoring operation');
    annotate.click();
};

test('procedures start with the backend Activity, then open the existing recorder', async () => {
    const { shadowFor, restore } = setupDom();
    try {
        const live: CallLog[] = [];
        const actions: AuthoringCall[] = [];
        const activity = createTestActivity();
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            client: authoringClient(activity, live),
            isUserActivationActive: () => true,
            dispatchAction: (type, payload) => {
                actions.push({ type, payload: payload ?? {} });
                if (type === 'checkpoint.record.start') {
                    updateTestActivity(activity, {...activity.current, phase: 'recording'});
                }
                if (type === 'checkpoint.record.get') {
                    return Promise.resolve(recorderReply(type, entityRulePayload));
                }
                return Promise.resolve(recorderReply(type, { status: 'recording' }));
            },
        });
        try {
            await settle();
            const host = document.getElementById('rpa-product-panel') as HTMLElement;
            const shadow = shadowFor(host);
            openTeachSurface(shadow, host);
            await settle();

            const start = shadow.querySelector('[data-rpa-product-action="start-teach"]') as HTMLButtonElement;
            assert.ok(start, 'teach surface offers Start Teaching');
            assert.equal(start.disabled, true, 'a business area must be chosen first');
            const select = shadow.querySelector('[data-rpa-product-field="business-area"]') as HTMLSelectElement;
            const option = Array.from(select.options).find((item) => item.value.includes('订单表单') || item.value.includes('orders'));
            assert.ok(option, 'the recorder entity rules are projected as business areas');
            select.value = option.value;
            select.dispatchEvent(new window.Event('change', { bubbles: true }));
            await settle();

            (shadow.querySelector('[data-rpa-product-action="start-teach"]') as HTMLButtonElement).click();
            await settle();

            const beginAt = live.findIndex((entry) => entry.name === 'beginAuthoring');
            const recorderAt = actions.findIndex((entry) => entry.type === 'checkpoint.record.start');
            assert.ok(beginAt >= 0, 'beginAuthoring reached the backend');
            assert.deepEqual(live[beginAt].args, [{ activity: 'teach', teachKind: 'procedure' }]);
            assert.ok(actions.some((entry) => entry.type === 'checkpoint.record.get'),
                'the existing checkpoint recorder was queried');
            assert.equal(actions.some((entry) => entry.type === 'record.start'), false,
                'procedure must not start the generic demonstration recorder');
            void recorderAt;
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

test('basic demonstration uses the generic record.* actions, never the checkpoint recorder', async () => {
    const { shadowFor, restore } = setupDom();
    try {
        const live: CallLog[] = [];
        const actions: AuthoringCall[] = [];
        const activity = createTestActivity();
        let recordStatus: 'idle' | 'recording' | 'review' = 'idle';
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            client: authoringClient(activity, live),
            isUserActivationActive: () => true,
            dispatchAction: (type, payload) => {
                actions.push({ type, payload: payload ?? {} });
                if (type === 'record.start') {
                    recordStatus = 'recording';
                    updateTestActivity(activity, {...activity.current, phase: 'recording'});
                } else if (type === 'record.stop') {
                    recordStatus = 'review';
                    updateTestActivity(activity, {...activity.current, phase: 'review'});
                } else if (type === 'record.clear' || type === 'record.save') {
                    recordStatus = 'idle';
                }
                if (type === 'record.get') {
                    return Promise.resolve(recorderReply(type, {
                        status: recordStatus,
                        steps: [],
                        manifest: {},
                        enrichments: [],
                        unsaved: {stepCount: 0},
                    }));
                }
                return Promise.resolve(recorderReply(type, {}));
            },
        });
        try {
            await settle();
            const host = document.getElementById('rpa-product-panel') as HTMLElement;
            const shadow = shadowFor(host);
            openTeachSurface(shadow, host);
            await settle();

            const demoRadio = shadow.querySelector('input[value="demonstration"]') as HTMLInputElement;
            demoRadio.checked = true;
            demoRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
            await settle();
            (shadow.querySelector('[data-rpa-product-action="start-teach"]') as HTMLButtonElement).click();
            await settle();

            assert.deepEqual(
                live.find((entry) => entry.name === 'beginAuthoring')?.args,
                [{ activity: 'teach', teachKind: 'demonstration' }],
            );
            assert.ok(actions.some((entry) => entry.type === 'record.start'),
                'demonstration reuses the existing record.start capability');
            assert.equal(actions.some((entry) => entry.type === 'checkpoint.record.start'), false,
                'demonstration must never start the checkpoint recorder');
            assert.ok(
                shadow.querySelector('[data-rpa-product-action="stop-teach"]'),
                'a successful record.start survives the immediate authoring refresh and shows Stop & Review',
            );
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

test('Annotate acquires the Activity and opens the existing canvas without duplicating its UI', async () => {
    const { shadowFor, restore } = setupDom();
    try {
        const live: CallLog[] = [];
        const activity = createTestActivity();
        let opened: string | undefined;
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            client: authoringClient(activity, live),
            isUserActivationActive: () => true,
            dispatchAction: (type) => Promise.resolve(recorderReply(type, {})),
            openAnnotator: (profileName) => {
                opened = profileName;
                return Promise.resolve(true);
            },
        });
        try {
            await settle();
            const host = document.getElementById('rpa-product-panel') as HTMLElement;
            const shadow = shadowFor(host);
            openAnnotateFromPalette(shadow);
            await settle();

            assert.deepEqual(live.find((entry) => entry.name === 'beginAuthoring')?.args, [{ activity: 'annotate' }]);
            assert.equal(opened, undefined, 'the existing annotator session controller received the open');
            // Annotate capture takes over the page: the workbench auto-collapses…
            const panel = shadow.querySelector('[data-rpa-product-panel]') as HTMLElement;
            assert.equal(panel.hidden, true, 'the workbench yields the page to the annotator canvas');
            // …and reopening it shows the truthful annotation activity state.
            (shadow.querySelector('[data-rpa-product-launcher]') as HTMLButtonElement).click();
            const body = shadow.querySelector('.rpa-body') as HTMLElement;
            assert.equal(body.textContent.includes('Annotating on the page'), true);
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});

test('the ordinary authoring surfaces never render checkpoint/entity_rules/Step/DSL vocabulary', async () => {
    const { shadowFor, restore } = setupDom();
    try {
        const live: CallLog[] = [];
        const activity = createTestActivity();
        const handle = mountProductFromContent({
            workspaceName: 'ws-1',
            mountCheckpointRecorderImpl: mountTestRecorder,
            client: authoringClient(activity, live),
            isUserActivationActive: () => true,
            dispatchAction: (type) => Promise.resolve(
                type === 'checkpoint.record.get'
                    ? recorderReply(type, entityRulePayload)
                    : recorderReply(type, {}),
            ),
        });
        try {
            await settle();
            const host = document.getElementById('rpa-product-panel') as HTMLElement;
            const shadow = shadowFor(host);
            openTeachSurface(shadow, host);
            await settle();
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullable per lib.dom
            const text = (shadow.querySelector('.rpa-body') as HTMLElement).textContent ?? '';
            for (const banned of ['checkpoint', 'entity_rules', 'Step', 'DSL', 'body.dsl', 'task-1']) {
                assert.equal(text.includes(banned), false, `ordinary Teach surface must not expose ${banned}`);
            }
        } finally {
            handle.unmount();
        }
    } finally {
        restore();
    }
});