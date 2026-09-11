import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorkflowOnFs, deleteWorkflowFromFs} from '@rpa/workflow/storage';
import type {CheckpointProvider} from '@rpa/script/checkpoint';
import {createProgramDocumentService} from './service';

const provider: CheckpointProvider = {getCheckpoint: () => null};

test('keeps draft edits out of Workflow persistence and validates canonical DSL source', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'program-document-'));
    process.env.RPA_WORKFLOW_ROOT = root;
    const workflow = createWorkflowOnFs('editor');
    try {
        const service = createProgramDocumentService({workflow, checkpointProvider: provider});
        const created = service.create({name: 'main', source: ''});
        const edited = service.updateDraft(created.documentId, 'output answer = input.value');
        assert.equal(edited.dirty, true);
        assert.equal(workflow.get('main', {kind: 'dsl'})?.kind, 'dsl');
        assert.equal((workflow.get('main', {kind: 'dsl'}) as {content: string}).content, '');
        const validation = service.validate(created.documentId);
        assert.equal(validation.analysis.executable, true);
        assert.deepEqual(validation.analysis.diagnostics, []);
        assert.match(validation.analysis.sourceHash, /^sha256:[0-9a-f]{64}$/u);
        assert.equal(validation.document.analysis?.sourceHash, validation.analysis.sourceHash);
    } finally {
        deleteWorkflowFromFs('editor');
        fs.rmSync(root, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});

test('returns a truthful CAS conflict and keeps dirty draft', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'program-document-'));
    process.env.RPA_WORKFLOW_ROOT = root;
    const workflow = createWorkflowOnFs('conflict');
    try {
        const service = createProgramDocumentService({workflow, checkpointProvider: provider});
        const document = service.create({name: 'main', source: ''});
        service.updateDraft(document.documentId, 'output local = input.value');
        const current = workflow.get('main', {kind: 'dsl'});
        assert.ok(current);
        workflow.save({kind: 'dsl', name: 'main', content: 'output remote = input.value', stepResolves: {}});
        const result = service.save(document.documentId);
        assert.ok(!result.ok);
        if (result.reason !== 'conflict') {throw new Error('expected conflict result');}
        assert.equal(result.conflict.expectedRevision, document.persistedRevision);
        assert.notEqual(result.conflict.actualRevision, document.persistedRevision);
        assert.equal(result.document.dirty, true);
        assert.equal(result.document.saveConflict?.actualRevision, result.conflict.actualRevision);
    } finally {
        deleteWorkflowFromFs('conflict');
        fs.rmSync(root, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});

test('close protects unsaved drafts and reload discards them explicitly', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'program-document-'));
    process.env.RPA_WORKFLOW_ROOT = root;
    const workflow = createWorkflowOnFs('lifecycle');
    try {
        const service = createProgramDocumentService({workflow, checkpointProvider: provider});
        const document = service.create({name: 'main', source: ''});
        service.updateDraft(document.documentId, 'output pending = input.value');
        const blocked = service.close(document.documentId);
        assert.equal(blocked.ok, false);
        const reloaded = service.reload(document.documentId);
        assert.equal(reloaded.dirty, false);
        assert.equal(reloaded.draftSource, '');
        const closed = service.close(document.documentId);
        assert.ok(closed.ok);
        assert.equal(closed.document.lifecycle, 'closed');
    } finally {
        deleteWorkflowFromFs('lifecycle');
        fs.rmSync(root, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});

test('preserves compiler diagnostics on validation and save', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'program-document-'));
    process.env.RPA_WORKFLOW_ROOT = root;
    const workflow = createWorkflowOnFs('diagnostics');
    try {
        const service = createProgramDocumentService({workflow, checkpointProvider: provider});
        const document = service.create({name: 'main', source: ''});
        service.updateDraft(document.documentId, 'let broken = 1');
        const validation = service.validate(document.documentId);
        assert.equal(validation.analysis.executable, false);
        assert.equal(validation.analysis.diagnostics[0]?.code, 'ERR_DSL_PARSE');
        const saved = service.save(document.documentId);
        assert.ok(!saved.ok);
        if (saved.reason !== 'validation') {throw new Error('expected validation result');}
        assert.equal(saved.analysis.diagnostics[0]?.code, 'ERR_DSL_PARSE');
        assert.equal(saved.analysis.sourceHash, validation.analysis.sourceHash);
        assert.equal(saved.document.analysis?.sourceHash, saved.analysis.sourceHash);
        assert.equal(saved.document.dirty, true);
    } finally {
        deleteWorkflowFromFs('diagnostics');
        fs.rmSync(root, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});


test('validates an unsaved source buffer without creating a workflow artifact', () => {
    const artifacts = path.join(process.cwd(), '.artifacts');
    fs.mkdirSync(artifacts, {recursive: true});
    const root = fs.mkdtempSync(path.join(artifacts, 'program-document-source-'));
    process.env.RPA_WORKFLOW_ROOT = root;
    const workflow = createWorkflowOnFs('source-validation');
    try {
        const service = createProgramDocumentService({workflow, checkpointProvider: provider});
        const before = workflow.list({kind: 'dsl'}).length;
        const source = 'output ok = input.ok';
        const analysis = service.validateSource(source);
        const repeated = service.validateSource(source);
        const changed = service.validateSource('output changed = input.ok');
        assert.equal(analysis.executable, true);
        assert.deepEqual(analysis.diagnostics, []);
        assert.match(analysis.sourceHash, /^sha256:[0-9a-f]{64}$/u);
        assert.equal(repeated.sourceHash, analysis.sourceHash, 'the same source has one stable analysis identity');
        assert.notEqual(changed.sourceHash, analysis.sourceHash, 'changing source changes the analysis identity');
        assert.equal(workflow.list({kind: 'dsl'}).length, before);
    } finally {
        deleteWorkflowFromFs('source-validation');
        fs.rmSync(root, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});

test('durable Program draft survives service restart and keeps its original CAS base across an external edit', () => {
    const workflowRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'program-document-durable-workflow-'));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'program-document-durable-data-'));
    process.env.RPA_WORKFLOW_ROOT = workflowRoot;
    const workflow = createWorkflowOnFs('durable');
    try {
        const first = createProgramDocumentService({workflow, checkpointProvider: provider, dataDir});
        const created = first.create({name: 'main', source: 'output base = input.value'});
        const baseRevision = created.persistedRevision;
        first.updateDraft(created.documentId, 'output local = input.value');

        const second = createProgramDocumentService({workflow, checkpointProvider: provider, dataDir});
        const restored = second.open('main');
        assert.equal(restored.dirty, true);
        assert.equal(restored.draftSource, 'output local = input.value');
        assert.equal(restored.persistedRevision, baseRevision);

        workflow.save({kind: 'dsl', name: 'main', content: 'output remote = input.value', stepResolves: {}});
        const conflict = second.save(restored.documentId);
        assert.equal(conflict.ok, false);
        if (conflict.ok || conflict.reason !== 'conflict') {throw new Error('expected durable draft conflict');}
        assert.equal(conflict.document.draftSource, 'output local = input.value');
        assert.equal(conflict.document.persistedRevision, baseRevision);

        const third = createProgramDocumentService({workflow, checkpointProvider: provider, dataDir});
        const restoredAgain = third.open('main');
        assert.equal(restoredAgain.dirty, true);
        assert.equal(restoredAgain.draftSource, 'output local = input.value');
        assert.equal(restoredAgain.persistedRevision, baseRevision);
    } finally {
        deleteWorkflowFromFs('durable');
        fs.rmSync(workflowRoot, {recursive: true, force: true});
        fs.rmSync(dataDir, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});

test('successful save reload and discard close clear the durable Program draft', () => {
    const workflowRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'program-document-durable-clear-workflow-'));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'program-document-durable-clear-data-'));
    process.env.RPA_WORKFLOW_ROOT = workflowRoot;
    const workflow = createWorkflowOnFs('durable-clear');
    try {
        const first = createProgramDocumentService({workflow, checkpointProvider: provider, dataDir});
        const created = first.create({name: 'main', source: ''});
        first.updateDraft(created.documentId, 'output saved = input.value');
        const restarted = createProgramDocumentService({workflow, checkpointProvider: provider, dataDir});
        const restored = restarted.open('main');
        const saved = restarted.save(restored.documentId);
        assert.equal(saved.ok, true);
        const afterSave = createProgramDocumentService({workflow, checkpointProvider: provider, dataDir}).open('main');
        assert.equal(afterSave.dirty, false);
        assert.equal(afterSave.draftSource, 'output saved = input.value');

        restarted.updateDraft(restored.documentId, 'output discarded = input.value');
        restarted.reload(restored.documentId);
        const afterReload = createProgramDocumentService({workflow, checkpointProvider: provider, dataDir}).open('main');
        assert.equal(afterReload.dirty, false);
        assert.equal(afterReload.draftSource, 'output saved = input.value');

        restarted.updateDraft(restored.documentId, 'output discarded_again = input.value');
        const closed = restarted.close(restored.documentId, {discardChanges: true});
        assert.equal(closed.ok, true);
        const afterDiscard = createProgramDocumentService({workflow, checkpointProvider: provider, dataDir}).open('main');
        assert.equal(afterDiscard.dirty, false);
        assert.equal(afterDiscard.draftSource, 'output saved = input.value');
    } finally {
        deleteWorkflowFromFs('durable-clear');
        fs.rmSync(workflowRoot, {recursive: true, force: true});
        fs.rmSync(dataDir, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});
