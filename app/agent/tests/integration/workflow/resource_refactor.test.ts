import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import YAML from 'yaml';
import {createWorkflowOnFs, deleteWorkflowFromFs, loadWorkflowFromFs} from '@rpa/workflow/storage';
import {workflowManifestPath} from '@rpa/workflow/storage';
import {createWorkbenchResourceService} from '@rpa/workbench/resource';

const uniqueName = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
const cleanup = (name: string) => {try {deleteWorkflowFromFs(name);} catch {}}

test('real FS resource rename preserves catalog identity and rewrites persisted DSL in one transaction', () => {
    const workflowName = uniqueName('resource-refactor');
    cleanup(workflowName);
    try {
        const workflow = createWorkflowOnFs(workflowName);
        workflow.save({
            kind: 'checkpoint',
            name: 'login',
            checkpoint: {
                id: 'login',
                kind: 'procedure',
                name: 'Login portal',
                input: {ready: null},
                body: {language: 'dsl', source: 'body.dsl'},
            },
            stepResolves: {},
            hints: {},
            bodyDsl: 'output ready = input.ready',
        });
        workflow.save({
            kind: 'dsl',
            name: 'main',
            content: 'use checkpoint "login"\noutput done = input.done',
            stepResolves: {},
        });

        const manifestPath = workflowManifestPath(workflowName);
        const manifest = YAML.parse(fs.readFileSync(manifestPath, 'utf8')) as {
            catalog: Array<{kind: string; name: string; title: string; createdAt: number}>;
        };
        const sourceCatalog = manifest.catalog.find((item) => item.kind === 'checkpoint' && item.name === 'login');
        assert.ok(sourceCatalog);
        sourceCatalog.title = 'Authentication procedure';
        sourceCatalog.createdAt = 123456789;
        fs.writeFileSync(manifestPath, YAML.stringify(manifest), 'utf8');

        const service = createWorkbenchResourceService({
            workflow,
            validateCheckpointSource: () => ({valid: true, diagnostics: []}),
        });
        const opened = service.open('procedure', 'login');
        const renamed = service.rename(opened.documentId, 'sign-in');
        assert.equal(renamed.ok, true);
        if (!renamed.ok) {return;}
        assert.equal(renamed.document.documentId, opened.documentId, 'open backend document identity survives rename');
        assert.equal(renamed.document.name, 'procedure-sign-in');
        assert.equal(renamed.document.kind === 'procedure' ? renamed.document.title : undefined, 'sign-in');
        assert.equal(renamed.referencesChanged, 1);
        assert.equal(renamed.artifactsChanged, 2);

        const reloaded = loadWorkflowFromFs(workflowName);
        assert.equal(reloaded.get('login', {kind: 'checkpoint'}), null);
        const target = reloaded.get('procedure-sign-in', {kind: 'checkpoint'});
        assert.equal(target?.kind === 'checkpoint' ? target.checkpoint.id : undefined, 'procedure-sign-in');
        assert.equal(target?.kind === 'checkpoint' ? target.checkpoint.name : undefined, 'sign-in');
        const main = reloaded.get('main', {kind: 'dsl'});
        assert.equal(main?.kind === 'dsl' ? main.content : undefined, 'use checkpoint "procedure-sign-in"\noutput done = input.done');

        const nextManifest = YAML.parse(fs.readFileSync(manifestPath, 'utf8')) as {
            catalog: Array<{kind: string; name: string; title: string; createdAt: number}>;
        };
        const targetCatalog = nextManifest.catalog.find((item) => item.kind === 'checkpoint' && item.name === 'procedure-sign-in');
        assert.ok(targetCatalog);
        assert.equal(targetCatalog.title, 'Authentication procedure');
        assert.equal(targetCatalog.createdAt, 123456789);
        assert.equal(nextManifest.catalog.some((item) => item.kind === 'checkpoint' && item.name === 'login'), false);
    } finally {
        cleanup(workflowName);
    }
});
