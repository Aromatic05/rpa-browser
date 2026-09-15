import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createProductController,
    type ProductAuthoringBridge,
    type ProductControllerHandle,
    type StructuredTeachSnapshot,
} from '../../content/product_controller.js';
import {
    type BackendEventsResponse,
    type BackendTaskList,
    type BackendTaskView,
    type BackendWorkspaceView,
    type ProductBackendClient,
} from '../../shared/product_transport.js';
import {ProductFaultError, productFailed, productFault, productSucceeded, type ProductFaultCategory} from '@rpa/shared/product';

const fixtureFault = (
    code: string,
    category: ProductFaultCategory,
    owner: 'product' | 'workspace' | 'authoring' = 'product',
): ProductFaultError => new ProductFaultError(productFault({
    code,
    category,
    message: 'fixture product fault',
    retryable: category === 'conflict' || category === 'transport',
    suggestedActions: category === 'conflict' || category === 'transport' ? ['retry'] : [],
    owner,
}));

const settle = async (): Promise<void> => {
    for (let index = 0; index < 12; index += 1) {
        await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let index = 0; index < 8; index += 1) {
        await Promise.resolve();
    }
};

const task = (overrides: Partial<BackendTaskView> = {}): BackendTaskView => ({
    taskId: 'task-1',
    status: 'running',
    title: 'Fill the order form',
    promptSummary: 'Fill the order form',
    reportAvailable: false,
    resumable: false,
    createdAt: 1000,
    endedAt: null,
    lastSeq: 0,
    ...overrides,
});

type BridgeLog = { name: string; args: unknown[] };

type TestBridge = ProductAuthoringBridge & {
    readonly log: BridgeLog[];
    structured: StructuredTeachSnapshot | null;
    demo: {status: 'idle' | 'recording' | 'review'; stepCount: number} | null;
    openResult: boolean;
};

const makeBridge = (): TestBridge => {
    const log: BridgeLog[] = [];
    const push = (name: string) => (...args: unknown[]): void => {
        log.push({ name, args });
    };
    const bridge: TestBridge = {
        log,
        structured: null,
        demo: null,
        openResult: true,
        beginStructuredTeach: (kind, selector) => { push('beginStructuredTeach')(kind, selector); },
        stopStructuredTeach: () => { push('stopStructuredTeach')(); },
        saveStructuredTeach: () => { push('saveStructuredTeach')(); return Promise.resolve(true); },
        discardStructuredTeach: () => { push('discardStructuredTeach')(); },
        readStructuredTeachState: () => Promise.resolve(bridge.structured),
        startDemonstration: () => { push('startDemonstration')(); },
        stopDemonstration: () => { push('stopDemonstration')(); },
        saveDemonstration: (name) => { push('saveDemonstration')(name); return Promise.resolve(true); },
        discardDemonstration: () => { push('discardDemonstration')(); },
        readDemonstrationState: () => Promise.resolve(bridge.demo),
        openAnnotator: (profileName) => {
            push('openAnnotator')(profileName);
            return Promise.resolve(bridge.openResult);
        },
        closeAnnotator: () => { push('closeAnnotator')(); },
        endLinkedTeach: () => { push('endLinkedTeach')(); },
        runAutomation: (name) => {push('runAutomation')(name); return Promise.resolve(true);},
        replayDemonstration: (name) => {push('replayDemonstration')(name); return Promise.resolve(true);},
    };
    return bridge;
};

type Live = { name: string; args: unknown[] };

const makeClient = (options: {libraryUnavailable?: boolean} = {}): ProductBackendClient & {
    live: Live[];
    activity: {current: Record<string, unknown>};
} => {
    const live: Live[] = [];
    // The stub mirrors the backend WorkspaceActivity projection: begin/end
    // authoring and takeover mutate what the next workspaceView reports.
    let revision = 1;
    const activity: {current: Record<string, unknown>} = {
        current: {revision, kind: 'idle', humanControl: 'none'},
    };
    const setActivity = (next: Record<string, unknown>): void => {
        revision += 1;
        activity.current = {...next, revision};
    };
    const client = {
        live,
        activity,
    } as unknown as ProductBackendClient & {
        live: Live[];
        activity: {current: Record<string, unknown>};
    };
    const log = (name: string, args: unknown[]): void => {
        live.push({ name, args });
    };
    const defaultWorkspaceView = (): BackendWorkspaceView => {
        const kind = activity.current.kind;
        const humanControl = activity.current.humanControl ?? 'none';
        return {
            workspace: 'ws-1',
            activity: activity.current,
            ...(kind === 'agent'
                ? {
                    activeTask: task({
                        status: 'waiting_for_user',
                        phase: 'interacting',
                        interaction: takeoverCard(humanControl === 'none' ? 'offered' : 'active'),
                    }),
                }
                : {}),
        };
    };
    client.workspaceView = () => {
        log('workspaceView', []);
        return Promise.resolve(defaultWorkspaceView());
    };
    client.listTasks = (): Promise<BackendTaskList> => {
        log('listTasks', []);
        return Promise.resolve({ active: [], history: [] });
    };
    client.startTask = (): Promise<BackendTaskView> => {
        log('startTask', []);
        return Promise.resolve(task());
    };
    client.taskView = (): Promise<BackendTaskView> => Promise.resolve(task());
    client.events = (): Promise<BackendEventsResponse> =>
        Promise.resolve({ events: [], nextSeq: 0, gap: false });
    client.stopTask = (): Promise<BackendTaskView> => Promise.resolve(task());
    client.approve = (): Promise<BackendTaskView> => Promise.resolve(task());
    client.deny = (): Promise<BackendTaskView> => Promise.resolve(task());
    client.answer = (): Promise<BackendTaskView> => Promise.resolve(task());
    client.chooseRecovery = (): Promise<BackendTaskView> => Promise.resolve(task());
    client.beginGuidance = (_taskId, _token, mode): Promise<BackendTaskView> => {
        log('takeover', [mode]);
        if (activity.current.kind === 'agent') {
            setActivity({...activity.current, humanControl: mode});
        }
        return Promise.resolve(task({
            status: 'waiting_for_user',
            phase: 'interacting',
            interaction: takeoverCard('active'),
        }));
    };
    client.returnControl = (_taskId, _token, mode, savedReference): Promise<BackendTaskView> => {
        log('returnControl', [mode, savedReference]);
        if (activity.current.kind === 'agent') {
            setActivity({...activity.current, humanControl: 'none'});
        }
        return Promise.resolve(task({ status: 'running' }));
    };
    client.beginAuthoring = (input): Promise<BackendWorkspaceView> => {
        log('beginAuthoring', [input]);
        setActivity(input.activity === 'teach'
            ? {kind: 'teach', phase: 'setup', humanControl: 'none', teachKind: input.teachKind}
            : {kind: 'annotate', phase: 'active', humanControl: 'none'});
        return Promise.resolve({workspace: 'ws-1', activity: activity.current});
    };
    client.endAuthoring = (outcome): Promise<BackendWorkspaceView> => {
        log('endAuthoring', [outcome]);
        if (activity.current.kind === 'teach' || activity.current.kind === 'annotate') {
            setActivity({kind: 'idle', humanControl: 'none'});
        }
        return Promise.resolve({workspace: 'ws-1', activity: activity.current});
    };
    client.librarySummary = (): Promise<Record<string, unknown>> => {
        log('librarySummary', []);
        if (options.libraryUnavailable) {
            return Promise.reject(fixtureFault('ERR_LIBRARY_UNAVAILABLE', 'unsupported'));
        }
        return Promise.resolve({
            procedures: [{ name: 'Ensure login', health: 'needs_review' }],
        });
    };
    return client;
};

const takeoverCard = (stage: 'offered' | 'active'): Record<string, unknown> => ({
    kind: 'takeover',
    interactionToken: 'tok-2',
    reason: 'captcha requires a human',
    scope: 'workspace',
    stage,
    guidanceModes: ['manual', 'teach', 'annotate'],
    teachKind: 'procedure',
});

const create = (
    client: ProductBackendClient & { live: Live[] },
    bridge: TestBridge,
): ProductControllerHandle => createProductController({
    client,
    workspace: 'ws-1',
    now: () => 10_000,
    authoring: bridge,
});

test('an Agent Activity blocks standalone Teach and Annotate on the client', async () => {
    const client = makeClient();
    client.activity.current = {revision: 2, kind: 'agent', ownerTaskId: 'task-1', phase: 'waiting', humanControl: 'none'};
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.startTeach('procedure', 'sel');
    controller.commands.openAnnotate();
    await settle();

    assert.equal(client.live.some((entry) => entry.name === 'beginAuthoring'), false,
        'no standalone Activity may be requested while an Agent Activity owns the workspace');
    assert.equal(controller.getView().startFault?.owner, 'workspace');
    assert.equal(controller.getView().startFault?.category, 'conflict');
    assert.equal(bridge.log.some((entry) => entry.name === 'beginStructuredTeach'), false,
        'the recorder must not be opened for a blocked activity');
});

test('begin Teach acquires the backend Activity first, then opens the recorder setup', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.startTeach('procedure', 'orders\u0000orders-form');
    await settle();

    assert.deepEqual(
        client.live.find((entry) => entry.name === 'beginAuthoring')?.args,
        [{ activity: 'teach', teachKind: 'procedure' }],
    );
    assert.deepEqual(
        bridge.log.find((entry) => entry.name === 'beginStructuredTeach')?.args,
        ['procedure', 'orders\u0000orders-form'],
        'procedure Teach drives the existing checkpoint recorder',
    );
    const view = controller.getView();
    assert.equal(view.activity.kind, 'teach');
    assert.equal(view.authoring?.teach?.phase, 'setup');
});

test('recovery Teach uses the recorder with the recovery kind; demonstration uses the generic record bridge', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.startTeach('recovery', 'orders\u0000error-dialog');
    await settle();
    assert.deepEqual(
        bridge.log.find((entry) => entry.name === 'beginStructuredTeach')?.args,
        ['recovery', 'orders\u0000error-dialog'],
        'recovery Teach drives the checkpoint recorder with kind recovery',
    );
    assert.deepEqual(
        client.live.find((entry) => entry.name === 'beginAuthoring')?.args,
        [{ activity: 'teach', teachKind: 'recovery' }],
    );
});

test('demonstration uses the generic record bridge, never the checkpoint recorder', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.startTeach('demonstration');
    await settle();

    assert.deepEqual(
        client.live.find((entry) => entry.name === 'beginAuthoring')?.args,
        [{ activity: 'teach', teachKind: 'demonstration' }],
    );
    assert.equal(bridge.log.some((entry) => entry.name === 'startDemonstration'), true,
        'Basic Demonstration uses the generic record.* bridge');
    assert.equal(bridge.log.some((entry) => entry.name === 'beginStructuredTeach'), false,
        'demonstration must never open the checkpoint recorder');

    // No transient fake recording: until the real record.start succeeds the
    // panel must not claim a recording is live.
    assert.equal(controller.getView().authoring?.teach?.phase, 'setup',
        'a just-reserved demonstration is not yet recording');

    // The real backend advances the same WorkspaceActivity when record.start
    // succeeds; the action notice and authoritative activity agree.
    client.activity.current = {
        ...client.activity.current,
        revision: 3,
        phase: 'recording',
    };
    controller.noteAuthoringAction({ type: 'record.start', operation: productSucceeded(null) });
    await settle();
    assert.equal(controller.getView().authoring?.teach?.phase, 'recording',
        'recording state follows the real record.start success notice');
});

test('a failed record.start releases the Activity instead of faking a recording', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.startTeach('demonstration');
    await settle();
    assert.equal(controller.getView().authoring?.teach?.phase, 'setup');

    controller.noteAuthoringAction({
        type: 'record.start',
        operation: productFailed(productFault({
            code: 'ERR_BAD_STATE',
            category: 'precondition',
            message: 'This product action is not valid in the current state.',
            owner: 'authoring',
            retryable: false,
            suggestedActions: [],
        })),
    });
    await settle();
    assert.deepEqual(
        client.live.find((entry) => entry.name === 'endAuthoring')?.args,
        ['discarded'],
        'a start that never began releases the standalone Activity',
    );
    assert.equal(controller.getView().activity.kind, 'idle');
    assert.equal(controller.getView().authoring?.teach, undefined);
});

test('structured save releases the Activity and re-observes the Library', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.startTeach('procedure');
    await settle();
    const librariesBefore = client.live.filter((entry) => entry.name === 'librarySummary').length;

    controller.noteAuthoringAction({
        type: 'checkpoint.record.save',
        operation: productSucceeded(null),
        payload: { kind: 'procedure', name: '查询订单', mappings: [] },
        reply: { saved: true, checkpointId: 'order-query-1', name: '查询订单', stepCount: 3 },
    });
    await settle();

    assert.deepEqual(
        client.live.find((entry) => entry.name === 'endAuthoring')?.args,
        ['saved'],
        'save releases the standalone Activity',
    );
    assert.ok(client.live.filter((entry) => entry.name === 'librarySummary').length > librariesBefore,
        'a saved asset is made visible through the Library seam');
    assert.equal(controller.getView().activity.kind, 'idle');
    assert.equal(controller.getView().authoring?.teach, undefined);
});

test('recorder discard releases the Activity without a Library refresh', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.startTeach('recovery');
    await settle();
    controller.noteAuthoringAction({ type: 'checkpoint.record.cancel', operation: productSucceeded(null) });
    await settle();

    assert.deepEqual(
        client.live.find((entry) => entry.name === 'endAuthoring')?.args,
        ['discarded'],
    );
    assert.equal(controller.getView().activity.kind, 'idle');
});

test('discarding a setup-phase Teach with nothing recorded releases the Activity directly', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.startTeach('procedure');
    await settle();
    assert.equal(controller.getView().authoring?.teach?.phase, 'setup');
    assert.equal(controller.getView().authoring?.teach?.unsavedAsset, false);

    controller.commands.discardTeach();
    await settle();
    assert.deepEqual(
        client.live.find((entry) => entry.name === 'endAuthoring')?.args,
        ['discarded'],
        'the panel must be able to end an owned-but-not-yet-recording activity',
    );
    assert.equal(controller.getView().activity.kind, 'idle');
});

test('Annotate acquires the Activity and opens the existing canvas; observed traffic projects coarse truth', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.openAnnotate();
    await settle();
    assert.deepEqual(
        client.live.find((entry) => entry.name === 'beginAuthoring')?.args,
        [{ activity: 'annotate' }],
    );
    assert.deepEqual(bridge.log.find((entry) => entry.name === 'openAnnotator')?.args, [undefined],
        'the existing Annotator Canvas session is reused');

    controller.noteAuthoringAction({ type: 'entity_rules.annotator.open', operation: productSucceeded(null) });
    controller.noteAuthoringAction({
        type: 'entity_rules.annotator.apply',
        operation: productSucceeded(null),
        payload: { canvasDraft: { profileName: 'orders', entities: [{ id: 'e1' }] } },
    });
    await settle();
    const annotate = controller.getView().authoring?.annotate;
    assert.equal(annotate?.active, true);
    assert.equal(annotate.canvasOpen, true);
    assert.equal(annotate.stage, 'edit');
    assert.equal(annotate.dirty, true, 'apply observed on the canvas is real unsaved state');

    controller.noteAuthoringAction({
        type: 'entity_rules.annotator.save',
        operation: productSucceeded(null),
        // Real canvas-v1 save request carries canvasDraft (no `draft`); the
        // authoritative identity is the reply's profileName.
        payload: {
            canvasDraft: {
                profileName: 'orders-draft',
                entities: [{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }],
            },
            profileName: 'orders-draft',
        },
        reply: { profileName: 'orders-page', artifactRevision: 'r7', saved: true },
    });
    await settle();
    assert.deepEqual(
        client.live.find((entry) => entry.name === 'endAuthoring')?.args,
        ['saved'],
        'standalone Save and Exit finishes the owned activity immediately',
    );
    assert.equal(controller.getView().authoring?.annotate, undefined,
        'the standalone annotate surface leaves authoring after a successful save');
});

test('closing the Annotator canvas keeps its Activity until Close Activity is explicit', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.openAnnotate();
    await settle();
    assert.equal(controller.getView().activity.kind, 'annotate');
    assert.equal(controller.getView().authoring?.annotate?.canvasOpen, true);

    controller.noteAnnotateCanvas(false);
    await settle();
    assert.equal(controller.getView().activity.kind, 'annotate', 'view close must not end the Activity');
    assert.equal(controller.getView().authoring?.annotate?.active, true);
    assert.equal(controller.getView().authoring?.annotate?.canvasOpen, false);
    assert.equal(client.live.some((entry) => entry.name === 'endAuthoring'), false,
        'canvas close is view state only');

    controller.commands.closeAnnotate();
    await settle();
    assert.equal(controller.getView().activity.kind, 'idle');
    assert.deepEqual(client.live.find((entry) => entry.name === 'endAuthoring')?.args, ['discarded']);
});

test('a failed annotator open releases the Activity instead of faking an activity', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    bridge.openResult = false;
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.openAnnotate();
    await settle();
    assert.deepEqual(
        client.live.find((entry) => entry.name === 'endAuthoring')?.args,
        ['discarded'],
    );
    assert.equal(controller.getView().startFault?.owner, 'authoring');
    assert.equal(controller.getView().startFault?.code, 'ERR_ANNOTATOR_UNAVAILABLE');
});

test('a failed Annotator reopen surfaces the same fault without releasing the existing Activity', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.openAnnotate();
    await settle();
    controller.noteAnnotateCanvas(false);
    await settle();
    bridge.openResult = false;

    controller.commands.openAnnotate();
    await settle();

    assert.equal(controller.getView().activity.kind, 'annotate', 'failed Reopen keeps the existing Activity available for retry on the target page');
    assert.equal(controller.getView().authoring?.annotate?.canvasOpen, false);
    assert.equal(controller.getView().startFault?.owner, 'authoring');
    assert.equal(controller.getView().startFault?.code, 'ERR_ANNOTATOR_UNAVAILABLE');
    assert.equal(client.live.some((entry) => entry.name === 'endAuthoring'), false, 'failed Reopen must not discard an existing annotation session');
});

test('a failed Annotator mutation remains a canonical visible ProductOperation without raw Action leakage', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();
    controller.commands.openAnnotate();
    await settle();

    controller.noteAuthoringAction({
        type: 'entity_rules.annotator.check',
        operation: {status: 'pending'},
    });
    assert.equal(controller.getView().authoring?.annotate?.operation?.status, 'pending');

    controller.noteAuthoringAction({
        type: 'entity_rules.annotator.check',
        operation: productFailed(productFault({
            code: 'ERR_BAD_STATE',
            category: 'precondition',
            message: 'This product action is not valid in the current state.',
            owner: 'authoring',
            retryable: false,
            suggestedActions: [],
        })),
        reply: {message: 'RAW_SENTINEL entity_rules.annotator.check blocked by execution owner'},
    });
    await settle();

    const operation = controller.getView().authoring?.annotate?.operation;
    assert.equal(operation?.status, 'failed');
    if (operation?.status !== 'failed') {throw new Error('expected failed authoring operation');}
    assert.equal(operation.fault.category, 'precondition');
    assert.equal(operation.fault.message, 'This product action is not valid in the current state.');
    assert.equal(JSON.stringify(controller.getView()).includes('RAW_SENTINEL'), false);
    assert.equal(JSON.stringify(controller.getView()).includes('entity_rules.annotator.check'), false);
});

test('task-linked takeover Teach reuses the Agent Activity, launches the tool and returns the saved reference to the same task', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    client.activity.current = {revision: 2, kind: 'agent', ownerTaskId: 'task-1', phase: 'waiting', humanControl: 'none'};
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.beginHumanGuidance('teach');
    await settle();
    assert.equal(client.live.some((entry) => entry.name === 'beginAuthoring'), false,
        'linked guidance must never acquire a second standalone Activity');
    await controller.refresh();
    await settle();
    assert.deepEqual(
        bridge.log.find((entry) => entry.name === 'beginStructuredTeach')?.args,
        ['procedure', undefined],
        'the existing checkpoint recorder is started under the Agent Activity',
    );

    controller.noteAuthoringAction({
        type: 'checkpoint.record.save',
        operation: productSucceeded(null),
        payload: { kind: 'procedure', name: '登录表单', mappings: [] },
        reply: { saved: true, checkpointId: 'login-form-1', name: '登录表单', stepCount: 2 },
    });
    await settle();
    assert.equal(client.live.some((entry) => entry.name === 'endAuthoring'), false,
        'linked save must not release the Agent-owned Activity');

    controller.commands.returnControl();
    await settle();
    const returned = client.live.find((entry) => entry.name === 'returnControl');
    assert.deepEqual(returned?.args, ['teach', 'procedure:login-form-1'],
        'return-control carries the stable artifact identity (checkpointId) to the same task');
    assert.equal(bridge.log.some((entry) => entry.name === 'endLinkedTeach'), true,
        'return-control ends the linked authoring activity');
});

test('a reloaded surface adopts the backend recording Activity as live recording', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    bridge.structured = {
        status: 'recording',
        kind: 'procedure',
        stepCount: 4,
        stepSummaries: ['点击查询', '填写单号', '选择日期', '提交'],
        businessAreas: [{ profileName: 'orders', label: '订单页', entityCount: 3, selector: 'orders\u0000orders-form' }],
        selectedSelector: 'orders\u0000orders-form',
    };
    const controller = create(client, bridge);

    // Simulate a second/reloaded content surface while the backend still owns
    // the same workspace-scoped Teach recording Activity.
    client.activity.current = {revision: 7, kind: 'teach', phase: 'recording', humanControl: 'none', teachKind: 'procedure'};
    await controller.refresh();

    const teach = controller.getView().authoring?.teach;
    assert.equal(controller.getView().activity.kind, 'teach', 'the reloaded surface adopts the real Activity');
    assert.equal(teach?.phase, 'recording');
    assert.equal(teach?.interrupted, undefined,
        'backend recording Activity is authoritative across content surfaces');
    assert.equal(teach.review, undefined);
});

test('library unavailability is projected truthfully instead of an empty success', async () => {
    const client = makeClient({ libraryUnavailable: true });
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();
    assert.equal(controller.getView().libraryUnavailable, true);
});

test('Library Run reports start while Replay remains pending until its terminal action event', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.runAutomation('weekly-report');
    await settle();
    assert.deepEqual(bridge.log.find((entry) => entry.name === 'runAutomation')?.args, ['weekly-report']);
    assert.deepEqual(controller.getView().libraryAction, {
        kind: 'automation',
        name: 'weekly-report',
        operation: {status: 'succeeded', value: null},
    });

    controller.commands.replayDemonstration('vendor-onboarding');
    await settle();
    assert.deepEqual(bridge.log.find((entry) => entry.name === 'replayDemonstration')?.args, ['vendor-onboarding']);
    assert.deepEqual(controller.getView().libraryAction, {
        kind: 'demonstration',
        name: 'vendor-onboarding',
        operation: {status: 'pending'},
    });

    controller.noteActionEvent({
        type: 'play.completed',
        workspaceName: 'ws-1',
        payload: {source: 'vendor-onboarding'},
    });
    assert.deepEqual(controller.getView().libraryAction, {
        kind: 'demonstration',
        name: 'vendor-onboarding',
        operation: {status: 'succeeded', value: null},
    });
});

test('Library Replay projects an asynchronous play.failed event instead of leaving a false success', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.replayDemonstration('vendor-onboarding');
    await settle();
    assert.equal(controller.getView().libraryAction?.operation.status, 'pending');

    controller.noteActionEvent({
        type: 'play.failed',
        workspaceName: 'ws-1',
        payload: {
            source: 'vendor-onboarding',
            code: 'ERR_ASSERTION_FAILED',
            message: 'recorded target no longer exists',
        },
    });
    const action = controller.getView().libraryAction;
    assert.equal(action?.operation.status, 'failed');
    if (action?.operation.status !== 'failed') {throw new Error('expected failed Replay operation');}
    assert.equal(action.operation.fault.code, 'ERR_ASSERTION_FAILED');
    assert.equal(action.operation.fault.owner, 'authoring');
    assert.equal(action.operation.fault.message, 'recorded target no longer exists');
});

test('Library Replay preserves a canonical bridge fault in the product operation state', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    Object.assign(bridge, {
        replayDemonstration: (name: string) => {
            bridge.log.push({name: 'replayDemonstration', args: [name]});
            return Promise.reject(fixtureFault('ERR_BAD_ARGS', 'precondition', 'authoring'));
        },
    });
    const controller = create(client, bridge);
    await controller.refresh();

    controller.commands.replayDemonstration('vendor-onboarding');
    await settle();

    const action = controller.getView().libraryAction;
    assert.equal(action?.kind, 'demonstration');
    assert.equal(action?.name, 'vendor-onboarding');
    assert.equal(action?.operation.status, 'failed');
    if (action?.operation.status !== 'failed') {throw new Error('expected failed Replay operation');}
    assert.equal(action.operation.fault.code, 'ERR_BAD_ARGS');
    assert.equal(action.operation.fault.category, 'precondition');
    assert.equal(action.operation.fault.owner, 'authoring');
    assert.equal(action.operation.fault.message, 'fixture product fault');
});

test('the authoring projection never leaks internal ids or recorder selectors into visible summaries', async () => {
    const client = makeClient();
    const bridge = makeBridge();
    bridge.structured = {
        status: 'review',
        kind: 'procedure',
        stepCount: 2,
        stepSummaries: ['点击查询', '填写单号'],
        businessAreas: [{ profileName: 'orders', label: '订单页', entityCount: 3, selector: 'orders\u0000orders-form' }],
    };
    client.activity.current = {revision: 9, kind: 'teach', phase: 'review', humanControl: 'none', teachKind: 'procedure'};
    const controller = create(client, bridge);
    await controller.refresh();

    const teach = controller.getView().authoring?.teach;
    assert.equal(teach?.phase, 'review');
    assert.deepEqual(teach.review?.stepSummaries, ['点击查询', '填写单号'],
        'human-readable labels produced by the existing recorder pass through');
    const serialized = JSON.stringify(controller.getView());
    for (const leak of ['checkpointId', 'stepId', 'sessionId', 'runId', 'entity_rules', 'body.dsl']) {
        assert.equal(serialized.includes(leak), false, `${leak} must never appear in the product projection`);
    }
});
