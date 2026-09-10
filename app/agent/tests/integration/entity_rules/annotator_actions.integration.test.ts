import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {chromium} from 'playwright';
import {createAnnotatorController} from '@rpa/authoring/annotator';
import {createWorkspaceEntityRulesProvider} from '@rpa/executor/rules';
import {createEntityAuthoringControl} from '@rpa/authoring/entity';
import {createDslEntityRulesResolver, linkDsl} from '@rpa/executor/language';
import {parseDsl} from '@rpa/script/syntax';
import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {Action} from '@rpa/shared/action';
import {buildEntityRuleExportIndex, entityRulesArtifactRevision, type WorkflowArtifact, type WorkflowEntityRules} from '@rpa/workflow/artifact';
import {type Workflow} from '@rpa/workflow/storage';
import type {
    AnnotatorCheckReply,
    AnnotatorDraft,
    AnnotatorPickReply,
    AnnotatorProjectionReply,
    AnnotatorSaveReply,
} from '@rpa/shared/annotator';
import {completeRunStepsDeps} from '../../helpers/run_steps_workspace';

const action = (type: string, payload?: Record<string, unknown>): Action => ({
    v: 1,
    id: crypto.randomUUID(),
    type,
    workspaceName: 'ws-1',
    payload,
});

const workflow: Workflow = {
    name: 'ws-1',
    save: (artifact) => artifact,
    get: () => null,
    list: () => [],
    delete: () => false,
};

const invoke = async (
    runtime: ReturnType<typeof createEntityAuthoringControl>,
    type: string,
    payload?: Record<string, unknown>,
    targetWorkflow: Workflow = workflow,
) => await runtime.handle({
    action: action(type, {annotatorProtocol: 'projection-v1', ...(payload ?? {})}),
    workspace: {name: 'ws-1', workflow: targetWorkflow} as never,
});


const invokeCanvas = async (
    runtime: ReturnType<typeof createEntityAuthoringControl>,
    type: string,
    payload?: Record<string, unknown>,
    targetWorkflow: Workflow = workflow,
) => await runtime.handle({
    action: action(type, {annotatorProtocol: 'canvas-v1', ...(payload ?? {})}),
    workspace: {name: 'ws-1', workflow: targetWorkflow} as never,
});



test('annotator protocol routing requires an explicit discriminator', async () => {
    const runtime = createEntityAuthoringControl({
        annotator: createAnnotatorController({runStepsDeps: {} as never}),
    });
    const raw = async (payload: Record<string, unknown>) => await runtime.handle({
        action: action('entity_rules.annotator.open', payload),
        workspace: {name: 'ws-1', workflow} as never,
    });
    await assert.rejects(
        async () => await raw({url: 'https://example.test'}),
        (error: unknown) => error instanceof ActionError
            && error.code === ERROR_CODES.ERR_BAD_ARGS
            && /annotatorProtocol/u.test(error.message),
    );
    await assert.rejects(
        async () => await raw({annotatorProtocol: 'future-v9'}),
        (error: unknown) => error instanceof ActionError
            && error.code === ERROR_CODES.ERR_BAD_ARGS
            && /unsupported annotator protocol/u.test(error.message),
    );
    await assert.rejects(
        async () => await raw({annotatorProtocol: 'projection-v1', url: 'https://example.test'}),
        (error: unknown) => error instanceof ActionError
            && error.code === ERROR_CODES.ERR_BAD_ARGS
            && /unsupported annotator payload fields: url/u.test(error.message),
    );
});

test('annotator requests enter the workspace execution coordinator before page capture', async () => {
    let coordinatorCalls = 0;
    const controller = createAnnotatorController({
        runStepsDeps: {} as never,
        runWorkspaceExecution: async () => {
            coordinatorCalls += 1;
            throw new ActionError(ERROR_CODES.ERR_BAD_STATE, 'workspace is already executing');
        },
    } as never);
    await assert.rejects(
        () => controller.handle({
            action: action('entity_rules.annotator.open', {annotatorProtocol: 'projection-v1'}),
            workspace: {name: 'ws-1', workflow} as never,
        }),
        (error: unknown) => error instanceof ActionError && error.code === ERROR_CODES.ERR_BAD_STATE,
    );
    assert.equal(coordinatorCalls, 1);
});

test('annotator open pick recognize and visualize use one PageSession projection contract', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <main>
            <form id="OrderForm">
              <label for="Buyer">Buyer</label>
              <input id="Buyer" name="buyer">
              <button id="Save" type="submit">Save order</button>
            </form>
          </main>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });

        const opened = await invoke(runtime, 'entity_rules.annotator.open');
        const openPayload = opened.reply.payload as AnnotatorProjectionReply;
        assert.equal(openPayload.projection.schemaVersion, 1);
        assert.equal(openPayload.projection.selection.status, 'none');
        const actionTarget = openPayload.projection.targets.find((target) =>
            target.kind === 'action' && target.geometry.length > 0);
        assert.ok(actionTarget);
        const rect = actionTarget.geometry[0];

        const pickedResult = await invoke(runtime, 'entity_rules.annotator.pick', {
            point: {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2},
        });
        const picked = pickedResult.reply.payload as AnnotatorPickReply;
        assert.equal(picked.picked.status, 'resolved');
        if (picked.picked.status !== 'resolved') {return;}
        assert.equal(picked.projection.selection.status, 'resolved');
        assert.equal(picked.projection.selection.status === 'resolved'
            ? picked.projection.selection.anchor.backendNodeId
            : undefined, picked.picked.anchor.backendNodeId);
        const confirmedAnchor = picked.picked.anchor;

        const recognized = await invoke(runtime, 'entity_rules.annotator.recognize');
        const recognizedPayload = recognized.reply.payload as AnnotatorProjectionReply;
        assert.equal(recognizedPayload.projection.selection.status, 'resolved');
        if (recognizedPayload.projection.selection.status === 'resolved') {
            assert.equal(
                recognizedPayload.projection.selection.anchor.backendNodeId,
                confirmedAnchor.backendNodeId,
            );
        }

        const missing = await invoke(runtime, 'entity_rules.annotator.pick', {
            point: {x: -1000, y: -1000},
        });
        const missingPayload = missing.reply.payload as AnnotatorPickReply;
        assert.equal(missingPayload.picked.status, 'not_found');
        assert.equal(missingPayload.projection.selection.status, 'resolved');

        const visualized = await invoke(runtime, 'entity_rules.annotator.visualize');
        const visualizePayload = visualized.reply.payload as AnnotatorProjectionReply;
        assert.equal(visualizePayload.projection.identity.pageEpoch, picked.projection.identity.pageEpoch);
    } finally {
        await browser.close();
    }
});

test('annotator pick rejects selector-based extension recovery payloads', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent('<button id="Save">Save</button>');
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });

        await assert.rejects(
            async () => await invoke(runtime, 'entity_rules.annotator.pick', {
                point: {x: 1, y: 1},
                selector: '#Save',
            }),
            (error: unknown) => error instanceof ActionError && error.code === ERROR_CODES.ERR_BAD_ARGS,
        );
    } finally {
        await browser.close();
    }
});


const createMemoryWorkflow = (): {workflow: Workflow; profiles: Map<string, WorkflowEntityRules>} => {
    const profiles = new Map<string, WorkflowEntityRules>();
    const memoryWorkflow: Workflow = {
        name: 'ws-1',
        save: (artifact: WorkflowArtifact, options = {}) => {
            if (artifact.kind === 'entity_rules') {
                const existing = profiles.get(artifact.name) ?? null;
                const actualRevision = existing ? entityRulesArtifactRevision(existing) : null;
                if (options.expectedRevision !== undefined && options.expectedRevision !== actualRevision) {
                    throw new ActionError(ERROR_CODES.ERR_CONFLICT, 'memory workflow revision conflict');
                }
                profiles.set(artifact.name, structuredClone(artifact));
            }
            return structuredClone(artifact);
        },
        get: (name, dummy) => dummy.kind === 'entity_rules' ? structuredClone(profiles.get(name) ?? null) : null,
        list: (dummy) => dummy.kind === 'entity_rules'
            ? [...profiles.values()].map((profile) => ({
                kind: 'entity_rules' as const,
                name: profile.name,
                title: profile.name,
                summary: 'entity_rules',
                createdAt: 1,
                updatedAt: 1,
                enabled: true,
            }))
            : [],
        delete: (name, dummy) => dummy.kind === 'entity_rules' && profiles.delete(name),
    };
    return {workflow: memoryWorkflow, profiles};
};

const validDraft = (): AnnotatorDraft => ({
    profileName: 'order-form',
    page: {kind: 'form', urlPattern: '.*'},
    match: {
        version: 2,
        rules: [
            {ruleId: 'form-root', source: 'region', expect: 'unique', match: {kind: 'form', idEquals: 'OrderForm'}},
            {ruleId: 'buyer', source: 'node', expect: 'unique', within: 'form-root', match: {idEquals: 'Buyer'}},
            {ruleId: 'submit', source: 'node', expect: 'unique', within: 'form-root', match: {idEquals: 'Save'}},
        ],
    },
    annotation: {
        version: 2,
        bindings: [
            {ruleId: 'form-root', businessTag: 'order.form'},
            {ruleId: 'buyer', fieldKey: 'buyer'},
            {ruleId: 'submit', actionIntent: 'submit'},
        ],
    },
});

test('annotator check save and reopen share QueryPlan semantics without check-time writes', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <form id="OrderForm">
            <label for="Buyer">Buyer</label>
            <input id="Buyer" name="buyer">
            <button id="Save" type="submit">Save order</button>
          </form>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });
        const memory = createMemoryWorkflow();
        const draft = validDraft();

        const checkedResult = await invoke(runtime, 'entity_rules.annotator.check', {draft}, memory.workflow);
        const checked = checkedResult.reply.payload as AnnotatorCheckReply;
        assert.equal(checked.validation.ok, true);
        assert.equal(checked.validation.domain, 'form');
        assert.equal(memory.profiles.size, 0);
        assert.equal(checked.projection.semanticBindings.some((binding) =>
            binding.annotation.businessTag === 'order.form'), true);

        const savedResult = await invoke(runtime, 'entity_rules.annotator.save', {draft}, memory.workflow);
        const saved = savedResult.reply.payload as AnnotatorSaveReply;
        assert.equal(saved.validation.ok, true);
        assert.equal(memory.profiles.has('order-form'), true);
        assert.equal((saved.profile as WorkflowEntityRules).name, 'order-form');
        assert.deepEqual((saved.profile as WorkflowEntityRules).page, {kind: 'form', urlPattern: '.*'});

        const reopenedResult = await invoke(runtime, 'entity_rules.annotator.open', {
            profileName: 'order-form',
        }, memory.workflow);
        const reopened = reopenedResult.reply.payload as AnnotatorProjectionReply;
        assert.equal(reopened.validation?.ok, true);
        assert.deepEqual((reopened.profile as WorkflowEntityRules).page, {kind: 'form', urlPattern: '.*'});
        assert.equal(reopened.projection.semanticBindings.some((binding) =>
            binding.annotation.fieldKey === 'buyer'), true);
        const submitTarget = reopened.projection.targets.find((target) =>
            target.kind === 'semantic-binding' && target.label === 'submit');
        assert.ok(submitTarget);
        assert.ok(submitTarget.geometry.length > 0);

        const invalid = validDraft();
        invalid.match.rules[0] = {
            ruleId: 'form-root',
            source: 'region',
            expect: 'unique',
            match: {kind: 'form', idEquals: 'MissingForm'},
        };
        const invalidCheckResult = await invoke(runtime, 'entity_rules.annotator.check', {
            draft: invalid,
        }, memory.workflow);
        const invalidCheck = invalidCheckResult.reply.payload as AnnotatorCheckReply;
        assert.equal(invalidCheck.validation.ok, false);
        assert.equal(memory.profiles.get('order-form')?.match.rules[0].match.idEquals, 'OrderForm');

        await assert.rejects(
            async () => await invoke(runtime, 'entity_rules.annotator.save', {draft: invalid}, memory.workflow),
            (error: unknown) => error instanceof ActionError && error.code === ERROR_CODES.ERR_BAD_ARGS,
        );
        assert.equal(memory.profiles.get('order-form')?.match.rules[0].match.idEquals, 'OrderForm');
    } finally {
        await browser.close();
    }
});

test('projection annotator uses artifact revisions to reject stale editor saves', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <form id="OrderForm">
            <label for="Buyer">Buyer</label>
            <input id="Buyer" name="buyer">
            <button id="Save" type="submit">Save order</button>
          </form>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });
        const memory = createMemoryWorkflow();
        await invoke(runtime, 'entity_rules.annotator.save', {draft: validDraft()}, memory.workflow);

        const opened = await invoke(runtime, 'entity_rules.annotator.open', {
            profileName: 'order-form',
        }, memory.workflow);
        const editorRevision = (opened.reply.payload as AnnotatorProjectionReply & {
            artifactRevision?: string | null;
        }).artifactRevision;
        assert.equal(typeof editorRevision, 'string');

        const editorA = validDraft();
        editorA.annotation.bindings[0] = {
            ...editorA.annotation.bindings[0],
            displayName: 'Editor A',
        };
        const editorB = validDraft();
        editorB.annotation.bindings[0] = {
            ...editorB.annotation.bindings[0],
            displayName: 'Editor B',
        };
        const savedA = await invoke(runtime, 'entity_rules.annotator.save', {
            draft: editorA,
            expectedRevision: editorRevision,
        }, memory.workflow);
        const savedARevision = (savedA.reply.payload as AnnotatorSaveReply & {
            artifactRevision?: string;
        }).artifactRevision;
        assert.equal(typeof savedARevision, 'string');
        assert.notEqual(savedARevision, editorRevision);

        await assert.rejects(
            () => invoke(runtime, 'entity_rules.annotator.save', {
                draft: editorB,
                expectedRevision: editorRevision,
            }, memory.workflow),
            (error: unknown) => (error as {code?: string} | null)?.code === ERROR_CODES.ERR_CONFLICT,
        );
        assert.equal(
            memory.profiles.get('order-form')?.annotation.bindings[0].displayName,
            'Editor A',
        );
    } finally {
        await browser.close();
    }
});

test('annotator visualize refreshes live geometry and preserves only exact selection identity', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <form id="OrderForm" style="padding:24px">
            <label for="Buyer">Buyer</label>
            <input id="Buyer" name="buyer">
            <button id="Save" type="submit">Save order</button>
          </form>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });

        const opened = await invoke(runtime, 'entity_rules.annotator.open');
        const initial = opened.reply.payload as AnnotatorProjectionReply;
        const initialTarget = initial.projection.targets.find((target) =>
            target.kind === 'action' && target.label === 'Save order');
        assert.ok(initialTarget?.geometry[0]);
        const initialRect = initialTarget.geometry[0];

        const pickedResult = await invoke(runtime, 'entity_rules.annotator.pick', {
            point: {
                x: initialRect.x + initialRect.width / 2,
                y: initialRect.y + initialRect.height / 2,
            },
        });
        const picked = pickedResult.reply.payload as AnnotatorPickReply;
        assert.equal(picked.picked.status, 'resolved');
        if (picked.picked.status !== 'resolved') {return;}
        const backendNodeId = picked.picked.anchor.backendNodeId;

        await page.locator('#Save').evaluate((element) => {
            (element as HTMLElement).style.marginLeft = '240px';
        });
        const visualizedResult = await invoke(runtime, 'entity_rules.annotator.visualize');
        const visualized = visualizedResult.reply.payload as AnnotatorProjectionReply;
        assert.equal(visualized.projection.identity.pageEpoch, initial.projection.identity.pageEpoch);
        assert.ok(
            visualized.projection.identity.captureRevision > picked.projection.identity.captureRevision,
            'visualize must recapture current geometry',
        );
        assert.equal(visualized.projection.selection.status, 'resolved');
        if (visualized.projection.selection.status === 'resolved') {
            assert.equal(visualized.projection.selection.anchor.backendNodeId, backendNodeId);
        }
        const movedTarget = visualized.projection.targets.find((target) =>
            target.kind === 'action' && target.label === 'Save order');
        assert.ok(movedTarget?.geometry[0]);
        assert.ok(movedTarget.geometry[0].x > initialRect.x + 200);

        await page.locator('#Save').evaluate((element) => {
            element.replaceWith(element.cloneNode(true));
        });
        const replacedResult = await invoke(runtime, 'entity_rules.annotator.visualize');
        const replaced = replacedResult.reply.payload as AnnotatorProjectionReply;
        assert.equal(replaced.projection.identity.pageEpoch, initial.projection.identity.pageEpoch);
        assert.equal(replaced.projection.selection.status, 'stale');
    } finally {
        await browser.close();
    }
});

test('annotator visualize preserves canonical selection across real scroll and page zoom', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <div style="height:300px"></div>
          <form id="OrderForm">
            <label for="Buyer">Buyer</label>
            <input id="Buyer" name="buyer">
            <button id="Save" type="submit">Save order</button>
          </form>
          <div style="height:1800px"></div>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });

        const openedResult = await invoke(runtime, 'entity_rules.annotator.open');
        const opened = openedResult.reply.payload as AnnotatorProjectionReply;
        const initialTarget = opened.projection.targets.find((target) =>
            target.kind === 'action' && target.label === 'Save order');
        assert.ok(initialTarget?.geometry[0]);
        const initialRect = initialTarget.geometry[0];
        const pickedResult = await invoke(runtime, 'entity_rules.annotator.pick', {
            point: {
                x: initialRect.x + initialRect.width / 2,
                y: initialRect.y + initialRect.height / 2,
            },
        });
        const picked = pickedResult.reply.payload as AnnotatorPickReply;
        assert.equal(picked.picked.status, 'resolved');
        if (picked.picked.status !== 'resolved') {return;}
        const backendNodeId = picked.picked.anchor.backendNodeId;

        await page.evaluate(() => window.scrollTo(0, 220));
        const scrolledResult = await invoke(runtime, 'entity_rules.annotator.visualize');
        const scrolled = scrolledResult.reply.payload as AnnotatorProjectionReply;
        const scrolledTarget = scrolled.projection.targets.find((target) =>
            target.kind === 'action' && target.label === 'Save order');
        assert.ok(scrolledTarget?.geometry[0]);
        assert.ok(scrolledTarget.geometry[0].y < initialRect.y - 150);
        assert.equal(scrolled.projection.selection.status, 'resolved');
        if (scrolled.projection.selection.status === 'resolved') {
            assert.equal(scrolled.projection.selection.anchor.backendNodeId, backendNodeId);
        }

        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setPageScaleFactor', {pageScaleFactor: 1.5});
        const scale = await page.evaluate(() => window.visualViewport?.scale ?? 1);
        assert.ok(scale >= 1.4);
        const zoomedResult = await invoke(runtime, 'entity_rules.annotator.visualize');
        const zoomed = zoomedResult.reply.payload as AnnotatorProjectionReply;
        assert.ok(zoomed.projection.identity.captureRevision > scrolled.projection.identity.captureRevision);
        assert.equal(zoomed.projection.identity.pageEpoch, opened.projection.identity.pageEpoch);
        assert.equal(zoomed.projection.selection.status, 'resolved');
        if (zoomed.projection.selection.status === 'resolved') {
            assert.equal(zoomed.projection.selection.anchor.backendNodeId, backendNodeId);
        }
        const zoomedTarget = zoomed.projection.targets.find((target) =>
            target.kind === 'action' && target.label === 'Save order');
        assert.ok(zoomedTarget?.geometry[0]);
        for (const value of Object.values(zoomedTarget.geometry[0])) {
            assert.equal(Number.isFinite(value), true);
        }
    } finally {
        await browser.close();
    }
});

test('annotator apply materializes canonical targets into a valid editable form profile', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <form id="OrderForm">
            <label for="Buyer">Buyer</label>
            <input id="Buyer" name="buyer">
            <button id="Save" type="submit">Save order</button>
          </form>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });

        const opened = await invoke(runtime, 'entity_rules.annotator.open');
        const projection = (opened.reply.payload as AnnotatorProjectionReply).projection;
        const root = projection.targets.find((target) =>
            target.kind === 'structural-root' && target.domain === 'form');
        const field = projection.targets.find((target) => target.kind === 'field' && target.label === 'Buyer');
        const submit = projection.targets.find((target) => target.kind === 'action' && target.label === 'Save order');
        assert.ok(root);
        assert.ok(field);
        assert.ok(submit);

        let draft: AnnotatorDraft = {
            profileName: 'order-form',
            page: {kind: 'form', urlPattern: '/orders'},
            match: {version: 2, rules: []},
            annotation: {version: 2, bindings: []},
        };
        const apply = async (targetId: string, semantic: Record<string, unknown>) => {
            const result = await invoke(runtime, 'entity_rules.annotator.apply', {draft, targetId, semantic});
            const payload = result.reply.payload as {
                draft: AnnotatorDraft;
                validation: {ok: boolean};
                projection: AnnotatorProjectionReply['projection'];
            };
            draft = payload.draft;
            return payload;
        };

        const entity = await apply(root.id, {
            kind: 'entity',
            businessTag: 'order.form',
            displayName: 'Order form',
        });
        assert.equal(entity.validation.ok, true);
        assert.deepEqual(draft.match.rules[0], {
            ruleId: 'entity-order-form',
            source: 'region',
            expect: 'unique',
            match: {kind: 'form', idEquals: 'OrderForm'},
        });
        assert.equal(draft.annotation.bindings[0].businessTag, 'order.form');

        const fieldResult = await apply(field.id, {kind: 'field', fieldKey: 'buyer'});
        assert.equal(fieldResult.validation.ok, true);
        const fieldRule = draft.match.rules.find((rule) => rule.ruleId === 'field-buyer');
        assert.deepEqual(fieldRule, {
            ruleId: 'field-buyer',
            source: 'node',
            expect: 'unique',
            within: 'entity-order-form',
            match: {idEquals: 'Buyer'},
        });
        assert.equal(
            draft.annotation.bindings.find((binding) => binding.ruleId === 'field-buyer')?.fieldKey,
            'buyer',
        );

        const actionResult = await apply(submit.id, {kind: 'action', actionIntent: 'submit'});
        assert.equal(actionResult.validation.ok, true);
        assert.equal(
            draft.annotation.bindings.find((binding) => binding.ruleId === 'action-submit')?.actionIntent,
            'submit',
        );
        assert.equal(actionResult.projection.semanticBindings.some((binding) =>
            binding.annotation.actionIntent === 'submit'), true);
    } finally {
        await browser.close();
    }
});

test('annotator apply materializes table columns primary keys and row actions', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <table id="Orders">
            <thead><tr><th>Order ID</th><th>Action</th></tr></thead>
            <tbody>
              <tr><td>A-1</td><td><button>Approve</button></td></tr>
              <tr><td>A-2</td><td><button>Approve</button></td></tr>
            </tbody>
          </table>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });
        const opened = await invoke(runtime, 'entity_rules.annotator.open');
        const projection = (opened.reply.payload as AnnotatorProjectionReply).projection;
        const root = projection.targets.find((target) =>
            target.kind === 'structural-root' && target.domain === 'table');
        const idColumn = projection.targets.find((target) => target.kind === 'column' && target.label === 'Order ID');
        const approve = projection.targets.find((target) =>
            target.kind === 'action' && target.domain === 'table' && target.label === 'Approve');
        assert.ok(root);
        assert.ok(idColumn);
        assert.ok(approve);

        let draft: AnnotatorDraft = {
            profileName: 'orders-table',
            page: {kind: 'table', urlPattern: '/orders'},
            match: {version: 2, rules: []},
            annotation: {version: 2, bindings: []},
        };
        const apply = async (targetId: string, semantic: Record<string, unknown>) => {
            const result = await invoke(runtime, 'entity_rules.annotator.apply', {draft, targetId, semantic});
            const payload = result.reply.payload as {draft: AnnotatorDraft; validation: {ok: boolean}};
            draft = payload.draft;
            assert.equal(payload.validation.ok, true);
        };
        await apply(root.id, {kind: 'entity', businessTag: 'orders.table'});
        await apply(idColumn.id, {kind: 'column', fieldKey: 'orderId'});
        await apply(idColumn.id, {kind: 'primary-key', fieldKey: 'orderId'});
        await apply(approve.id, {kind: 'table-action', actionIntent: 'approve'});

        const rootBinding = draft.annotation.bindings.find((binding) =>
            binding.ruleId === 'entity-orders-table');
        assert.equal(rootBinding?.entityKey, 'ordersTable');
        assert.deepEqual(rootBinding?.primaryKey, {
            fieldKey: 'orderId',
            columns: ['Order ID'],
            source: 'annotation',
        });
        const columns = rootBinding?.columns as Array<Record<string, unknown>>;
        assert.equal(columns.find((column) => column.fieldKey === 'orderId')?.name, 'Order ID');
        assert.deepEqual(
            columns.find((column) => column.name === 'Action')?.actions,
            [{actionIntent: 'approve', text: 'Approve'}],
        );
    } finally {
        await browser.close();
    }
});

test('annotator apply creates a generic entity rule from confirmed canonical selection', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <dialog id="ConfirmDialog" open style="width:300px;height:160px">
            <h2>Confirm order</h2>
            <button>Confirm</button>
          </dialog>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });
        const rect = await page.locator('#ConfirmDialog').boundingBox();
        assert.ok(rect);
        const picked = await invoke(runtime, 'entity_rules.annotator.pick', {
            point: {x: rect.x + 4, y: rect.y + 4},
        });
        const projection = (picked.reply.payload as AnnotatorPickReply).projection;
        const selected = projection.targets.find((target) => target.id === 'selection:confirmed');
        assert.ok(selected);
        const draft: AnnotatorDraft = {
            profileName: 'confirm-dialog',
            page: {kind: 'dialog', urlPattern: '/confirm'},
            match: {version: 2, rules: []},
            annotation: {version: 2, bindings: []},
        };
        const result = await invoke(runtime, 'entity_rules.annotator.apply', {
            draft,
            targetId: selected.id,
            semantic: {kind: 'entity', entityKind: 'dialog', businessTag: 'order.confirm'},
        });
        const payload = result.reply.payload as {draft: AnnotatorDraft; validation: {ok: boolean}};
        assert.equal(payload.validation.ok, true);
        assert.deepEqual(payload.draft.match.rules[0], {
            ruleId: 'entity-confirm-dialog',
            source: 'node',
            expect: 'unique',
            match: {kind: 'dialog', idEquals: 'ConfirmDialog'},
        });
        assert.equal(payload.draft.annotation.bindings[0]?.entityKey, 'orderConfirm');
    } finally {
        await browser.close();
    }
});

test('annotator apply rejects unknown or structurally invalid semantic payloads', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent('<form id="OrderForm"><label for="Buyer">Buyer</label><input id="Buyer"><button id="Save">Save</button></form>');
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({annotator: createAnnotatorController({runStepsDeps: deps})});
        const opened = await invoke(runtime, 'entity_rules.annotator.open');
        const target = (opened.reply.payload as AnnotatorProjectionReply).projection.targets.find((item) =>
            item.kind === 'structural-root' && item.domain === 'form');
        assert.ok(target);
        const draft: AnnotatorDraft = {
            profileName: 'order-form',
            match: {version: 2, rules: []},
            annotation: {version: 2, bindings: []},
        };
        await assert.rejects(
            async () => await invoke(runtime, 'entity_rules.annotator.apply', {
                draft,
                targetId: target.id,
                semantic: {kind: 'unknown', businessTag: 'order.form'},
            }),
            (error: unknown) => error instanceof ActionError && error.code === ERROR_CODES.ERR_BAD_ARGS,
        );
        await assert.rejects(
            async () => await invoke(runtime, 'entity_rules.annotator.apply', {
                draft,
                targetId: target.id,
                semantic: {kind: 'entity', businessTag: 'order.form', selector: '#OrderForm'},
            }),
            (error: unknown) => error instanceof ActionError && error.code === ERROR_CODES.ERR_BAD_ARGS,
        );
    } finally {
        await browser.close();
    }
});

test('legacy canvas annotator protocol is adapted to the V2 PageSession and QueryPlan runtime', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <form id="OrderForm">
            <label>订单编号<input class="ant-input"></label>
            <label>采购人<input class="ant-input"></label>
            <button id="Save" type="submit">Save order</button>
          </form>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });
        const memory = createMemoryWorkflow();

        const opened = await invokeCanvas(runtime, 'entity_rules.annotator.open', {
            workspaceName: 'ws-1',
            tabName: 'tab-1',
            url: page.url(),
        }, memory.workflow);
        const openPayload = opened.reply.payload as {
            workspaceName: string;
            tabName: string;
            canvasDraft: unknown;
            visualTargetRefs: unknown[];
        };
        assert.equal(openPayload.workspaceName, 'ws-1');
        assert.equal(openPayload.tabName, 'tab-1');
        assert.equal(openPayload.canvasDraft, null);

        const button = await page.locator('#Save').boundingBox();
        assert.ok(button);
        const picked = await invokeCanvas(runtime, 'entity_rules.annotator.pick', {
            purpose: 'entity',
            fingerprint: {
                point: {x: button.x + button.width / 2, y: button.y + button.height / 2},
                selectorCandidates: ['#Save'],
                tagName: 'button',
                classTokens: [],
                rect: button,
                ancestors: [],
            },
        }, memory.workflow);
        const pickPayload = picked.reply.payload as {candidateChain: Array<{
            level?: unknown;
            entityRef?: unknown;
            proposedTargets?: unknown[];
        }>};
        assert.ok(pickPayload.candidateChain.length > 0);
        assert.ok(pickPayload.candidateChain.every((candidate) =>
            candidate.level === 'region'
            && Boolean(candidate.entityRef)
            && candidate.proposedTargets?.some((target) =>
                target && typeof target === 'object' && Object.keys(target).length > 0),
        ));

        const entityCandidate = pickPayload.candidateChain.at(-1) as {
            entityRef: {kind: 'form'};
            proposedTargets: Array<Record<string, unknown>>;
            text?: string;
        };
        const scopedDraft = {
            version: 1,
            profileName: 'order-form',
            page: {kind: 'form'},
            entities: [{
                id: 'e0',
                source: 'region',
                kind: 'form',
                name: entityCandidate.text || 'Order form',
                businessTag: 'order.form',
                target: entityCandidate.proposedTargets[0],
                expect: 'unique',
                annotations: [],
                columns: [],
                origin: 'manual',
            }],
            preserved: {},
        };
        const recognized = await invokeCanvas(runtime, 'entity_rules.annotator.recognize', {
            canvasDraft: scopedDraft,
        }, memory.workflow);
        const recognizedDraft = (recognized.reply.payload as {canvasDraft: {
            entities: Array<{annotations: Array<{name: string; target: Record<string, unknown>}>}>;
        }}).canvasDraft;
        assert.ok(recognizedDraft.entities[0].annotations.length > 0);
        const orderNumber = recognizedDraft.entities[0].annotations.find((annotation) => annotation.name === '订单编号');
        assert.ok(orderNumber);
        assert.equal(orderNumber.target.roleEquals, 'textbox');
        assert.equal(orderNumber.target.textContains, '订单编号');
        assert.equal(orderNumber.target.classContains, undefined);
        const v2TargetId = orderNumber.target.v2TargetId;
        assert.equal(typeof v2TargetId, 'string');
        orderNumber.target = {classContains: 'ant-input', v2TargetId};

        const checked = await invokeCanvas(runtime, 'entity_rules.annotator.check', {
            canvasDraft: recognizedDraft,
        }, memory.workflow);
        assert.equal((checked.reply.payload as {stale: boolean}).stale, false);

        await assert.rejects(
            async () => await invokeCanvas(runtime, 'entity_rules.annotator.save', {
                canvasDraft: recognizedDraft,
                profileName: 'order-form',
                expectedRevision: 'sha256:nonexistent',
            }, memory.workflow),
            (error: unknown) => error instanceof ActionError && error.code === ERROR_CODES.ERR_CONFLICT,
        );
        assert.equal(memory.profiles.has('order-form'), false);

        const saved = await invokeCanvas(runtime, 'entity_rules.annotator.save', {
            canvasDraft: recognizedDraft,
            profileName: 'order-form',
            expectedRevision: null,
        }, memory.workflow);
        assert.equal((saved.reply.payload as {saved: boolean}).saved, true);
        assert.equal(memory.profiles.has('order-form'), true);

        const discovered = await invokeCanvas(runtime, 'entity_rules.annotator.open', {
            workspaceName: 'ws-1',
            tabName: 'tab-1',
            url: page.url(),
        }, memory.workflow);
        const discoveredPayload = discovered.reply.payload as {
            profileName: string | null;
            canvasDraft: unknown;
            artifactRevision: string | null;
            availableProfiles: Array<{profileName: string; label: string}>;
            suggestedProfileName: string;
        };
        assert.equal(discoveredPayload.profileName, null);
        assert.equal(discoveredPayload.canvasDraft, null);
        assert.equal(discoveredPayload.artifactRevision, null);
        assert.deepEqual(discoveredPayload.availableProfiles.map((item) => item.profileName), ['order-form']);
        assert.notEqual(discoveredPayload.suggestedProfileName, 'order-form');

        const explicitlyOpened = await invokeCanvas(runtime, 'entity_rules.annotator.open', {
            workspaceName: 'ws-1',
            tabName: 'tab-1',
            url: page.url(),
            profileName: 'order-form',
        }, memory.workflow);
        const explicitlyOpenedPayload = explicitlyOpened.reply.payload as {
            profileName: string | null;
            canvasDraft: unknown;
            artifactRevision: string | null;
        };
        assert.equal(explicitlyOpenedPayload.profileName, 'order-form');
        assert.ok(explicitlyOpenedPayload.canvasDraft);
        assert.ok(explicitlyOpenedPayload.artifactRevision);
        assert.match(explicitlyOpenedPayload.artifactRevision, /^sha256:[0-9a-f]{64}$/u);

        const editorRevision = explicitlyOpenedPayload.artifactRevision;
        const editorADraft = structuredClone(explicitlyOpenedPayload.canvasDraft) as {
            entities: Array<{name: string}>;
        };
        const editorBDraft = structuredClone(explicitlyOpenedPayload.canvasDraft) as {
            entities: Array<{name: string}>;
        };
        editorADraft.entities[0].name = 'Editor A';
        editorBDraft.entities[0].name = 'Editor B';
        const savedByA = await invokeCanvas(runtime, 'entity_rules.annotator.save', {
            canvasDraft: editorADraft,
            profileName: 'order-form',
            expectedRevision: editorRevision,
        }, memory.workflow);
        const savedByARevision = (savedByA.reply.payload as {artifactRevision: string}).artifactRevision;
        assert.match(savedByARevision, /^sha256:[0-9a-f]{64}$/u);
        assert.notEqual(savedByARevision, editorRevision);

        await assert.rejects(
            async () => await invokeCanvas(runtime, 'entity_rules.annotator.save', {
                canvasDraft: editorBDraft,
                profileName: 'order-form',
                expectedRevision: editorRevision,
            }, memory.workflow),
            (error: unknown) => error instanceof ActionError && error.code === ERROR_CODES.ERR_CONFLICT,
        );
        const rootBinding = memory.profiles.get('order-form')?.annotation.bindings
            .find((binding) => binding.businessTag === 'order.form');
        assert.equal(rootBinding?.displayName, 'Editor A');
    } finally {
        await browser.close();
    }
});

test('table module annotation keeps filter controls in the shared business scope', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 1200, height: 800}});
        await page.setContent(`
          <section class="ant-card-body">
            <form class="ant-form ant-form-horizontal">
              <div class="ant-form-item">
                <label title="订单编号">订单编号</label>
                <input class="ant-input" placeholder="订单编号">
              </div>
              <div class="ant-form-item">
                <label title="商品名称">商品名称</label>
                <input class="ant-input" placeholder="商品名称">
              </div>
              <button type="button" class="ant-btn ant-btn-primary">查询</button>
              <button type="button" class="ant-btn">下 载</button>
            </form>
            <div class="ant-table-wrapper">
              <table>
                <thead><tr><th>订单编号</th><th>商品名称</th><th>操作</th></tr></thead>
                <tbody>
                  <tr><td>SO-001</td><td><a href="#product-1">测试商品</a></td><td><a href="#ship-1">确认发货</a></td></tr>
                  <tr><td>SO-002</td><td><a href="#product-2">另一商品</a></td><td><a href="#ship-2">确认发货</a></td></tr>
                </tbody>
              </table>
              <ul class="ant-pagination"><li title="下一页">下一页</li></ul>
            </div>
          </section>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });
        const memory = createMemoryWorkflow();
        const header = await page.getByRole('columnheader', {name: '订单编号'}).boundingBox();
        assert.ok(header);

        const picked = await invokeCanvas(runtime, 'entity_rules.annotator.pick', {
            purpose: 'entity',
            fingerprint: {
                point: {x: header.x + header.width / 2, y: header.y + header.height / 2},
                selectorCandidates: ['th'],
                tagName: 'th',
                classTokens: [],
                rect: header,
                ancestors: [],
            },
        }, memory.workflow);
        const candidates = (picked.reply.payload as {candidateChain: Array<{
            entityRef?: {kind?: string};
            proposedTargets?: Array<Record<string, unknown>>;
            text?: string;
        }>}).candidateChain;
        const tableCandidate = candidates.find((candidate) => candidate.entityRef?.kind === 'table');
        assert.ok(tableCandidate?.proposedTargets?.[0]);

        const scopedDraft = {
            version: 1,
            profileName: 'orders-module',
            page: {kind: 'table'},
            entities: [{
                id: 'e0',
                source: 'region',
                kind: 'table',
                name: tableCandidate.text || '订单列表',
                businessTag: 'orders.table',
                entityKey: 'orders',
                target: tableCandidate.proposedTargets[0],
                expect: 'unique',
                annotations: [],
                columns: [],
                origin: 'manual',
            }],
            preserved: {},
        };
        const recognized = await invokeCanvas(runtime, 'entity_rules.annotator.recognize', {
            canvasDraft: scopedDraft,
        }, memory.workflow);
        const canvasDraft = (recognized.reply.payload as {canvasDraft: {
            entities: Array<{
                annotations: Array<{id: string; type: string; name?: string; businessKey: string; target: Record<string, unknown>}>;
                columns: Array<{id: string; name?: string; kind?: string; actions: Array<{id: string; text?: string; actionIntent: string; target: Record<string, unknown>}>}>;
            }>;
        }}).canvasDraft;
        const entity = canvasDraft.entities[0];
        assert.deepEqual(entity.annotations.map((item) => [item.type, item.name]), [
            ['field', '订单编号'],
            ['field', '商品名称'],
            ['action', '查询'],
            ['action', '下载'],
        ]);
        assert.deepEqual(entity.columns.map((column) => column.name), ['订单编号', '商品名称', '操作']);
        assert.equal(entity.columns[1].kind, 'text');
        assert.equal(entity.columns[2].kind, 'action_column');
        assert.deepEqual(entity.columns[2].actions.map((action) => [action.text, action.actionIntent]), [
            ['确认发货', 'confirmShipment'],
        ]);
        assert.equal(entity.columns[2].actions[0].target.idEquals, undefined);
        assert.equal(entity.columns[2].actions[0].target.roleEquals, 'link');
        assert.equal(entity.columns[2].actions[0].target.textContains, '确认发货');
        assert.equal(entity.annotations[0].target.placeholderEquals, '订单编号');
        assert.equal(entity.annotations[0].target.classContains, undefined);

        const checked = await invokeCanvas(runtime, 'entity_rules.annotator.check', {canvasDraft}, memory.workflow);
        const checkPayload = checked.reply.payload as {
            stale: boolean;
            results: Array<{canvasAnnotationId: string; status: string; expected: string}>;
        };
        assert.equal(checkPayload.stale, false);
        assert.equal(checkPayload.results.every((result) => result.status === 'unique'), true);
        assert.equal(checkPayload.results.some((result) => result.canvasAnnotationId === 'entity:e0'), true);
        assert.equal(checkPayload.results.some((result) => result.canvasAnnotationId === 'e0_pgpage'), true);
        assert.equal(checkPayload.results.find((result) => result.canvasAnnotationId === entity.annotations[2].id)?.expected, 'unique');
        assert.equal(checkPayload.results.find((result) => result.canvasAnnotationId === entity.columns[2].actions[0].id)?.expected, 'one_or_more');

        const saved = await invokeCanvas(runtime, 'entity_rules.annotator.save', {
            canvasDraft,
            profileName: 'orders-module',
            expectedRevision: null,
        }, memory.workflow);
        assert.equal((saved.reply.payload as {saved: boolean}).saved, true);
        const profile = memory.profiles.get('orders-module');
        assert.ok(profile);
        assert.equal(profile.annotation.bindings.find((binding) => binding.businessTag === 'orders.table')?.entityKey, 'orders');
        const orderFieldRule = profile.match.rules.find((rule) => rule.match.placeholderEquals === '订单编号');
        assert.ok(orderFieldRule?.within?.endsWith('-scope'));
        assert.equal(profile.annotation.bindings.some((binding) =>
            binding.fieldKey === '订单编号' && binding.fieldRole === 'filter'), true);
        assert.equal(profile.annotation.bindings.some((binding) =>
            binding.actionIntent === 'search' && binding.actionRole === 'module'), true);
        assert.equal(profile.annotation.bindings.some((binding) =>
            binding.actionIntent === 'download' && binding.actionRole === 'module'), true);
        assert.equal(profile.annotation.bindings.some((binding) =>
            binding.actionIntent === 'confirmShipment'
            && binding.actionRole === 'row'
            && binding.columnFieldKey === '操作'), true);
        const rowActionRule = profile.match.rules.find((rule) =>
            rule.match.textContains === '确认发货');
        assert.equal(rowActionRule?.expect, 'one_or_more');
        assert.equal(rowActionRule?.match.idEquals, undefined);
        const reopened = await invokeCanvas(runtime, 'entity_rules.annotator.open', {
            profileName: 'orders-module',
        }, memory.workflow);
        const reopenedDraft = (reopened.reply.payload as {canvasDraft: {entities: Array<{entityKey?: string}>}}).canvasDraft;
        assert.equal(reopenedDraft.entities[0]?.entityKey, 'orders');
    } finally {
        await browser.close();
    }
});

test('canvas-v1 save persists effect reversibility into V2 bindings export index and DSL link', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 1200, height: 800}});
        await page.setContent(`
          <section class="ant-card-body">
            <form class="ant-form ant-form-horizontal">
              <div class="ant-form-item">
                <label title="订单编号">订单编号</label>
                <input class="ant-input" placeholder="订单编号">
              </div>
              <div class="ant-form-item">
                <label title="商品名称">商品名称</label>
                <input class="ant-input" placeholder="商品名称">
              </div>
              <button type="button" class="ant-btn ant-btn-primary">查询</button>
              <button type="button" class="ant-btn">下 载</button>
            </form>
            <div class="ant-table-wrapper">
              <table>
                <thead><tr><th>订单编号</th><th>商品名称</th><th>操作</th></tr></thead>
                <tbody>
                  <tr><td>SO-001</td><td><a href="#product-1">测试商品</a></td><td><a href="#ship-1">确认发货</a></td></tr>
                  <tr><td>SO-002</td><td><a href="#product-2">另一商品</a></td><td><a href="#ship-2">确认发货</a></td></tr>
                </tbody>
              </table>
              <ul class="ant-pagination"><li title="下一页">下一页</li></ul>
            </div>
          </section>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });
        const memory = createMemoryWorkflow();
        const header = await page.getByRole('columnheader', {name: '订单编号'}).boundingBox();
        assert.ok(header);

        const picked = await invokeCanvas(runtime, 'entity_rules.annotator.pick', {
            purpose: 'entity',
            fingerprint: {
                point: {x: header.x + header.width / 2, y: header.y + header.height / 2},
                selectorCandidates: ['th'],
                tagName: 'th',
                classTokens: [],
                rect: header,
                ancestors: [],
            },
        }, memory.workflow);
        const candidates = (picked.reply.payload as {candidateChain: Array<{
            entityRef?: {kind?: string};
            proposedTargets?: Array<Record<string, unknown>>;
            text?: string;
        }>}).candidateChain;
        const tableCandidate = candidates.find((candidate) => candidate.entityRef?.kind === 'table');
        assert.ok(tableCandidate?.proposedTargets?.[0]);

        const scopedDraft = {
            version: 1,
            profileName: 'orders-module',
            page: {kind: 'table'},
            entities: [{
                id: 'e0',
                source: 'region',
                kind: 'table',
                name: tableCandidate.text || '订单列表',
                businessTag: 'orders.table',
                entityKey: 'orders',
                target: tableCandidate.proposedTargets[0],
                expect: 'unique',
                annotations: [],
                columns: [],
                origin: 'manual',
            }],
            preserved: {},
        };
        const recognized = await invokeCanvas(runtime, 'entity_rules.annotator.recognize', {
            canvasDraft: scopedDraft,
        }, memory.workflow);
        const canvasDraft = (recognized.reply.payload as {canvasDraft: {
            entities: Array<{
                id: string;
                name?: string;
                annotations: Array<{id: string; type: string; name?: string; businessKey: string; target: Record<string, unknown>; effect?: {reversibility: string}}>;
                columns: Array<{id: string; name?: string; fieldKey: string; actions: Array<{id: string; text?: string; actionIntent: string; target: Record<string, unknown>; effect?: {reversibility: string}}>}>;
            }>;
        }}).canvasDraft;
        const entity = canvasDraft.entities[0];
        const orderNumber = entity.annotations.find((item) => item.type === 'field' && item.name === '订单编号');
        const productName = entity.annotations.find((item) => item.type === 'field' && item.name === '商品名称');
        const search = entity.annotations.find((item) => item.type === 'action' && item.name === '查询');
        const download = entity.annotations.find((item) => item.type === 'action' && item.name === '下载');
        assert.ok(orderNumber && productName && search && download);
        orderNumber.businessKey = 'orderNo';
        orderNumber.effect = {reversibility: 'reversible'};
        productName.businessKey = 'productName';
        search.effect = {reversibility: 'irreversible'};
        const orderNoColumn = entity.columns.find((column) => column.name === '订单编号');
        const productNameColumn = entity.columns.find((column) => column.name === '商品名称');
        const actionColumn = entity.columns.find((column) => column.name === '操作');
        assert.ok(orderNoColumn && productNameColumn && actionColumn);
        orderNoColumn.fieldKey = 'orderNo';
        productNameColumn.fieldKey = 'productName';
        actionColumn.fieldKey = 'actions';
        assert.ok(actionColumn.actions[0]);
        actionColumn.actions[0].effect = {reversibility: 'compensatable'};
        (entity as {primaryKey?: unknown}).primaryKey = {fieldKey: 'orderNo', columns: ['订单编号']};

        const saved = await invokeCanvas(runtime, 'entity_rules.annotator.save', {
            canvasDraft,
            profileName: 'orders-module',
            expectedRevision: null,
        }, memory.workflow);
        assert.equal((saved.reply.payload as {saved: boolean}).saved, true);
        const persisted = memory.profiles.get('orders-module');
        assert.ok(persisted);

        assert.deepEqual(persisted.annotation.bindings.find((binding) => binding.fieldKey === 'orderNo')?.effect, {reversibility: 'reversible'});
        assert.equal(persisted.annotation.bindings.find((binding) => binding.fieldKey === 'productName')?.effect, undefined);
        assert.deepEqual(persisted.annotation.bindings.find((binding) => binding.actionIntent === 'search')?.effect, {reversibility: 'irreversible'});
        assert.equal(persisted.annotation.bindings.find((binding) => binding.actionIntent === 'download')?.effect, undefined);
        assert.deepEqual(persisted.annotation.bindings.find((binding) =>
            binding.actionIntent === 'confirmShipment' && binding.actionRole === 'row')?.effect, {reversibility: 'compensatable'});
        const rootBinding = persisted.annotation.bindings.find((binding) => binding.businessTag === 'orders.table');
        const columnActions = (rootBinding?.columns as Array<{actions?: Array<Record<string, unknown>>}> | undefined)
            ?.find((column) => (column.actions?.length ?? 0) > 0)?.actions ?? [];
        assert.equal(columnActions[0]?.effect, undefined, 'row action effect has one canonical binding owner');
        const legacyCanvas = rootBinding?.legacyCanvas as {
            entities?: Array<{
                annotations?: Array<{businessKey?: string; effect?: {reversibility: string}}>;
                columns?: Array<{actions?: Array<{actionIntent?: string; effect?: {reversibility: string}}>}>;
            }>;
        } | undefined;
        const legacyEntity = legacyCanvas?.entities?.[0];
        const legacySearch = legacyEntity?.annotations?.find((item) => item.businessKey === 'search');
        const legacyRowAction = legacyEntity?.columns?.flatMap((column) => column.actions ?? [])
            .find((action) => action.actionIntent === 'confirmShipment');
        assert.equal(legacySearch?.effect, undefined, 'legacyCanvas is presentation metadata, not a safety owner');
        assert.equal(legacyRowAction?.effect, undefined, 'legacyCanvas row actions do not duplicate canonical safety metadata');
        assert.equal(persisted.annotation.bindings.find((binding) => binding.paginationRole === 'next')?.effect, undefined);

        // Simulate an old/stale artifact whose authoring sidecar disagrees with
        // the canonical member bindings. Reopen must ignore the sidecar's
        // safety values and rehydrate from the same export used by runtime.
        if (legacySearch) {legacySearch.effect = {reversibility: 'reversible'};}
        if (legacyRowAction) {legacyRowAction.effect = {reversibility: 'unknown'};}

        const reopened = await invokeCanvas(runtime, 'entity_rules.annotator.open', {
            profileName: 'orders-module',
        }, memory.workflow);
        const reopenedCanvas = (reopened.reply.payload as {canvasDraft: {
            entities: Array<{
                annotations: Array<{businessKey: string; effect?: {reversibility: string}}>;
                columns: Array<{actions: Array<{effect?: {reversibility: string}}>}>;
            }>;
        }}).canvasDraft;
        assert.deepEqual(reopenedCanvas.entities[0].annotations.find((item) => item.businessKey === 'orderNo')?.effect, {reversibility: 'reversible'});
        assert.deepEqual(reopenedCanvas.entities[0].annotations.find((item) => item.businessKey === 'search')?.effect, {reversibility: 'irreversible'});
        assert.deepEqual(
            reopenedCanvas.entities[0].columns.flatMap((column) => column.actions)
                .find((action) => action.effect?.reversibility === 'compensatable')?.effect,
            {reversibility: 'compensatable'},
        );
        // Restore the deliberately corrupted authoring sidecar before the
        // existing revision/CAS assertions below. The corruption above is a
        // read-path compatibility fixture, not a second committed revision.
        if (legacySearch) {delete legacySearch.effect;}
        if (legacyRowAction) {delete legacyRowAction.effect;}

        const exportIndex = buildEntityRuleExportIndex(persisted);
        assert.equal(exportIndex.diagnostics.length, 0);
        assert.ok(exportIndex.index);
        const exported = exportIndex.index.entities[0];
        assert.equal(exported.entityKey, 'orders');
        assert.deepEqual(exported.fields.find((item) => item.fieldKey === 'orderNo')?.effect, {reversibility: 'reversible'});
        assert.equal(exported.fields.find((item) => item.fieldKey === 'productName')?.effect, undefined);
        assert.deepEqual(exported.actions.find((item) => item.actionIntent === 'search')?.effect, {reversibility: 'irreversible'});
        assert.equal(exported.actions.find((item) => item.actionIntent === 'download')?.effect, undefined);
        assert.deepEqual(exported.rowActions.find((item) => item.actionIntent === 'confirmShipment')?.effect, {reversibility: 'compensatable'});

        const resolver = createDslEntityRulesResolver(createWorkspaceEntityRulesProvider(memory.workflow));
        const linked = linkDsl(parseDsl(`
use entity_rules "orders-module" as orders
fill orders.orders.orderNo with input.orderNo
click orders.orders.search
click orders.orders.download
click orders.orders.row(input.orderNo).confirmShipment
let rows = query orders.orders.currentRows
`), resolver);
        assert.deepEqual(linked.diagnostics, []);
        assert.deepEqual((linked.program.body[0] as {effect?: unknown}).effect, {
            reversibility: 'reversible',
            source: {
                kind: 'entity_rules',
                profileName: 'orders-module',
                entityKey: 'orders',
                entityLabel: exported.label,
                memberKind: 'field',
                member: 'orderNo',
            },
        });
        assert.deepEqual((linked.program.body[1] as {effect?: unknown}).effect, {
            reversibility: 'irreversible',
            source: {
                kind: 'entity_rules',
                profileName: 'orders-module',
                entityKey: 'orders',
                entityLabel: exported.label,
                memberKind: 'action',
                member: 'search',
            },
        });
        assert.deepEqual((linked.program.body[2] as {effect?: unknown}).effect, {
            reversibility: 'unknown',
            source: {
                kind: 'entity_rules',
                profileName: 'orders-module',
                entityKey: 'orders',
                entityLabel: exported.label,
                memberKind: 'action',
                member: 'download',
            },
        });
        assert.deepEqual((linked.program.body[3] as {effect?: unknown}).effect, {
            reversibility: 'compensatable',
            source: {
                kind: 'entity_rules',
                profileName: 'orders-module',
                entityKey: 'orders',
                entityLabel: exported.label,
                memberKind: 'rowAction',
                member: 'confirmShipment',
            },
        });
        assert.equal((linked.program.body[4] as {effect?: unknown}).effect, undefined);

        const firstRevision = (saved.reply.payload as {artifactRevision: string}).artifactRevision;
        const editorB = structuredClone(canvasDraft);
        editorB.entities[0].name = 'Editor B';
        const resaved = await invokeCanvas(runtime, 'entity_rules.annotator.save', {
            canvasDraft: editorB,
            profileName: 'orders-module',
            expectedRevision: firstRevision,
        }, memory.workflow);
        const secondRevision = (resaved.reply.payload as {artifactRevision: string}).artifactRevision;
        assert.notEqual(secondRevision, firstRevision);
        await assert.rejects(
            async () => await invokeCanvas(runtime, 'entity_rules.annotator.save', {
                canvasDraft: editorB,
                profileName: 'orders-module',
                expectedRevision: firstRevision,
            }, memory.workflow),
            (error: unknown) => error instanceof ActionError && error.code === ERROR_CODES.ERR_CONFLICT,
        );
    } finally {
        await browser.close();
    }
});

test('canvas-v1 save rejects invalid effect reversibility through entity-rules validation', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 900, height: 700}});
        await page.setContent(`
          <form id="OrderForm">
            <label for="Buyer">Buyer</label>
            <input id="Buyer" name="buyer">
            <button id="Save" type="submit">Save order</button>
          </form>
        `);
        const deps = completeRunStepsDeps({pluginHost: {} as never}, {workspaceName: 'ws-1', page});
        const runtime = createEntityAuthoringControl({
            annotator: createAnnotatorController({runStepsDeps: deps}),
        });
        const memory = createMemoryWorkflow();

        const draft = {
            version: 1,
            profileName: 'order-form',
            page: {kind: 'form'},
            entities: [{
                id: 'e0',
                source: 'region',
                kind: 'form',
                name: 'Order form',
                businessTag: 'order.form',
                target: {idEquals: 'OrderForm'},
                expect: 'unique',
                annotations: [{
                    id: 'a-submit',
                    type: 'action',
                    name: 'Save order',
                    businessKey: 'submit',
                    target: {idEquals: 'Save'},
                    expect: 'unique',
                    origin: 'manual',
                    disposition: 'active',
                    effect: {reversibility: 'probably-safe'},
                }],
                columns: [],
                origin: 'manual',
            }],
            preserved: {},
        };
        await assert.rejects(
            () => invokeCanvas(runtime, 'entity_rules.annotator.save', {
                canvasDraft: draft,
                profileName: 'order-form',
                expectedRevision: null,
            }, memory.workflow),
            (error: unknown) => error instanceof ActionError
                && error.code === ERROR_CODES.ERR_BAD_ARGS
                && /validation/u.test(error.message),
        );
        assert.equal(memory.profiles.has('order-form'), false);

        (draft.entities[0].annotations[0] as {effect: {reversibility: string}}).effect = {reversibility: 'reversible'};
        const saved = await invokeCanvas(runtime, 'entity_rules.annotator.save', {
            canvasDraft: draft,
            profileName: 'order-form',
            expectedRevision: null,
        }, memory.workflow);
        assert.equal((saved.reply.payload as {saved: boolean}).saved, true);
        assert.deepEqual(
            memory.profiles.get('order-form')?.annotation.bindings.find((binding) => binding.actionIntent === 'submit')?.effect,
            {reversibility: 'reversible'},
        );
    } finally {
        await browser.close();
    }
});
