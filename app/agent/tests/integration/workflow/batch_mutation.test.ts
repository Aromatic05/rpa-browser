import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createWorkflowOnFs, deleteWorkflowFromFs} from '@rpa/workflow/storage';
import {workflowArtifactRevision} from '@rpa/workflow/artifact';
import {workflowManifestPath} from '@rpa/workflow/storage';

const uniqueName = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
const cleanup = (name: string) => {try {deleteWorkflowFromFs(name);} catch {}}

test('workflow mutateBatch rolls back earlier artifact writes and manifest when a later write fails', () => {
    const workflowName = uniqueName('batch-rollback');
    cleanup(workflowName);
    try {
        const workflow = createWorkflowOnFs(workflowName);
        workflow.save({kind: 'dsl', name: 'main', content: 'output ready = input.ready', stepResolves: {}});
        const manifestBefore = fs.readFileSync(workflowManifestPath(workflowName), 'utf8');
        assert.ok(workflow.mutateBatch);
        assert.throws(() => workflow.mutateBatch?.([
            {
                op: 'save',
                value: {kind: 'dsl', name: 'transient', content: 'output value = input.value', stepResolves: {}},
                options: {expectedRevision: null},
            },
            {
                op: 'save',
                value: {
                    kind: 'entity_rules',
                    name: 'invalid',
                    match: {version: 2, rules: []},
                    annotation: {version: 2, bindings: [{ruleId: 'missing'}]},
                },
                options: {expectedRevision: null},
            },
        ]));
        assert.equal(workflow.get('transient', {kind: 'dsl'}), null);
        assert.equal(workflow.get('invalid', {kind: 'entity_rules'}), null);
        assert.deepEqual(
            JSON.parse(JSON.stringify(workflow.list({kind: 'dsl'}).map(({name}) => name).sort())),
            ['main'],
        );
        assert.equal(fs.readFileSync(workflowManifestPath(workflowName), 'utf8'), manifestBefore);
    } finally {
        cleanup(workflowName);
    }
});

test('workflow mutateBatch inventory precondition rejects a reference-closure race before any write', () => {
    const workflowName = uniqueName('batch-inventory');
    cleanup(workflowName);
    try {
        const workflow = createWorkflowOnFs(workflowName);
        const main = workflow.save({kind: 'dsl', name: 'main', content: 'output ready = input.ready', stepResolves: {}});
        const expectedInventory = [{kind: 'dsl' as const, name: 'main', revision: workflowArtifactRevision(main)}];
        workflow.save({kind: 'dsl', name: 'concurrent', content: 'output changed = input.changed', stepResolves: {}});
        assert.throws(
            () => workflow.mutateBatch?.([
                {
                    op: 'save',
                    value: {kind: 'dsl', name: 'planned', content: 'output value = input.value', stepResolves: {}},
                    options: {expectedRevision: null},
                },
            ], {expectedInventory}),
            (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_CONFLICT',
        );
        assert.equal(workflow.get('planned', {kind: 'dsl'}), null);
        assert.ok(workflow.get('concurrent', {kind: 'dsl'}));
    } finally {
        cleanup(workflowName);
    }
});
