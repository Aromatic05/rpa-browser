import test from 'node:test';
import assert from 'node:assert/strict';
import type {Workflow, WorkflowArtifact} from '../../../automation/workflow';
import {workflowArtifactRevision} from '../../../automation/workflow';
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
        trigger: {matchRules: []},
        body: {language: 'dsl', source: 'body.dsl'},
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
    annotation: {version: 2, bindings: [{ruleId: 'orders-table', businessTag: 'orders'}]},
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
