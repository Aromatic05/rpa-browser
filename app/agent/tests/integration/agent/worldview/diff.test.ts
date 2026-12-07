import test from 'node:test';
import assert from 'node:assert/strict';
import {diffWorldViews} from '@rpa/harness/observation';
import type {WorldView} from '@rpa/harness/observation';
import {PageSnapshotSessionStore} from '@rpa/executor/session';
import {createV2BusinessPage} from '../../../helpers/v2_business_page';

test('WorldView diff reuses Snapshot V2 semantic diff across pinned revisions', async () => {
    const fixture = createV2BusinessPage();
    const store = new PageSnapshotSessionStore<object>();
    const pageKey = {};
    const beforeEntry = await store.ensureFresh({
        pageKey,
        pageUrl: '/orders',
        capture: async () => fixture.capture,
    });
    const changedCapture = structuredClone(fixture.capture);
    changedCapture.control.observation.identity.captureRevision = 2;
    (changedCapture.control.observation.text as Record<string, string | undefined>)[fixture.nodeIds.panel] = '已更新面板';
    const afterEntry = await store.ensureFresh({
        pageKey,
        pageUrl: '/orders',
        reason: 'explicit',
        capture: async () => changedCapture,
    });
    const toView = (entry: typeof beforeEntry): WorldView => Object.freeze({
        workspaceName: 'ws-1',
        tabName: 'main',
        pageUrl: entry.pageUrl,
        revision: Object.freeze({...entry.identity}),
        entry,
    });

    const result = diffWorldViews(toView(beforeEntry), toView(afterEntry));
    assert.equal(result.ok, true);
    if (!result.ok) {throw new Error('expected World diff');}
    assert.equal(result.worldBefore.revision.captureRevision, 1);
    assert.equal(result.worldAfter.revision.captureRevision, 2);
    assert.equal(result.diff.mode, 'diff');
    assert.equal(result.diff.projection.meta.changedNodeCount, 1);
    assert.deepEqual(result.diff.projection.meta.removedNodeKeys, []);
});

test('WorldView diff treats captureRevision-only geometry stamp bumps on forms/tables as empty semantic diff', async () => {
    const fixture = createV2BusinessPage({withGeometry: true});
    const store = new PageSnapshotSessionStore<object>();
    const pageKey = {};
    const stamp = (captureRevision: number) => {
        const cloned = structuredClone(fixture.capture);
        cloned.control.observation.identity.captureRevision = captureRevision;
        for (const records of Object.values(cloned.control.observation.geometry)) {
            for (const record of records) {record.captureRevision = captureRevision;}
        }
        for (const form of Object.values(cloned.form.forms.forms)) {
            for (const fragment of form.geometry) {
                for (const record of fragment.records) {record.captureRevision = captureRevision;}
            }
        }
        for (const table of Object.values(cloned.table.tables.tables)) {
            for (const fragment of table.geometry) {
                for (const record of fragment.records) {record.captureRevision = captureRevision;}
            }
        }
        return cloned;
    };
    const rev4Capture = stamp(4);
    const rev6Capture = stamp(6);
    const beforeEntry = await store.ensureFresh({
        pageKey,
        pageUrl: '/orders',
        capture: async () => rev4Capture,
    });
    const afterEntry = await store.ensureFresh({
        pageKey,
        pageUrl: '/orders',
        reason: 'explicit',
        capture: async () => rev6Capture,
    });
    const toView = (entry: typeof beforeEntry): WorldView => Object.freeze({
        workspaceName: 'ws-1',
        tabName: 'main',
        pageUrl: entry.pageUrl,
        revision: Object.freeze({...entry.identity}),
        entry,
    });

    const result = diffWorldViews(toView(beforeEntry), toView(afterEntry));
    assert.equal(result.ok, true);
    if (!result.ok) {throw new Error('expected World diff');}
    assert.equal(result.diff.mode, 'diff');
    assert.equal(result.diff.projection.meta.changedNodeCount, 0);
    assert.deepEqual(result.diff.projection.meta.changedComponentIds, []);
    assert.deepEqual(result.diff.projection.meta.removedNodeKeys, []);
});
