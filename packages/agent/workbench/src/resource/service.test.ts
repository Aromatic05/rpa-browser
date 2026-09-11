import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {Workflow} from '@rpa/workflow/storage';
import type {WorkflowArtifact} from '@rpa/workflow/artifact';
import {workflowArtifactRevision} from '@rpa/workflow/artifact';
import {createWorkbenchResourceService} from './service';

const procedure = (): Extract<WorkflowArtifact, {kind: 'checkpoint'}> => ({
    kind: 'checkpoint',
    name: 'login',
    checkpoint: {
        id: 'login',
        kind: 'procedure',
        name: 'Login portal',
        input: {username: null},
        output: {ready: null},
        body: {language: 'dsl', source: 'body.dsl'},
    },
    stepResolves: {},
    hints: {},
    bodyDsl: 'output ready = true',
});

const recovery = (): Extract<WorkflowArtifact, {kind: 'checkpoint'}> => ({
    kind: 'checkpoint',
    name: 'relogin',
    checkpoint: {
        id: 'relogin',
        kind: 'recovery',
        name: 'Re-login',
        trigger: {
            matchRules: [
                {entityExists: {query: '', kind: 'table', businessTag: 'orders'}},
                {textVisible: 'Session expired'},
                {stepName: 'browser.select_option'},
            ],
            entityRules: {selection: 'explicit', profiles: ['orders'], strict: true},
        },
        body: {language: 'dsl', source: 'body.dsl'},
        policy: {maxAttempts: 1, retryOriginal: false},
    },
    stepResolves: {},
    hints: {},
    bodyDsl: 'output recovered = true',
});

const recordedProcedure = (): Extract<WorkflowArtifact, {kind: 'checkpoint'}> => ({
    kind: 'checkpoint',
    name: 'recorded-login',
    checkpoint: {
        id: 'recorded-login',
        kind: 'procedure',
        name: 'Recorded login',
        content: [],
    },
    stepResolves: {},
    hints: {},
});

const pageKnowledge = (): Extract<WorkflowArtifact, {kind: 'entity_rules'}> => ({
    kind: 'entity_rules',
    name: 'orders',
    page: {kind: 'table', urlPattern: 'https://example.test/orders*'},
    match: {version: 2, rules: [
        {ruleId: 'orders-table', source: 'region', expect: 'unique', match: {role: 'table'}},
    ]},
    annotation: {version: 2, bindings: [{
        ruleId: 'orders-table',
        entityKey: 'ordersTable',
        businessTag: 'orders',
        entityKind: 'table',
        displayName: 'Orders table',
    }]},
});

const fakeWorkflow = () => {
    const artifacts = new Map<string, WorkflowArtifact>();
    for (const artifact of [procedure(), recovery(), recordedProcedure(), pageKnowledge()]) {
        artifacts.set(`${artifact.kind}:${artifact.name}`, artifact);
    }
    let saves = 0;
    const workflow: Workflow = {
        name: 'ws',
        get: (name, dummy) => structuredClone(artifacts.get(`${dummy.kind}:${name}`) ?? null),
        list: (dummy) => [...artifacts.values()]
            .filter((artifact) => artifact.kind === dummy.kind)
            .map((artifact) => ({
                kind: artifact.kind,
                name: artifact.name,
                title: artifact.name,
                createdAt: 1,
                updatedAt: 1,
                summary: artifact.kind,
            })),
        save: (artifact, options) => {
            const key = `${artifact.kind}:${artifact.name}`;
            const current = artifacts.get(key);
            const actual = current ? workflowArtifactRevision(current) : null;
            if (options && Object.prototype.hasOwnProperty.call(options, 'expectedRevision') && options.expectedRevision !== actual) {
                throw Object.assign(new Error(`revision conflict: expected=${String(options.expectedRevision)} actual=${String(actual)}`), {code: 'ERR_STALE'});
            }
            saves += 1;
            artifacts.set(key, structuredClone(artifact));
            return structuredClone(artifact);
        },
        delete: () => false,
        mutateBatch: (mutations, options) => {
            const inventory = [...artifacts.values()].map((artifact) => ({
                kind: artifact.kind,
                name: artifact.name,
                revision: workflowArtifactRevision(artifact),
            })).sort((left, right) => left.kind.localeCompare(right.kind) || left.name.localeCompare(right.name));
            const expected = [...(options?.expectedInventory ?? inventory)]
                .sort((left, right) => left.kind.localeCompare(right.kind) || left.name.localeCompare(right.name));
            if (JSON.stringify(inventory) !== JSON.stringify(expected)) {
                throw Object.assign(new Error('inventory conflict'), {code: 'ERR_CONFLICT'});
            }
            for (const mutation of mutations) {
                const kind = mutation.op === 'save' ? mutation.value.kind : mutation.dummy.kind;
                const name = mutation.op === 'save' ? mutation.value.name : mutation.name;
                const current = artifacts.get(`${kind}:${name}`);
                const actual = current ? workflowArtifactRevision(current) : null;
                const expectedRevision = mutation.options?.expectedRevision;
                if (expectedRevision !== undefined && expectedRevision !== actual) {
                    throw Object.assign(new Error('revision conflict'), {code: 'ERR_CONFLICT'});
                }
            }
            const before = structuredClone([...artifacts.entries()]);
            try {
                for (const mutation of mutations) {
                    if (mutation.op === 'save') {
                        artifacts.set(`${mutation.value.kind}:${mutation.value.name}`, structuredClone(mutation.value));
                    } else {
                        artifacts.delete(`${mutation.dummy.kind}:${mutation.name}`);
                    }
                }
            } catch (error) {
                artifacts.clear();
                for (const [key, artifact] of before) {artifacts.set(key, artifact);}
                throw error;
            }
        },
    };
    return {
        workflow,
        saves: () => saves,
        mutate: (artifact: WorkflowArtifact) => artifacts.set(`${artifact.kind}:${artifact.name}`, structuredClone(artifact)),
    };
};

test('Procedure body is a source-backed resource draft with explicit validation and CAS save', async () => {
    const fake = fakeWorkflow();
    const validated: string[] = [];
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: (_kind, _name, source) => {
            validated.push(source);
            return source.includes('invalid')
                ? {valid: false, diagnostics: [{code: 'ERR_DSL_PARSE', message: 'invalid source'}]}
                : {valid: true, diagnostics: []};
        },
    });
    const opened = service.open('procedure', 'login');
    assert.equal(opened.kind, 'procedure');
    assert.equal(opened.edit.kind, 'dsl_source');
    assert.equal(opened.draftSource, 'output ready = true');
    assert.deepEqual(opened.inputs, ['username']);
    assert.deepEqual(opened.outputs, ['ready']);

    const edited = service.updateDraft(opened.documentId, 'output ready = input.username');
    assert.equal(edited.dirty, true);
    assert.equal(fake.saves(), 0, 'editing never persists');
    const saved = await service.save(opened.documentId);
    assert.equal(saved.ok, true);
    assert.equal(fake.saves(), 1);
    assert.equal(saved.document.dirty, false);
    assert.deepEqual(validated, ['output ready = input.username']);
});

test('Recovery reopen preserves trigger, original-action and retry semantics as first-class product data', () => {
    const fake = fakeWorkflow();
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: () => ({valid: true, diagnostics: []}),
    });
    const opened = service.open('recovery', 'relogin') as any;

    assert.deepEqual(opened.recovery, {
        errorState: 'Orders table',
        condition: {kind: 'text_visible', value: 'Session expired'},
        originalAction: 'select',
        retryOriginal: false,
    });
    const serialized = JSON.stringify(opened.recovery);
    assert.equal(serialized.includes('browser.select_option'), false,
        'ordinary resource data must not leak internal Step names');
    assert.equal(serialized.includes('ordersTable'), false,
        'ordinary resource data must not expose internal entity identities');
});

test('invalid Procedure source never persists and concurrent external save becomes a visible conflict', async () => {
    const fake = fakeWorkflow();
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: (_kind, _name, source) => source === 'invalid'
            ? {valid: false, diagnostics: [{code: 'ERR_DSL_PARSE', message: 'invalid source'}]}
            : {valid: true, diagnostics: []},
    });
    const opened = service.open('procedure', 'login');
    service.updateDraft(opened.documentId, 'invalid');
    const invalid = await service.save(opened.documentId);
    assert.deepEqual(invalid.ok, false);
    assert.equal(invalid.code, 'ERR_RESOURCE_INVALID');
    assert.equal(fake.saves(), 0);

    service.updateDraft(opened.documentId, 'output ready = false');
    const external = procedure();
    external.bodyDsl = 'output ready = input.external';
    fake.mutate(external);
    const conflict = await service.save(opened.documentId);
    assert.equal(conflict.ok, false);
    assert.equal(conflict.code, 'ERR_RESOURCE_CONFLICT');
    assert.ok(conflict.document.saveConflict);
    assert.equal(fake.saves(), 0);
});

test('recorded Procedure and Page Knowledge remain reference resources with explicit Teach/Annotate authoring paths', () => {
    const fake = fakeWorkflow();
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: () => ({valid: true, diagnostics: []}),
    });
    const recorded = service.open('procedure', 'recorded-login');
    assert.equal(recorded.edit.kind, 'teach_required');
    assert.equal(recorded.dirty, false);
    assert.equal(recorded.kind === 'procedure' ? recorded.draftSource : undefined, undefined);

    const page = service.open('page_knowledge', 'orders');
    assert.equal(page.edit.kind, 'annotate_required');
    assert.equal(page.kind, 'page_knowledge');
    assert.equal(page.ruleCount, 1);
    assert.equal(page.bindingCount, 1);
    assert.equal(page.urlPattern, 'https://example.test/orders*');
});

test('Procedure rename atomically rewrites DSL, nested checkpoint bodies and recorded checkpoint steps', () => {
    const fake = fakeWorkflow();
    fake.mutate({kind: 'dsl', name: 'main', content: 'use checkpoint "login"\noutput ready = input.ready', stepResolves: {}});
    const nested = recovery();
    nested.bodyDsl = 'use checkpoint "login"';
    fake.mutate(nested);
    fake.mutate({
        kind: 'recording',
        name: 'demo',
        recording: {version: 1, recordingName: 'demo', workspaceName: 'ws', activeTabRef: 'tab', initialTabs: [], tabs: []},
        steps: [{id: 'checkpoint-step', name: 'browser.checkpoint', args: {checkpointId: 'login'}}],
        stepResolves: {},
    });
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: () => ({valid: true, diagnostics: []}),
    });
    const opened = service.open('procedure', 'login');
    const dependent = service.open('recovery', 'relogin');
    const dependentRevision = dependent.persistedRevision;
    const renamed = service.rename(opened.documentId, 'sign-in');
    assert.equal(renamed.ok, true);
    assert.equal(renamed.document.name, 'procedure-sign-in');
    assert.equal(renamed.document.kind === 'procedure' ? renamed.document.title : undefined, 'sign-in');
    assert.equal(renamed.referencesChanged, 3);
    assert.equal(renamed.artifactsChanged, 4);
    assert.deepEqual(
        renamed.changes.map((change) => change.change === 'updated'
            ? {change: change.change, documentId: change.document.documentId, name: change.document.name}
            : {change: change.change, documentId: change.documentId, name: change.name}),
        [
            {change: 'updated', documentId: opened.documentId, name: 'procedure-sign-in'},
            {change: 'updated', documentId: dependent.documentId, name: 'relogin'},
        ],
        'refactor publishes every changed open clean document using its stable documentId',
    );
    const refreshedDependent = service.read(dependent.documentId);
    assert.notEqual(refreshedDependent.persistedRevision, dependentRevision);
    assert.equal(refreshedDependent.kind === 'recovery' ? refreshedDependent.draftSource : undefined, 'use checkpoint "procedure-sign-in"');
    assert.equal(fake.workflow.get('login', {kind: 'checkpoint'}), null);
    const target = fake.workflow.get('procedure-sign-in', {kind: 'checkpoint'});
    assert.equal(target?.kind === 'checkpoint' ? target.checkpoint.id : undefined, 'procedure-sign-in');
    assert.equal(target?.kind === 'checkpoint' ? target.checkpoint.name : undefined, 'sign-in');
    const main = fake.workflow.get('main', {kind: 'dsl'});
    assert.match(main?.kind === 'dsl' ? main.content : '', /use checkpoint "procedure-sign-in"/u);
    const updatedNested = fake.workflow.get('relogin', {kind: 'checkpoint'});
    assert.equal(updatedNested?.kind === 'checkpoint' ? updatedNested.bodyDsl : undefined, 'use checkpoint "procedure-sign-in"');
    const recording = fake.workflow.get('demo', {kind: 'recording'});
    const recordedStep = recording?.kind === 'recording' ? recording.steps[0] : undefined;
    assert.equal(recordedStep?.name === 'browser.checkpoint' ? recordedStep.args.checkpointId : undefined, 'procedure-sign-in');
});

test('resource refactor reports a dirty open dependent as an explicit external revision change', () => {
    const fake = fakeWorkflow();
    const nested = recovery();
    nested.bodyDsl = 'use checkpoint "login"';
    fake.mutate(nested);
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: () => ({valid: true, diagnostics: []}),
    });
    const opened = service.open('procedure', 'login');
    const dependent = service.open('recovery', 'relogin');
    service.updateDraft(dependent.documentId, 'use checkpoint "login"\noutput local = true');

    const renamed = service.rename(opened.documentId, 'sign-in');
    assert.equal(renamed.ok, true);
    if (!renamed.ok) {throw new Error('expected successful refactor');}
    const external = renamed.changes.find((change) => change.change === 'external_change');
    assert.ok(external && external.change === 'external_change');
    assert.equal(external.documentId, dependent.documentId);
    assert.equal(external.resourceKind, 'recovery');
    assert.equal(external.name, 'relogin');
    assert.equal(external.previousRevision, dependent.persistedRevision);
    assert.notEqual(external.currentRevision, dependent.persistedRevision);
    const stillLocal = service.read(dependent.documentId);
    assert.equal(stillLocal.dirty, true);
    assert.equal(stillLocal.kind === 'recovery' ? stillLocal.draftSource : undefined, 'use checkpoint "login"\noutput local = true');
});

test('Page Knowledge rename rewrites DSL imports and explicit entity_rules controls', () => {
    const fake = fakeWorkflow();
    fake.mutate({kind: 'dsl', name: 'main', content: 'use entity_rules "orders" as order\noutput ready = input.ready', stepResolves: {}});
    const nested = recovery();
    nested.checkpoint.trigger = {
        matchRules: [],
        entityRules: {selection: 'explicit', profiles: ['orders'], strict: true},
    };
    fake.mutate(nested);
    fake.mutate({
        kind: 'recording',
        name: 'demo',
        recording: {version: 1, recordingName: 'demo', workspaceName: 'ws', activeTabRef: 'tab', initialTabs: [], tabs: []},
        steps: [{id: 'snapshot-step', name: 'browser.snapshot', args: {}, entityRules: {selection: 'explicit', profiles: ['orders']}}],
        stepResolves: {},
    });
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: () => ({valid: true, diagnostics: []}),
    });
    const opened = service.open('page_knowledge', 'orders');
    const renamed = service.rename(opened.documentId, 'purchase-orders');
    assert.equal(renamed.ok, true);
    assert.equal(renamed.referencesChanged, 3);
    assert.equal(renamed.artifactsChanged, 4);
    assert.equal(fake.workflow.get('orders', {kind: 'entity_rules'}), null);
    assert.ok(fake.workflow.get('purchase-orders', {kind: 'entity_rules'}));
    const main = fake.workflow.get('main', {kind: 'dsl'});
    assert.match(main?.kind === 'dsl' ? main.content : '', /use entity_rules "purchase-orders"/u);
    const updatedNested = fake.workflow.get('relogin', {kind: 'checkpoint'});
    assert.deepEqual(updatedNested?.kind === 'checkpoint' ? updatedNested.checkpoint.trigger?.entityRules?.profiles : undefined, ['purchase-orders']);
    const recording = fake.workflow.get('demo', {kind: 'recording'});
    assert.deepEqual(recording?.kind === 'recording' ? recording.steps[0]?.entityRules?.profiles : undefined, ['purchase-orders']);
});

test('resource rename refuses dirty source and existing target without partial mutation', () => {
    const fake = fakeWorkflow();
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: () => ({valid: true, diagnostics: []}),
    });
    const opened = service.open('procedure', 'login');
    service.updateDraft(opened.documentId, 'output ready = false');
    const dirty = service.rename(opened.documentId, 'sign-in');
    assert.equal(dirty.ok, false);
    assert.equal(dirty.code, 'ERR_RESOURCE_DIRTY');
    assert.ok(fake.workflow.get('login', {kind: 'checkpoint'}));

    service.reload(opened.documentId);
    const existing = procedure();
    existing.name = 'procedure-sign-in';
    existing.checkpoint.id = 'procedure-sign-in';
    existing.checkpoint.name = 'sign-in';
    fake.mutate(existing);
    const conflict = service.rename(opened.documentId, 'sign-in');
    assert.equal(conflict.ok, false);
    assert.equal(conflict.code, 'ERR_RESOURCE_CONFLICT');
    assert.ok(fake.workflow.get('login', {kind: 'checkpoint'}));
    assert.ok(fake.workflow.get('procedure-sign-in', {kind: 'checkpoint'}));
});

test('Procedure display-title rename can keep the canonical id when normalization is unchanged', () => {
    const fake = fakeWorkflow();
    const source = procedure();
    source.name = 'procedure-login-portal';
    source.checkpoint.id = source.name;
    fake.mutate(source);
    fake.workflow.delete('login', {kind: 'checkpoint'});
    const service = createWorkbenchResourceService({
        workflow: fake.workflow,
        validateCheckpointSource: () => ({valid: true, diagnostics: []}),
    });
    const opened = service.open('procedure', source.name);

    const renamed = service.rename(opened.documentId, 'LOGIN PORTAL');

    assert.equal(renamed.ok, true);
    if (!renamed.ok || renamed.document.kind !== 'procedure') {throw new Error('expected Procedure rename');}
    assert.equal(renamed.document.name, 'procedure-login-portal');
    assert.equal(renamed.document.title, 'LOGIN PORTAL');
    assert.equal(renamed.referencesChanged, 0);
    const persisted = fake.workflow.get('procedure-login-portal', {kind: 'checkpoint'});
    assert.equal(persisted?.kind === 'checkpoint' ? persisted.checkpoint.name : undefined, 'LOGIN PORTAL');
});

test('durable Procedure draft survives service restart and retains the original CAS base after an external edit', async () => {
    const fake = fakeWorkflow();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resource-durable-data-'));
    try {
        const create = () => createWorkbenchResourceService({
            workflow: fake.workflow,
            dataDir,
            validateCheckpointSource: () => ({valid: true, diagnostics: []}),
        });
        const first = create();
        const opened = first.open('procedure', 'login');
        const baseRevision = opened.persistedRevision;
        first.updateDraft(opened.documentId, 'output ready = input.username');

        const second = create();
        const restored = second.open('procedure', 'login');
        assert.equal(restored.dirty, true);
        assert.equal(restored.kind === 'procedure' ? restored.draftSource : undefined, 'output ready = input.username');
        assert.equal(restored.persistedRevision, baseRevision);

        const external = procedure();
        external.bodyDsl = 'output ready = input.external';
        fake.mutate(external);
        const conflict = await second.save(restored.documentId);
        assert.equal(conflict.ok, false);
        assert.equal(conflict.code, 'ERR_RESOURCE_CONFLICT');
        assert.equal(conflict.document.persistedRevision, baseRevision);
        assert.equal(conflict.document.kind === 'procedure' ? conflict.document.draftSource : undefined, 'output ready = input.username');

        const third = create();
        const restoredAgain = third.open('procedure', 'login');
        assert.equal(restoredAgain.dirty, true);
        assert.equal(restoredAgain.persistedRevision, baseRevision);
        assert.equal(restoredAgain.kind === 'procedure' ? restoredAgain.draftSource : undefined, 'output ready = input.username');
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});

test('successful save reload and discard close clear the durable Procedure draft', async () => {
    const fake = fakeWorkflow();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resource-durable-clear-'));
    try {
        const create = () => createWorkbenchResourceService({
            workflow: fake.workflow,
            dataDir,
            validateCheckpointSource: () => ({valid: true, diagnostics: []}),
        });
        const first = create();
        const opened = first.open('procedure', 'login');
        first.updateDraft(opened.documentId, 'output ready = input.username');
        const second = create();
        const restored = second.open('procedure', 'login');
        const saved = await second.save(restored.documentId);
        assert.equal(saved.ok, true);
        const afterSave = create().open('procedure', 'login');
        assert.equal(afterSave.dirty, false);
        assert.equal(afterSave.kind === 'procedure' ? afterSave.draftSource : undefined, 'output ready = input.username');

        second.updateDraft(restored.documentId, 'output ready = false');
        second.reload(restored.documentId);
        const afterReload = create().open('procedure', 'login');
        assert.equal(afterReload.dirty, false);
        assert.equal(afterReload.kind === 'procedure' ? afterReload.draftSource : undefined, 'output ready = input.username');

        second.updateDraft(restored.documentId, 'output ready = input.discard');
        assert.deepEqual(second.close(restored.documentId, {discardChanges: true}), {ok: true});
        const afterDiscard = create().open('procedure', 'login');
        assert.equal(afterDiscard.dirty, false);
        assert.equal(afterDiscard.kind === 'procedure' ? afterDiscard.draftSource : undefined, 'output ready = input.username');
    } finally {
        fs.rmSync(dataDir, {recursive: true, force: true});
    }
});
