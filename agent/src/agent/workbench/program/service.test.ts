import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorkflowOnFs, deleteWorkflowFromFs} from '../../../automation/workflow';
import type {DslCheckpointProvider} from '../../../automation/dsl/emit';
import {createProgramDocumentService} from './service';

const provider: DslCheckpointProvider = {getCheckpoint: () => null};

test('keeps draft edits in memory and validates canonical DSL source', () => {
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
        assert.equal(validation.valid, true);
        assert.deepEqual(validation.diagnostics, []);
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
        assert.equal(validation.valid, false);
        assert.equal(validation.diagnostics[0]?.code, 'ERR_DSL_PARSE');
        const saved = service.save(document.documentId);
        assert.ok(!saved.ok);
        if (saved.reason !== 'validation') {throw new Error('expected validation result');}
        assert.equal(saved.diagnostics[0]?.code, 'ERR_DSL_PARSE');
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
        const validation = service.validateSource('output ok = input.ok');
        assert.equal(validation.valid, true);
        assert.equal(workflow.list({kind: 'dsl'}).length, before);
    } finally {
        deleteWorkflowFromFs('source-validation');
        fs.rmSync(root, {recursive: true, force: true});
        delete process.env.RPA_WORKFLOW_ROOT;
    }
});
