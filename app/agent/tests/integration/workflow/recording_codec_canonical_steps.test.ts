import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import {createWorkflowOnFs, deleteWorkflowFromFs, loadWorkflowFromFs} from '@rpa/workflow/storage';
import {workflowRootDir} from '@rpa/workflow/storage';
import type {RecordedTabRef, WorkflowRecording} from '@rpa/workflow/artifact';

const uniqueName = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

test('recording codec persists canonical tab steps without runtime meta', () => {
    const workflowName = uniqueName('recording-canonical');
    try {
        const workflow = createWorkflowOnFs(workflowName);
        const mainRef = 'recorded-main' as RecordedTabRef;
        const sideRef = 'recorded-side' as RecordedTabRef;
        const artifact: WorkflowRecording = {
            kind: 'recording',
            name: 'rec-canonical',
            recording: {
                version: 2,
                recordingName: 'rec-canonical',
                workspaceName: 'ws-1',
                entryTabRef: mainRef,
                initialTabs: [{tabRef: mainRef, url: 'https://a.test', title: 'A', active: true}],
                tabs: [{tabRef: mainRef, url: 'https://a.test'}, {tabRef: sideRef, url: 'https://b.test'}],
                stepTabRefs: {c: sideRef, s: sideRef, g: sideRef},
            },
            steps: [
                {id: 'c', name: 'browser.create_tab', args: {tabName: sideRef}, meta: {source: 'record', tabName: sideRef}},
                {id: 's', name: 'browser.switch_tab', args: {tabName: sideRef}, meta: {source: 'record', tabName: sideRef}},
                {id: 'g', name: 'browser.goto', args: {url: 'https://b.test'}, meta: {source: 'record', tabName: sideRef, urlAtRecord: 'https://b.test'}},
            ] as any,
            stepResolves: {},
        };
        workflow.save(artifact);
        const stepsYaml = fs.readFileSync(path.join(workflowRootDir(workflowName), 'recordings', 'rec-canonical', 'steps.yaml'), 'utf8');
        assert.equal(stepsYaml.includes('meta:'), false);
        assert.equal(stepsYaml.includes('tabRef:'), false);
        assert.equal(stepsYaml.includes('urlAtRecord:'), false);
        const parsed = YAML.parse(stepsYaml) as { steps: Array<{ name: string; args: Record<string, unknown> }> };
        assert.deepEqual(parsed.steps.map((step) => step.args), [
            {tabName: 'recorded-side'},
            {tabName: 'recorded-side'},
            { url: 'https://b.test' },
        ]);
        const recordingYaml = fs.readFileSync(path.join(workflowRootDir(workflowName), 'recordings', 'rec-canonical', 'recording.yaml'), 'utf8');
        assert.equal(recordingYaml.includes('tabName:'), false, 'durable topology must not persist runtime tab names');
        const loaded = loadWorkflowFromFs(workflowName).get('rec-canonical', { kind: 'recording' });
        assert.equal(loaded?.kind, 'recording');
        assert.equal(loaded?.steps[0]?.meta, undefined);
    } finally {
        deleteWorkflowFromFs(workflowName);
    }
});

test('recording codec normalizes legacy v1 runtime tab ids into v2 logical refs before replay', () => {
    const workflowName = uniqueName('recording-v1-migration');
    try {
        createWorkflowOnFs(workflowName);
        const dir = path.join(workflowRootDir(workflowName), 'recordings', 'legacy');
        fs.mkdirSync(dir, {recursive: true});
        fs.writeFileSync(path.join(dir, 'recording.yaml'), YAML.stringify({
            version: 1,
            recordingName: 'legacy',
            workspaceName: 'ws-1',
            activeTabRef: 'legacy-main-runtime-id',
            initialTabs: [{
                tabName: 'legacy-main-runtime-id',
                tabRef: 'legacy-main-runtime-id',
                url: 'https://a.test',
                title: 'A',
                active: true,
            }],
            tabs: [
                {tabName: 'legacy-main-runtime-id', url: 'https://a.test'},
                {tabName: 'legacy-side-runtime-id', url: 'https://b.test'},
            ],
        }), 'utf8');
        fs.writeFileSync(path.join(dir, 'steps.yaml'), YAML.stringify({
            version: 1,
            steps: [
                {id: 'a', name: 'browser.click', args: {selector: '#open'}},
                {id: 'b', name: 'browser.create_tab', args: {tabName: 'legacy-side-runtime-id'}},
                {id: 'c', name: 'browser.switch_tab', args: {tabName: 'legacy-side-runtime-id'}},
                {id: 'd', name: 'browser.goto', args: {url: 'https://b.test'}},
            ],
        }), 'utf8');
        fs.writeFileSync(path.join(dir, 'step_resolve.yaml'), YAML.stringify({version: 1, resolves: {}}), 'utf8');

        const workflow = loadWorkflowFromFs(workflowName);
        const loaded = workflow.get('legacy', {kind: 'recording'});
        assert.equal(loaded?.kind, 'recording');
        assert.equal(loaded?.recording.version, 2);
        assert.equal(loaded?.recording.entryTabRef, 'legacy-main-runtime-id');
        assert.deepEqual(loaded?.recording.stepTabRefs, {
            a: 'legacy-main-runtime-id',
            b: 'legacy-side-runtime-id',
            c: 'legacy-side-runtime-id',
            d: 'legacy-side-runtime-id',
        });
        assert.equal('tabName' in (loaded?.recording.initialTabs[0] ?? {}), false);

        workflow.save(loaded!);
        const migratedYaml = fs.readFileSync(path.join(dir, 'recording.yaml'), 'utf8');
        assert.equal(YAML.parse(migratedYaml).version, 2);
        assert.equal(migratedYaml.includes('tabName:'), false, 're-saving a legacy recording must erase durable runtime tab ids');
    } finally {
        deleteWorkflowFromFs(workflowName);
    }
});
